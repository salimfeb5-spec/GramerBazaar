import { NextResponse } from "next/server";
import { protectMutation } from "@/lib/api-security";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { checkJoinCode, createJoinedVendor, parseJoinForm } from "@/lib/vendor-join";
import { createVendorJoinSignInToken } from "@/lib/vendor-join-auth";
import { trustThisDevice } from "@/lib/payout-access";

/**
 * /vendor/join: "Create Account & Submit Product".
 * Signed out: creates the account (email confirmed by code), seller profile and pending product, then
 * returns a one-time token the page uses to sign the vendor in. Signed in with Google/Facebook (customer
 * account, no shop yet): upgrades the account to a seller and saves the product.
 */
export async function POST(request: Request) {
  const blocked = await protectMutation(request, { key: "vendor-join", limit: 10, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  const signedIn = Boolean(session?.user?.id);
  if (signedIn && session?.user?.role !== "CUSTOMER") {
    return NextResponse.json({ error: session?.user?.role === "VENDOR" ? "You already have a seller account. Add products from your Vendor Dashboard." : "This account type cannot open a shop." }, { status: 409 });
  }
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: "Submit the form again." }, { status: 400 });
  }
  const parsed = await parseJoinForm(form, !signedIn);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error, fieldErrors: parsed.fieldErrors }, { status: 400 });
  let codeId: string | undefined;
  if (parsed.data.account) {
    const code = await checkJoinCode(prisma, parsed.data.account.email, parsed.data.account.code);
    if (!code.ok) return NextResponse.json({ error: code.error, fieldErrors: { code: code.error } }, { status: 400 });
    codeId = code.codeId;
  }
  try {
    const result = await createJoinedVendor(prisma, parsed.data, { existingUserId: signedIn ? session?.user?.id : undefined, codeId });
    if (!result.ok) return NextResponse.json({ error: result.error, fieldErrors: result.fieldErrors }, { status: result.status });
    const signInToken = parsed.data.account ? await createVendorJoinSignInToken(result.userId) : null;
    // The email code was just entered on this browser: let the new seller connect a bank account on the
    // success page without a second code (30 minutes). Google/Facebook joins verify on the Earnings page.
    if (parsed.data.account) {
      await trustThisDevice(result.userId, false, { viaJoinCode: true }).catch((error: unknown) => {
        console.error("Vendor join: payout device trust failed.", error instanceof Error ? error.message : "unexpected error");
      });
    }
    return NextResponse.json({ created: true, productId: result.productId, signInToken }, { status: 201 });
  } catch (error) {
    console.error("Vendor join failed.", error instanceof Error ? error.message : "unexpected error");
    return NextResponse.json({ error: "We could not finish creating your shop. Please try again." }, { status: 500 });
  }
}
