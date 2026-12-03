import { VerifyEmailSignIn } from "@/components/VerifyEmailSignIn";
import { EmailRequestForm } from "@/components/EmailRequestForm";
import { VerificationWaiting } from "@/components/VerificationWaiting";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { readVerificationWaitProof, verificationWaitCookie } from "@/lib/verification-wait";
import { getT } from "@/lib/i18n/server";

export default async function VerifyEmailPage({ searchParams }: { searchParams: Promise<{ token?: string; sent?: string; request?: string }> }) {
  const t = await getT();
  const query = await searchParams;
  if (query.token) return <VerifyEmailSignIn token={query.token} />;
  const session = await auth();
  if (session?.user?.id) {
    const user = await prisma.user.findUnique({ where: { id: session.user.id }, select: { emailVerified: true } });
    if (user?.emailVerified) redirect("/account");
  }
  const userId = readVerificationWaitProof((await cookies()).get(verificationWaitCookie)?.value);
  if (userId && query.request !== "1") return <VerificationWaiting deliveryFailed={query.sent === "0"} />;
  return <main className="subpage" style={{ paddingTop: 32 }}>
    {query.sent === "0" && <div role="alert" className="form-error">{t("Your account was created, but the verification email could not be sent. Request another email below or contact support.")}</div>}
    <EmailRequestForm mode="verification" />
  </main>;
}
