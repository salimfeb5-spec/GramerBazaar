// Hosts the supplier serves product media from, and the Referer its video server requires.
// Used by the product media route to stream supplier videos without exposing their URLs to customers.
const ALLOWED_HOST_SUFFIXES = [".cjdropshipping.com", ".cjdropshipping.cn", ".aliyuncs.com", ".alicdn.com"];

export const SUPPLIER_VIDEO_REFERER = "https://developers.cjdropshipping.com/";

export function isAllowedCjImageUrl(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443")) return false;
    const host = url.hostname.toLowerCase();
    return ALLOWED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix) || host === suffix.slice(1));
  } catch {
    return false;
  }
}

export const isAllowedSupplierMediaUrl = isAllowedCjImageUrl;
