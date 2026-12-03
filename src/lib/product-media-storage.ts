import { randomUUID } from "node:crypto";
import { v2 as cloudinary } from "cloudinary";
import { isCloudinaryVideoUrlForCloud } from "@/lib/cloudinary-urls";

const MAX_VIDEO_BYTES = 10 * 1024 * 1024;

function configureCloudinary() {
  const { CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET } = process.env;
  if (!CLOUDINARY_CLOUD_NAME || !CLOUDINARY_API_KEY || !CLOUDINARY_API_SECRET) {
    throw new Error("Product video uploads require CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET.");
  }
  cloudinary.config({
    cloud_name: CLOUDINARY_CLOUD_NAME,
    api_key: CLOUDINARY_API_KEY,
    api_secret: CLOUDINARY_API_SECRET,
    secure: true
  });
  return { cloudName: CLOUDINARY_CLOUD_NAME, apiKey: CLOUDINARY_API_KEY, apiSecret: CLOUDINARY_API_SECRET };
}

export function createProductVideoUploadSignature(vendorId: string) {
  const { cloudName, apiKey, apiSecret } = configureCloudinary();
  const timestamp = Math.floor(Date.now() / 1000);
  const publicId = `gramerbazaar/products/${vendorId}/${randomUUID()}`;
  const allowedFormats = "mp4";
  const signature = cloudinary.utils.api_sign_request(
    { timestamp, public_id: publicId, allowed_formats: allowedFormats },
    apiSecret
  );
  return { cloudName, apiKey, timestamp, publicId, allowedFormats, signature };
}

export async function verifyProductVideoUpload(
  vendorId: string,
  input: { publicId: string; url: string; fileName: string }
) {
  const { cloudName } = configureCloudinary();
  const prefix = `gramerbazaar/products/${vendorId}/`;
  try {
    new URL(input.url);
  } catch {
    throw new Error("The uploaded product video URL is invalid.");
  }
  // Ownership: the signed upload puts each vendor's videos under their own folder, and the URL must be
  // a video delivery URL on this site's Cloudinary account. Cloudinary's API then confirms both match.
  if (!input.publicId.startsWith(prefix) || input.publicId.includes("..") || !isCloudinaryVideoUrlForCloud(input.url, cloudName)) {
    throw new Error("The uploaded product video does not belong to this seller.");
  }

  const result: unknown = await cloudinary.api.resource(input.publicId, {
    resource_type: "video",
    type: "upload"
  });
  if (
    typeof result !== "object" ||
    result === null ||
    !("secure_url" in result) ||
    result.secure_url !== input.url ||
    !("public_id" in result) ||
    result.public_id !== input.publicId ||
    !("format" in result) ||
    result.format !== "mp4" ||
    !("bytes" in result) ||
    typeof result.bytes !== "number" ||
    result.bytes < 12 ||
    result.bytes > MAX_VIDEO_BYTES ||
    !("resource_type" in result) ||
    result.resource_type !== "video"
  ) {
    throw new Error("Product videos must be valid MP4 files no larger than 10 MB.");
  }

  const fileName = input.fileName.trim().replace(/[\r\n]/g, "").slice(0, 255);
  return { url: input.url, publicId: input.publicId, fileName: fileName || "product-video.mp4" };
}

export async function deleteProductVideo(publicId: string) {
  configureCloudinary();
  const result = await cloudinary.uploader.destroy(publicId, {
    resource_type: "video",
    type: "upload",
    invalidate: true
  });
  if (result.result !== "ok" && result.result !== "not found") {
    throw new Error("Cloudinary could not delete the product video.");
  }
}
