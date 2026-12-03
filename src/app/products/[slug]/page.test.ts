import assert from "node:assert/strict";
import test from "node:test";
import { generateMetadata } from "@/app/products/[slug]/page";
import { imageUrl, products } from "@/lib/catalog";

test("product metadata uses the product name, lead image, and canonical path only", async () => {
  const previousDatabaseUrl = process.env.DATABASE_URL;
  const previousAuthUrl = process.env.NEXTAUTH_URL;
  const previousPublicSiteUrl = process.env.NEXT_PUBLIC_SITE_URL;
  delete process.env.DATABASE_URL;
  delete process.env.NEXT_PUBLIC_SITE_URL;
  process.env.NEXTAUTH_URL = "https://gramerbazaar.com";

  try {
    const product = products.find((item) => item.id === "handwoven-jute-tote");
    assert.ok(product);
    const metadata = await generateMetadata({ params: Promise.resolve({ slug: product.id }) });
    const serialized = JSON.parse(JSON.stringify(metadata)) as {
      title?: { absolute?: string };
      description?: string;
      alternates?: { canonical?: string };
      openGraph?: { title?: string; description?: string; url?: string; images?: { url: string }[] };
      twitter?: { title?: string; description?: string; images?: string[] };
      other?: Record<string, string>;
    };

    assert.equal(serialized.title?.absolute, product.name);
    assert.equal(serialized.description, product.name);
    assert.equal(serialized.alternates?.canonical, `/products/${product.id}`);
    assert.equal(serialized.openGraph?.title, product.name);
    assert.equal(serialized.openGraph?.description, product.name);
    assert.equal(serialized.openGraph?.url, `/products/${product.id}`);
    assert.deepEqual(serialized.openGraph?.images?.map((image) => image.url), [imageUrl(product.image)]);
    assert.equal(serialized.twitter?.title, product.name);
    assert.equal(serialized.twitter?.description, product.name);
    assert.deepEqual(serialized.twitter?.images, [imageUrl(product.image)]);
    assert.equal(serialized.other, undefined);
  } finally {
    if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousDatabaseUrl;
    if (previousAuthUrl === undefined) delete process.env.NEXTAUTH_URL;
    else process.env.NEXTAUTH_URL = previousAuthUrl;
    if (previousPublicSiteUrl === undefined) delete process.env.NEXT_PUBLIC_SITE_URL;
    else process.env.NEXT_PUBLIC_SITE_URL = previousPublicSiteUrl;
  }
});
