import { NextResponse } from "next/server";
import { z } from "zod";
import { phoneSchema } from "@/lib/phone";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { prisma } from "@/lib/prisma";
import { MARKET_COUNTRY } from "@/lib/market";

const addressSchema = z.object({
  label: z.string().trim().min(1).max(40).default("Home"),
  recipientName: z.string().trim().min(2).max(100),
  phone: phoneSchema(),
  addressLine: z.string().trim().min(5).max(250),
  addressLine2: z.string().trim().max(250).optional(),
  city: z.string().trim().min(2).max(100),
  state: z.string().trim().max(100).optional(),
  district: z.string().trim().max(100).optional(),
  postalCode: z.string().trim().max(20).optional(),
  country: z.string().trim().length(2).default(MARKET_COUNTRY),
  isDefault: z.boolean().default(false)
});

export async function POST(request: Request) {
  const blocked = await protectMutation(request, { key: "account-address-create", limit: 20, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Sign in to save an address." }, { status: 401 });
  const parsed = addressSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Check the delivery address details and try again." }, { status: 400 });

  try {
    const address = await prisma.$transaction(async (transaction) => {
      if (parsed.data.isDefault) {
        await transaction.address.updateMany({ where: { userId: session.user.id }, data: { isDefault: false } });
      }
      return transaction.address.create({ data: { ...parsed.data, userId: session.user.id } });
    });
    return NextResponse.json({ address }, { status: 201 });
  } catch (error) {
    console.error("Address creation failed.", error);
    return NextResponse.json({ error: "We could not save that address." }, { status: 500 });
  }
}
