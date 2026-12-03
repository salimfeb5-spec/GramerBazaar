/**
 * Cloudinary delivery URL checks for product videos.
 *
 * Cloudinary returns `secure_url` values in one of these shapes:
 *   https://res.cloudinary.com/<cloud_name>/video/upload/v123/<public_id>.mp4   (shared CDN — the default)
 *   https://<cloud_name>-res.cloudinary.com/video/upload/v123/<public_id>.mp4   (private CDN)
 *   https://<custom CNAME>/video/upload/…                                        (not used here)
 * The old check required `<cloud_name>.res.cloudinary.com`, a host Cloudinary never returns, so every
 * new or replacement video was rejected as "does not belong to this seller".
 */

function parse(value: string) {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

/** True when `value` is an HTTPS Cloudinary video delivery URL for `cloudName`. */
export function isCloudinaryVideoUrlForCloud(value: string, cloudName: string) {
  const url = parse(value);
  if (!url || url.protocol !== "https:" || !cloudName || url.username || url.password || url.port) return false;
  const host = url.hostname.toLowerCase();
  const cloud = cloudName.toLowerCase();
  const path = url.pathname;
  if (host === "res.cloudinary.com") return path.toLowerCase().startsWith(`/${cloud}/video/upload/`);
  if (host === `${cloud}-res.cloudinary.com` || host === `${cloud}.res.cloudinary.com`) return path.startsWith("/video/upload/");
  return false;
}

/** True for any HTTPS Cloudinary delivery host (used before redirecting to stored media URLs). */
export function isCloudinaryDeliveryUrl(value: string) {
  const url = parse(value);
  if (!url || url.protocol !== "https:" || url.username || url.password || url.port) return false;
  const host = url.hostname.toLowerCase();
  return host === "res.cloudinary.com" || host.endsWith("-res.cloudinary.com") || host.endsWith(".res.cloudinary.com");
}
