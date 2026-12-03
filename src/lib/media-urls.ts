export function productImageUrl(productId: string, image: string, index = 0, mediaId?: string) {
  return image.startsWith("data:")
    ? `/api/products/${encodeURIComponent(productId)}/media/${encodeURIComponent(mediaId ?? String(index))}`
    : image;
}

export function productImageMediaId(
  productId: string,
  image: string,
  index: number,
  media: { id: string; position: number }[]
) {
  if (image.startsWith("data:")) {
    return (media.find((item) => item.position === index) ?? media[index])?.id;
  }
  const prefix = `/api/products/${encodeURIComponent(productId)}/media/`;
  if (!image.startsWith(prefix)) return undefined;
  const reference = image.slice(prefix.length);
  if (/^\d+$/.test(reference)) return media[Number(reference)]?.id;
  return media.find((item) => encodeURIComponent(item.id) === reference)?.id;
}

export function productVideoUrl(productId: string, video: string, mediaId?: string) {
  return video.startsWith("data:")
    ? `/api/products/${encodeURIComponent(productId)}/media/${encodeURIComponent(mediaId ?? video)}`
    : video;
}

export function heroSlideImageUrl(slideId: string, image: string) {
  return image.startsWith("data:") ? `/api/hero-slides/${encodeURIComponent(slideId)}/image` : image;
}

export function vendorLogoUrl(slug: string, imageType: string | null, updatedAt: Date) {
  return imageType ? `/api/vendors/${encodeURIComponent(slug)}/logo?v=${updatedAt.getTime()}` : undefined;
}
