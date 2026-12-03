import { recordEmailOpen } from "@/lib/email-tracking";

// 1×1 transparent GIF.
const pixel = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");

/** Email open pixel (vendor engagement / review requests). Always returns the image, never an error. */
export async function GET(_request: Request, { params }: { params: Promise<{ trackingId: string }> }) {
  const { trackingId } = await params;
  await recordEmailOpen(trackingId.replace(/\.gif$/, "")).catch(() => undefined);
  return new Response(new Uint8Array(pixel), {
    headers: { "Content-Type": "image/gif", "Cache-Control": "no-store, max-age=0", "Content-Length": String(pixel.length) }
  });
}
