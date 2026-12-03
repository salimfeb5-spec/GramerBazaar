const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_VIDEO_BYTES = 10 * 1024 * 1024;

const imageMimeByExtension: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp"
};

export type UploadedMedia = { data: Uint8Array<ArrayBuffer>; contentType: string };

function isValidImageSignature(bytes: Buffer, mimeType: string) {
  if (mimeType === "image/jpeg") return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (mimeType === "image/png") return bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  return bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP";
}

export async function uploadedImage(file: File): Promise<UploadedMedia> {
  if (file.size === 0 || file.size > MAX_IMAGE_BYTES) throw new Error("Each product or slide image must be smaller than 5 MB.");
  const extension = file.name.split(".").pop()?.toLowerCase();
  const expectedMime = extension ? imageMimeByExtension[extension] : undefined;
  if (!expectedMime || file.type !== expectedMime) throw new Error("Images must be JPG, JPEG, PNG, or WEBP files.");
  const bytes = Buffer.from(await file.arrayBuffer());
  if (!isValidImageSignature(bytes, expectedMime)) throw new Error("The uploaded image file is not valid.");
  return { data: new Uint8Array(bytes), contentType: expectedMime };
}

export async function uploadedMp4(file: File): Promise<UploadedMedia> {
  if (file.size === 0 || file.size > MAX_VIDEO_BYTES) throw new Error("Product videos must be MP4 files no larger than 10 MB.");
  if (!file.name.toLowerCase().endsWith(".mp4") || file.type !== "video/mp4") {
    throw new Error("Product videos must be MP4 files no larger than 10 MB.");
  }
  const bytes = Buffer.from(await file.arrayBuffer());
  if (bytes.length < 12 || bytes.toString("ascii", 4, 8) !== "ftyp") throw new Error("The uploaded video is not a valid MP4 file.");
  return { data: new Uint8Array(bytes), contentType: "video/mp4" };
}

export function isUploadedFile(value: FormDataEntryValue | null): value is File {
  return value instanceof File && value.size > 0;
}
