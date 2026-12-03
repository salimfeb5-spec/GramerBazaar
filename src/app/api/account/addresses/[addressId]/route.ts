import { NextResponse } from "next/server";
import { z } from "zod";
import { optionalPhoneSchema } from "@/lib/phone";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { prisma } from "@/lib/prisma";

const updateSchema = z.object({
  label: z.string().trim().min(1).max(40).optional(),
  recipientName: z.string().trim().min(2).max(100).optional(),
  phone: optionalPhoneSchema(),
  addressLine: z.string().trim().min(5).max(250).optional(),
  addressLine2: z.string().trim().max(250).nullable().optional(),
  city: z.string().trim().min(2).max(100).optional(),
  state: z.string().trim().max(100).nullable().optional(),
  district: z.string().trim().max(100).nullable().optional(),
  postalCode: z.string().trim().max(20).nullable().optional(),
  country: z.string().trim().length(2).optional(),
  isDefault: z.boolean().optional()
}).refine((value) => Object.keys(value).length > 0);

export async function PATCH(request: Request, { params }: { params: Promise<{ addressId: string }> }) {
  const blocked = await protectMutation(request, { key: "account-address-update", limit: 30, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Sign in to update addresses." }, { status: 401 });
  const parsed = updateSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Provide valid address details." }, { status: 400 });
  const { addressId } = await params;
  try {
    const address = await prisma.$transaction(async (transaction) => {
      const current = await transaction.address.findFirst({ where: { id: addressId, userId: session.user.id }, select: { id: true } });
      if (!current) return null;
      if (parsed.data.isDefault) {
        await transaction.address.updateMany({ where: { userId: session.user.id }, data: { isDefault: false } });
      }
      return transaction.address.update({ where: { id: addressId }, data: parsed.data });
    });
    return address
      ? NextResponse.json({ address })
      : NextResponse.json({ error: "That address was not found." }, { status: 404 });
  } catch (error) {
    console.error("Address update failed.", error);
    return NextResponse.json({ error: "We could not update that address." }, { status: 500 });
  }
}

export async function DELETE(request: Request, { params }: { params: Promise<{ addressId: string }> }) {
  const blocked = await protectMutation(request, { key: "account-address-delete", limit: 30, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Sign in to delete addresses." }, { status: 401 });
  const { addressId } = await params;
  try {
    const deleted = await prisma.address.deleteMany({ where: { id: addressId, userId: session.user.id } });
    return deleted.count ? NextResponse.json({ deleted: true }) : NextResponse.json({ error: "That address was not found." }, { status: 404 });
  } catch (error) {
    console.error("Address deletion failed.", error);
    return NextResponse.json({ error: "We could not delete that address." }, { status: 500 });
  }
}
