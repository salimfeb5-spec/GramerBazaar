import type { PrismaClient } from "@prisma/client";
import sharp from "sharp";

// Instagram feed images must be between 4:5 (portrait) and 1.91:1 (landscape), JPEG, and at most 8 MB.
export const minAspect = 0.8;
export const maxAspect = 1.91;
export const maxWidth = 1440;
const maxInputBytes = 20 * 1024 * 1024;

export function targetSize(width: number, height: number) {
  if (!(width > 0) || !(height > 0)) throw new Error("The image has no usable dimensions.");
  const aspect = width / height;
  let canvasWidth = width;
  let canvasHeight = height;
  if (aspect < minAspect) canvasWidth = Math.ceil(height * minAspect);
  else if (aspect > maxAspect) canvasHeight = Math.ceil(width / maxAspect);
  const scale = canvasWidth > maxWidth ? maxWidth / canvasWidth : 1;
  return {
    canvasWidth: Math.max(1, Math.round(canvasWidth * scale)),
    canvasHeight: Math.max(1, Math.round(canvasHeight * scale)),
    scale
  };
}

// Normalizes any supported upload to an sRGB JPEG with a legal aspect ratio. Out-of-range images are padded with white, never cropped.
export async function prepareSocialImage(input: Uint8Array) {
  if (input.byteLength === 0 || input.byteLength > maxInputBytes) throw new Error("The product image is empty or too large.");
  const oriented = sharp(input, { failOn: "error" }).rotate();
  const { data, info } = await oriented.flatten({ background: "#ffffff" }).toColorspace("srgb").raw().toBuffer({ resolveWithObject: true });
  const size = targetSize(info.width, info.height);
  const scaledWidth = Math.max(1, Math.round(info.width * size.scale));
  const scaledHeight = Math.max(1, Math.round(info.height * size.scale));
  const buffer = await sharp(data, { raw: { width: info.width, height: info.height, channels: info.channels } })
    .resize(scaledWidth, scaledHeight, { fit: "fill" })
    .extend({
      top: Math.floor((size.canvasHeight - scaledHeight) / 2),
      bottom: Math.ceil((size.canvasHeight - scaledHeight) / 2),
      left: Math.floor((size.canvasWidth - scaledWidth) / 2),
      right: Math.ceil((size.canvasWidth - scaledWidth) / 2),
      background: "#ffffff"
    })
    .jpeg({ quality: 86 })
    .toBuffer();
  const output = await sharp(buffer).metadata();
  return { buffer, width: output.width ?? size.canvasWidth, height: output.height ?? size.canvasHeight };
}

/** The product's first photo as the social JPEG (same as /api/social/image/<productId>), read from the database. */
export async function productSocialImage(prisma: PrismaClient, productId: string) {
  const media = await prisma.productMedia.findFirst({
    where: { productId, type: "IMAGE", contentType: { in: ["image/jpeg", "image/png", "image/webp"] } },
    orderBy: [{ position: "asc" }, { createdAt: "asc" }],
    select: { data: true }
  });
  if (!media?.data) throw new Error("The product has no stored photo.");
  return (await prepareSocialImage(media.data)).buffer;
}
