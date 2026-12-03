import assert from "node:assert/strict";
import { test } from "node:test";
import { InvalidReviewMediaError, uploadReviewMedia } from "./review-media";

test("review media rejects invalid files before contacting Cloudinary", async () => {
  await assert.rejects(uploadReviewMedia(new File(["not an image"], "photo.jpg", { type: "image/jpeg" })), InvalidReviewMediaError);
  await assert.rejects(uploadReviewMedia(new File(["not a video"], "movie.mov", { type: "video/quicktime" })), InvalidReviewMediaError);
  await assert.rejects(uploadReviewMedia(new File(["bad"], "movie.mov", { type: "video/mp4" })), InvalidReviewMediaError);
});
