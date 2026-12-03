import { NextResponse } from "next/server";
import { z } from "zod";
import { phoneSchema } from "@/lib/phone";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { prisma } from "@/lib/prisma";
import { isUploadedFile, uploadedImage, type UploadedMedia } from "@/lib/uploaded-media";
import { validateVendorShippingAddress, vendorAddressErrorSummary } from "@/lib/vendor-shipping-address";

const profileSchema = z.object({
  firstName: z.string().trim().min(1).max(80),
  lastName: z.string().trim().min(1).max(80),
  phone: phoneSchema(),
  about: z.string().trim().max(1000),
  addressLine: z.string().trim().max(250),
  addressLine2: z.string().trim().max(250),
  city: z.string().trim().max(100),
  state: z.string().trim().max(100),
  district: z.string().trim().max(100).default(""),
  postalCode: z.string().trim().min(2).max(20),
  country: z.string().trim().regex(/^[A-Za-z]{2}$/, "Enter a two-letter country code.")
});

export async function PATCH(request: Request) {
  const blocked = await protectMutation(request, { key: "account-profile", limit: 15, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Sign in to update your profile." }, { status: 401 });

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json({ error: "Submit profile details using the profile form." }, { status: 400 });
  }
  const parsed = profileSchema.safeParse(Object.fromEntries(
    ["firstName", "lastName", "phone", "about", "addressLine", "addressLine2", "city", "state", "district", "postalCode", "country"]
      .map((key) => [key, formData.get(key) ?? ""])
  ));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Check your profile details and try again." }, { status: 400 });

  const imageEntry = formData.get("image");
  if (imageEntry !== null && !(imageEntry instanceof File)) {
    return NextResponse.json({ error: "Upload a valid profile picture." }, { status: 400 });
  }
  let uploaded: UploadedMedia | undefined;
  if (isUploadedFile(imageEntry)) {
    try {
      uploaded = await uploadedImage(imageEntry);
    } catch (error) {
      return NextResponse.json({ error: error instanceof Error ? error.message : "The profile picture is invalid." }, { status: 400 });
    }
  }

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { id: true, role: true }
  });
  if (!user || (user.role !== "CUSTOMER" && user.role !== "VENDOR" && user.role !== "AFFILIATE")) {
    return NextResponse.json({ error: "Only customer, vendor and affiliate profiles can be updated here." }, { status: 403 });
  }
  const data = parsed.data;
  const countryCode = data.country.toUpperCase();
  const countryName = new Intl.DisplayNames(["en"], { type: "region" }).of(countryCode);
  if (!countryName || countryName === countryCode || countryName === "Unknown Region") {
    return NextResponse.json({ error: "Enter a valid two-letter country code." }, { status: 400 });
  }
  if ((user.role === "CUSTOMER" || user.role === "AFFILIATE") && (data.addressLine.length < 5 || data.city.length < 2)) {
    return NextResponse.json({ error: "Enter a street address and city for your profile." }, { status: 400 });
  }
  if (user.role === "VENDOR") {
    // Vendors ship orders: the full ship-from address is required for shipping rates.
    const addressErrors = validateVendorShippingAddress({ ...data, country: countryCode });
    if (Object.keys(addressErrors).length) {
      return NextResponse.json({ error: vendorAddressErrorSummary(addressErrors), fieldErrors: addressErrors }, { status: 400 });
    }
  }

  try {
    await prisma.$transaction(async (transaction) => {
      await transaction.user.update({
        where: { id: user.id },
        data: {
          firstName: data.firstName,
          lastName: data.lastName,
          name: `${data.firstName} ${data.lastName}`,
          phone: data.phone,
          about: data.about || null,
          ...(uploaded ? {
            image: "/api/account/profile/image",
            imageData: uploaded.data,
            imageType: uploaded.contentType
          } : {})
        }
      });

      if (user.role === "VENDOR") {
        const vendor = await transaction.vendor.findUnique({
          where: { userId: user.id },
          select: { id: true }
        });
        if (!vendor) throw new Error("Vendor profile not found.");
        await transaction.vendor.update({
          where: { id: vendor.id },
          data: {
            addressLine: data.addressLine || null,
            addressLine2: data.addressLine2 || null,
            city: data.city || null,
            state: data.state || null,
            district: data.district || null,
            postalCode: data.postalCode || null,
            country: countryName,
            countryCode
          }
        });
        return;
      }

      const defaultAddress = await transaction.address.findFirst({
        where: { userId: user.id, isDefault: true },
        select: { id: true }
      });
      await transaction.address.updateMany({ where: { userId: user.id }, data: { isDefault: false } });
      const addressData = {
        recipientName: `${data.firstName} ${data.lastName}`,
        phone: data.phone,
        addressLine: data.addressLine,
        addressLine2: data.addressLine2 || null,
        city: data.city,
        state: data.state || null,
        district: data.district || null,
        postalCode: data.postalCode || null,
        country: countryCode,
        isDefault: true
      };
      if (defaultAddress) {
        await transaction.address.update({ where: { id: defaultAddress.id }, data: addressData });
      } else {
        await transaction.address.create({ data: { ...addressData, userId: user.id } });
      }
    });
    return NextResponse.json({ updated: true });
  } catch (error) {
    console.error("Profile update failed.", error);
    return NextResponse.json({ error: "We could not update your profile." }, { status: 500 });
  }
}
