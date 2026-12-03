import { randomUUID } from "node:crypto";
import { v2 as cloudinary } from "cloudinary";
import { uploadedImage } from "@/lib/uploaded-media";

type ReviewUpload = { publicId: string; url: string; mediaType: "IMAGE" | "VIDEO" };

export class InvalidReviewMediaError extends Error {}

function configure() {
  const { CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET } = process.env;
  if (!CLOUDINARY_CLOUD_NAME || !CLOUDINARY_API_KEY || !CLOUDINARY_API_SECRET) {
    throw new Error("Review media uploads are not configured.");
  }
  cloudinary.config({ cloud_name: CLOUDINARY_CLOUD_NAME, api_key: CLOUDINARY_API_KEY, api_secret: CLOUDINARY_API_SECRET, secure: true });
}

export async function uploadReviewMedia(file: File): Promise<ReviewUpload> {
  const image = file.type.startsWith("image/");
  let data: Uint8Array;
  if (image) {
    try {
      data = (await uploadedImage(file)).data;
    } catch (error) {
      throw new InvalidReviewMediaError(error instanceof Error ? error.message : "The review image is invalid.");
    }
  } else {
    const extension = file.name.split(".").pop()?.toLowerCase();
    if (file.size === 0 || file.size > 4 * 1024 * 1024 || !((extension === "mp4" && file.type === "video/mp4") || (extension === "mov" && file.type === "video/quicktime"))) {
      throw new InvalidReviewMediaError("Review videos must be MP4 or MOV files smaller than 4 MB.");
    }
    data = new Uint8Array(await file.arrayBuffer());
    if (data.length < 12 || Buffer.from(data.subarray(4, 8)).toString("ascii") !== "ftyp") throw new InvalidReviewMediaError("The review video is invalid.");
  }
  configure();
  const mediaType = image ? "IMAGE" : "VIDEO";
  const uploaded = await new Promise<ReviewUpload>((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream({
      resource_type: image ? "image" : "video",
      type: "authenticated",
      public_id: `gramerbazaar/reviews/${randomUUID()}`
    }, (error, result) => {
      if (error || !result) return reject(error ?? new Error("Cloudinary returned no upload result."));
      resolve({ publicId: result.public_id, url: result.secure_url, mediaType });
    });
    stream.end(Buffer.from(data));
  });
  return uploaded;
}

export async function deleteReviewMedia(media: { publicId: string; mediaType: string }) {
  if (!["IMAGE", "VIDEO"].includes(media.mediaType)) throw new Error("Unsupported review media type.");
  configure();
  const result = await cloudinary.uploader.destroy(media.publicId, {
    resource_type: media.mediaType === "IMAGE" ? "image" : "video",
    type: "authenticated",
    invalidate: true
  });
  if (result.result !== "ok" && result.result !== "not found") throw new Error("Cloudinary could not delete review media.");
}

export function reviewMediaUrl(media: { publicId: string; mediaType: string }) {
  if (!["IMAGE", "VIDEO"].includes(media.mediaType)) throw new Error("Unsupported review media type.");
  configure();
  return cloudinary.url(media.publicId, { resource_type: media.mediaType === "IMAGE" ? "image" : "video", type: "authenticated", sign_url: true, secure: true });
}
