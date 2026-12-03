import Link from "next/link";
import { PortalNavigation } from "@/components/PortalNavigation";
import { SocialQueue, type QueuePost } from "@/components/SocialQueue";
import { requireAdmin } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";
import { listPostQueue } from "@/lib/social-posts";

export const dynamic = "force-dynamic";

export default async function SocialQueuePage() {
  await requireAdmin();
  const posts = await listPostQueue(prisma);
  const views: QueuePost[] = posts.map((post) => ({
    id: post.id, caption: post.caption, status: post.status, mediaUrls: post.mediaUrls, updatedAt: post.updatedAt.toISOString(),
    publishedAt: post.publishedAt?.toISOString() ?? null, externalPostId: post.externalPostId, permalink: post.permalink, attempts: post.attempts,
        scheduledAt: post.scheduledAt?.toISOString() ?? null, nextAttemptAt: post.nextAttemptAt?.toISOString() ?? null,
    lastError: post.lastError, account: { name: post.account.name, platform: post.account.platform }, createdBy: post.createdBy
  }));
  return <main className="subpage">
    <h1>Social approval queue</h1>
    <PortalNavigation type="admin" />
    <p><Link href="/admin/social">Social media</Link> · <Link href="/admin/social/drafts">Drafts</Link></p>
    <SocialQueue posts={views} />
  </main>;
}
