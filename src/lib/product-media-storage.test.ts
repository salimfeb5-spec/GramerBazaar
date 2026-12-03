import assert from "node:assert/strict";
import test, { mock } from "node:test";
import { v2 as cloudinary } from "cloudinary";
import { createProductVideoUploadSignature, verifyProductVideoUpload } from "@/lib/product-media-storage";
import { isCloudinaryDeliveryUrl, isCloudinaryVideoUrlForCloud } from "@/lib/cloudinary-urls";

const cloudinaryVariables = ["CLOUDINARY_CLOUD_NAME", "CLOUDINARY_API_KEY", "CLOUDINARY_API_SECRET"] as const;

function withEnvironment(values: Record<string, string | undefined>, run: () => void) {
  const previous = Object.fromEntries(cloudinaryVariables.map((key) => [key, process.env[key]]));
  for (const key of cloudinaryVariables) {
    const value = values[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    run();
  } finally {
    for (const key of cloudinaryVariables) {
      const value = previous[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test("video upload signature binds the vendor path and MP4 format", () => {
  withEnvironment({
    CLOUDINARY_CLOUD_NAME: "test-cloud",
    CLOUDINARY_API_KEY: "test-key",
    CLOUDINARY_API_SECRET: "test-secret"
  }, () => {
    const upload = createProductVideoUploadSignature("vendor-123");
    assert.equal(upload.cloudName, "test-cloud");
    assert.equal(upload.apiKey, "test-key");
    assert.equal(upload.allowedFormats, "mp4");
    assert.match(upload.publicId, /^gramerbazaar\/products\/vendor-123\/[0-9a-f-]+$/);
    assert.equal(upload.signature, cloudinary.utils.api_sign_request({
      timestamp: upload.timestamp,
      public_id: upload.publicId,
      allowed_formats: upload.allowedFormats
    }, "test-secret"));
  });
});

test("video verification rejects assets outside the vendor folder before a provider lookup", async () => {
  await new Promise<void>((resolve, reject) => {
    withEnvironment({
      CLOUDINARY_CLOUD_NAME: "test-cloud",
      CLOUDINARY_API_KEY: "test-key",
      CLOUDINARY_API_SECRET: "test-secret"
    }, () => {
      void verifyProductVideoUpload("vendor-123", {
        publicId: "gramerbazaar/products/another-vendor/video",
        url: "https://test-cloud.res.cloudinary.com/video/upload/video.mp4",
        fileName: "video.mp4"
      }).then(() => reject(new Error("Expected an invalid owner path to be rejected.")), (error: unknown) => {
        assert.match(error instanceof Error ? error.message : "", /does not belong to this seller/);
        resolve();
      });
    });
  });
});

test("video upload reports missing Cloudinary configuration explicitly", () => {
  withEnvironment({}, () => {
    assert.throws(
      () => createProductVideoUploadSignature("vendor-123"),
      /CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET/
    );
  });
});

async function withEnvironmentAsync(values: Record<string, string | undefined>, run: () => Promise<void>) {
  const previous = Object.fromEntries(cloudinaryVariables.map((key) => [key, process.env[key]]));
  for (const key of cloudinaryVariables) {
    const value = values[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    await run();
  } finally {
    for (const key of cloudinaryVariables) {
      const value = previous[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

const testCloud = { CLOUDINARY_CLOUD_NAME: "test-cloud", CLOUDINARY_API_KEY: "test-key", CLOUDINARY_API_SECRET: "test-secret" };
const sharedCdnUrl = "https://res.cloudinary.com/test-cloud/video/upload/v1732300000/gramerbazaar/products/vendor-123/9b2f.mp4";

test("Cloudinary video URLs: real secure_url shapes are accepted for this cloud only", () => {
  assert.equal(isCloudinaryVideoUrlForCloud(sharedCdnUrl, "test-cloud"), true);
  assert.equal(isCloudinaryVideoUrlForCloud("https://test-cloud-res.cloudinary.com/video/upload/v1/gramerbazaar/products/vendor-123/a.mp4", "test-cloud"), true);
  assert.equal(isCloudinaryVideoUrlForCloud("https://test-cloud.res.cloudinary.com/video/upload/video.mp4", "test-cloud"), true);
  assert.equal(isCloudinaryVideoUrlForCloud("https://res.cloudinary.com/other-cloud/video/upload/v1/x.mp4", "test-cloud"), false);
  assert.equal(isCloudinaryVideoUrlForCloud("https://res.cloudinary.com/test-cloud/image/upload/v1/x.jpg", "test-cloud"), false);
  assert.equal(isCloudinaryVideoUrlForCloud("http://res.cloudinary.com/test-cloud/video/upload/v1/x.mp4", "test-cloud"), false);
  assert.equal(isCloudinaryVideoUrlForCloud("https://res.cloudinary.com.evil.example/test-cloud/video/upload/x.mp4", "test-cloud"), false);
  assert.equal(isCloudinaryVideoUrlForCloud("https://evil.example/test-cloud/video/upload/x.mp4", "test-cloud"), false);
  assert.equal(isCloudinaryDeliveryUrl(sharedCdnUrl), true);
  assert.equal(isCloudinaryDeliveryUrl("https://test-cloud-res.cloudinary.com/video/upload/a.mp4"), true);
  assert.equal(isCloudinaryDeliveryUrl("https://res.cloudinary.com.evil.example/a.mp4"), false);
  assert.equal(isCloudinaryDeliveryUrl("https://evilres.cloudinary.com.example/a.mp4"), false);
});

test("video verification accepts the vendor's own upload as Cloudinary returns it (new and replacement videos)", async () => {
  await withEnvironmentAsync(testCloud, async () => {
    const resource = mock.method(cloudinary.api, "resource", async () => ({
      secure_url: sharedCdnUrl,
      public_id: "gramerbazaar/products/vendor-123/9b2f",
      format: "mp4",
      bytes: 2_400_000,
      resource_type: "video"
    }));
    try {
      const verified = await verifyProductVideoUpload("vendor-123", { publicId: "gramerbazaar/products/vendor-123/9b2f", url: sharedCdnUrl, fileName: "demo.mp4" });
      assert.deepEqual(verified, { url: sharedCdnUrl, publicId: "gramerbazaar/products/vendor-123/9b2f", fileName: "demo.mp4" });
      assert.equal(resource.mock.callCount(), 1);
    } finally {
      resource.mock.restore();
    }
  });
});

test("video verification rejects another seller's video, another cloud and a mismatched provider record", async () => {
  await withEnvironmentAsync(testCloud, async () => {
    const resource = mock.method(cloudinary.api, "resource", async () => ({
      secure_url: "https://res.cloudinary.com/test-cloud/video/upload/v2/gramerbazaar/products/vendor-123/other.mp4",
      public_id: "gramerbazaar/products/vendor-123/9b2f",
      format: "mp4",
      bytes: 2_400_000,
      resource_type: "video"
    }));
    try {
      await assert.rejects(verifyProductVideoUpload("vendor-999", { publicId: "gramerbazaar/products/vendor-123/9b2f", url: sharedCdnUrl, fileName: "x.mp4" }), /does not belong to this seller/);
      await assert.rejects(verifyProductVideoUpload("vendor-123", { publicId: "gramerbazaar/products/vendor-123/9b2f", url: "https://res.cloudinary.com/other-cloud/video/upload/v1/x.mp4", fileName: "x.mp4" }), /does not belong to this seller/);
      await assert.rejects(verifyProductVideoUpload("vendor-123", { publicId: "gramerbazaar/products/vendor-123/../vendor-999/x", url: sharedCdnUrl, fileName: "x.mp4" }), /does not belong to this seller/);
      assert.equal(resource.mock.callCount(), 0);
      await assert.rejects(verifyProductVideoUpload("vendor-123", { publicId: "gramerbazaar/products/vendor-123/9b2f", url: sharedCdnUrl, fileName: "x.mp4" }), /valid MP4/);
    } finally {
      resource.mock.restore();
    }
  });
});
