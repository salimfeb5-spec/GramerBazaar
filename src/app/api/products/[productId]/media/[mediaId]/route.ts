import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { isCloudinaryDeliveryUrl } from "@/lib/cloudinary-urls";
import { isAdminRole } from "@/lib/admin-roles";
import { isAllowedSupplierMediaUrl, SUPPLIER_VIDEO_REFERER } from "@/lib/supplier-media";

/** Parses a single "bytes=start-end" range against a known size; null when absent or unsatisfiable. */
function byteRange(header: string | null, size: number) {
  const match = header?.match(/^bytes=(\d*)-(\d*)$/);
  if (!match || (!match[1] && !match[2])) return null;
  let start = match[1] ? Number(match[1]) : size - Number(match[2]);
  let end = match[1] && match[2] ? Number(match[2]) : size - 1;
  start = Math.max(0, start);
  end = Math.min(end, size - 1);
  return start <= end ? { start, end } : "unsatisfiable" as const;
}

type MediaRouteProps = { params: Promise<{ productId: string; mediaId: string }> };

export async function GET(request: Request, { params }: MediaRouteProps) {
  const { productId, mediaId } = await params;
  const select = {
    productId: true,
    type: true,
    contentType: true,
    data: true,
    url: true,
    fileName: true,
    product: { select: { isActive: true, isApproved: true, vendor: { select: { userId: true } } } }
  } as const;
  // Listings reference images by position (e.g. /media/0) because they do not load media ids.
  const media = /^\d+$/.test(mediaId)
    ? (await prisma.productMedia.findMany({ where: { productId, type: "IMAGE" }, orderBy: [{ position: "asc" }, { createdAt: "asc" }], skip: Number(mediaId), take: 1, select }))[0] ?? null
    : await prisma.productMedia.findUnique({ where: { id: mediaId }, select });
  if (!media || media.productId !== productId) {
    return NextResponse.json({ error: "That product media is unavailable." }, { status: 404 });
  }
  const publiclyVisible = media.product.isActive && media.product.isApproved;
  if (!publiclyVisible) {
    const session = await auth();
    if (!isAdminRole(session?.user?.role) && session?.user?.id !== media.product.vendor?.userId) {
      return NextResponse.json({ error: "That product media is unavailable." }, { status: 404 });
    }
  }
  if (!["image/jpeg", "image/png", "image/webp", "video/mp4"].includes(media.contentType)) {
    return NextResponse.json({ error: "That product media is unavailable." }, { status: 404 });
  }
  const cacheControl = publiclyVisible ? "public, max-age=60, stale-while-revalidate=300" : "private, no-store";
  // Supplier product video too large to cache: streamed through GramerBazaar so customers never see the
  // supplier URL. Range requests are passed through (Safari needs them to play MP4).
  if (media.url && media.type === "VIDEO" && isAllowedSupplierMediaUrl(media.url)) {
    const range = request.headers.get("range");
    const upstream = await fetch(media.url, {
      headers: { Referer: SUPPLIER_VIDEO_REFERER, ...(range && /^bytes=\d*-\d*$/.test(range) ? { Range: range } : {}) },
      redirect: "follow",
      signal: AbortSignal.timeout(25_000),
      cache: "no-store"
    }).catch(() => null);
    if (!upstream || !upstream.body || (upstream.status !== 200 && upstream.status !== 206) || (upstream.url && !isAllowedSupplierMediaUrl(upstream.url))) {
      return NextResponse.json({ error: "That product media is unavailable." }, { status: 502 });
    }
    const headers = new Headers({ "Content-Type": "video/mp4", "Accept-Ranges": "bytes", "Cache-Control": publiclyVisible ? "public, max-age=3600, stale-while-revalidate=86400" : "private, no-store", "X-Content-Type-Options": "nosniff" });
    for (const name of ["content-length", "content-range"]) {
      const value = upstream.headers.get(name);
      if (value) headers.set(name, value);
    }
    return new Response(upstream.body, { status: upstream.status, headers });
  }
  if (media.url) {
    if (!isCloudinaryDeliveryUrl(media.url)) {
      return NextResponse.json({ error: "That product media is unavailable." }, { status: 404 });
    }
    const remoteUrl = new URL(media.url);
    return new Response(null, {
      status: 302,
      headers: {
        Location: remoteUrl.toString(),
        "Cache-Control": publiclyVisible ? "public, max-age=60, stale-while-revalidate=300" : "private, no-store",
        "X-Content-Type-Options": "nosniff"
      }
    });
  }
  if (!media.data) return NextResponse.json({ error: "That product media is unavailable." }, { status: 404 });
  // Stored videos answer byte-range requests (required by Safari/iOS to play MP4).
  if (media.type === "VIDEO") {
    const size = media.data.byteLength;
    const range = byteRange(request.headers.get("range"), size);
    if (range === "unsatisfiable") return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
    const headers = { "Content-Type": media.contentType, "Accept-Ranges": "bytes", "Cache-Control": cacheControl, "X-Content-Type-Options": "nosniff" };
    if (range) {
      return new Response(media.data.slice(range.start, range.end + 1), { status: 206, headers: { ...headers, "Content-Range": `bytes ${range.start}-${range.end}/${size}`, "Content-Length": String(range.end - range.start + 1) } });
    }
    return new Response(media.data, { headers: { ...headers, "Content-Length": String(size) } });
  }
  return new Response(media.data, {
    headers: {
      "Content-Type": media.contentType,
      "Cache-Control": cacheControl,
      "X-Content-Type-Options": "nosniff"
    }
  });
}
