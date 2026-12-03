import { FacebookAccountLink } from "@/components/FacebookAccountLink";
import { prisma } from "@/lib/prisma";

export async function FacebookAccountSettings({ userId, returnTo }: { userId: string; returnTo: string }) {
  const linked = await prisma.account.findFirst({
    where: { userId, provider: "facebook" },
    select: { providerAccountId: true }
  });
  const enabled = Boolean(process.env.FACEBOOK_CLIENT_ID?.trim() && process.env.FACEBOOK_CLIENT_SECRET?.trim());
  return <FacebookAccountLink linked={Boolean(linked)} enabled={enabled} returnTo={returnTo} />;
}
