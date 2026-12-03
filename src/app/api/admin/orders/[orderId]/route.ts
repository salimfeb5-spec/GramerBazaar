import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { protectMutation } from "@/lib/api-security";
import { getStripe } from "@/lib/stripe";
import { isAdminRole } from "@/lib/admin-roles";

const nextStatusSchema = z.object({
  status: z.enum(["CONFIRMED", "PROCESSING", "CANCELLED"])
});

const allowedTransitions: Record<string, string[]> = {
  PENDING: ["CONFIRMED", "CANCELLED"],
  PAID: ["PROCESSING"],
  CONFIRMED: ["PROCESSING", "CANCELLED"],
  PROCESSING: ["CANCELLED"]
};

export async function PATCH(request: Request, { params }: { params: Promise<{ orderId: string }> }) {
  const blocked = await protectMutation(request, { key: "admin-order-update", limit: 60, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const { orderId } = await params;
  const session = await auth();
  if (!session?.user?.id || !isAdminRole(session.user.role)) return NextResponse.json({ error: "Admin access is required." }, { status: 403 });
  const parsed = nextStatusSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Choose a valid next order status." }, { status: 400 });

  try {
    if (parsed.data.status === "CANCELLED") {
      const current = await prisma.order.findUnique({
        where: { id: orderId },
        select: { paymentStatus: true, stripeCheckoutSessionId: true }
      });
      if (current?.paymentStatus === "PAID") {
        return NextResponse.json({ error: "Paid orders cannot be cancelled here. Issue a Stripe refund first." }, { status: 409 });
      }
      if (current?.stripeCheckoutSessionId) {
        const stripe = getStripe();
        const checkout = await stripe.checkout.sessions.retrieve(current.stripeCheckoutSessionId);
        if (checkout.status === "complete") {
          return NextResponse.json({ error: "This checkout has completed. Refresh the order before changing its status." }, { status: 409 });
        }
        if (checkout.status === "open") await stripe.checkout.sessions.expire(checkout.id);
      }
    }
    const updated = await prisma.$transaction(async (transaction) => {
      const order = await transaction.order.findUnique({
        where: { id: orderId },
        include: { items: true }
      });
      if (!order) throw new Error("Order not found.");
      if (!allowedTransitions[order.status]?.includes(parsed.data.status)) {
        throw new Error(`An order cannot move from ${order.status} to ${parsed.data.status}.`);
      }
      if (parsed.data.status === "CANCELLED") {
        for (const item of order.items) {
          if (item.productVariantId) {
            await transaction.productVariant.update({
              where: { id: item.productVariantId },
              data: { stock: { increment: item.quantity } }
            });
          }
          await transaction.product.update({
            where: { id: item.productId },
            data: { stock: { increment: item.quantity } }
          });
        }
      }
      const result = await transaction.order.update({
        where: { id: order.id },
        data: { status: parsed.data.status },
        select: { id: true, userId: true, orderNumber: true, status: true }
      });
      await transaction.notification.create({
        data: {
          userId: result.userId,
          orderId: result.id,
          href: `/orders/${result.id}`,
          title: "Order status updated",
          message: `Order ${result.orderNumber} is now ${result.status.toLowerCase()}.`,
          type: result.status === "CANCELLED" ? "ORDER_CANCELLED" : result.status === "CONFIRMED" ? "ORDER_CONFIRMED" : "ADMIN_MESSAGE"
        }
      });
      if (result.status === "CANCELLED") {
        const orderItems = await transaction.orderItem.findMany({
          where: { orderId: result.id, vendorId: { not: null } },
          select: { productName: true, quantity: true, vendor: { select: { id: true, userId: true } } }
        });
        const vendorItems = new Map<string, { userId: string; products: string[] }>();
        for (const item of orderItems) {
          if (!item.vendor) continue;
          const entry = vendorItems.get(item.vendor.id) ?? { userId: item.vendor.userId, products: [] };
          entry.products.push(`${item.productName} × ${item.quantity}`);
          vendorItems.set(item.vendor.id, entry);
        }
        if (vendorItems.size) {
          await transaction.notification.createMany({
            data: [...vendorItems.values()].map(({ userId, products }) => ({
              userId,
              title: "Order cancelled",
              message: `Order ${result.orderNumber} was cancelled. Your products: ${products.join(", ")}.`,
              type: "ORDER_CANCELLED"
            }))
          });
        }
      }
      return result;
    }, { isolationLevel: "Serializable" });
    return NextResponse.json({ order: updated });
  } catch (error) {
    if (error instanceof Error && (error.message === "Order not found." || error.message.startsWith("An order cannot move"))) {
      return NextResponse.json({ error: error.message }, { status: error.message === "Order not found." ? 404 : 409 });
    }
    console.error("Order status update failed.", error);
    return NextResponse.json({ error: "We could not update that order." }, { status: 500 });
  }
}
