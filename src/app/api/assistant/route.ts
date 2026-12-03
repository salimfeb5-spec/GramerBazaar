import { NextResponse } from "next/server";
import { z } from "zod";
import { protectMutation } from "@/lib/api-security";
import { prisma } from "@/lib/prisma";
import { productImageUrl } from "@/lib/media-urls";
import { productDescriptionText } from "@/lib/rich-text";
import { categories as demoCategories, products as demoProducts } from "@/lib/catalog";
import { getAIProvider } from "@/lib/ai-provider";
import { MARKET_CURRENCY } from "@/lib/market";

const requestSchema = z.object({
  query: z.string().trim().min(2).max(300),
  mode: z.enum(["search", "recommend", "similar", "compare", "gift", "category", "autocomplete"]).default("search"),
  excludeProductId: z.string().min(1).max(100).optional()
});

const responseSchema = z.object({
  answer: z.string().max(1200).default(""),
  productIds: z.array(z.string().max(100)).max(8).default([]),
  suggestions: z.array(z.string().trim().min(2).max(100)).max(5).default([]),
  categorySuggestions: z.array(z.string().trim().min(2).max(80)).max(5).default([])
});

const customerUnavailableMessage = "The Bazaar shopping assistant is temporarily unavailable. You can still search the catalog or browse categories.";
const stopWords = new Set(["show", "find", "need", "want", "looking", "for", "under", "with", "from", "that", "this", "these", "those", "compare", "similar", "products", "product", "suggest", "recommend", "please", "gift", "gifts", "me", "some", "the", "and", "can", "you", "what", "are", "is", "a", "an", "to", "my", "of", "on", "in"]);

type CatalogProduct = {
  id: string;
  name: string;
  description: string;
  price: number;
  image: string;
  category: string;
  rating: number;
  reviewCount: number;
};

function maxPriceFromQuery(query: string) {
  const match = query.match(/(?:under|below|less than|max(?:imum)?|up to)\s*\$?\s*(\d+(?:\.\d{1,2})?)/i);
  return match ? Number(match[1]) : null;
}

function rankProducts(products: CatalogProduct[], query: string, excludeProductId?: string) {
  const terms = query.toLowerCase().split(/\W+/).filter((term) => term.length > 2 && !stopWords.has(term));
  const maxPrice = maxPriceFromQuery(query);
  return products
    .filter((product) => product.id !== excludeProductId && (maxPrice === null || product.price <= maxPrice))
    .map((product) => ({
      product,
      score: terms.reduce((score, term) =>
        score +
        (product.name.toLowerCase().includes(term) ? 4 : 0) +
        (product.category.toLowerCase().includes(term) ? 3 : 0) +
        (product.description.toLowerCase().includes(term) ? 1 : 0), 0)
    }))
    .sort((left, right) => right.score - left.score || left.product.price - right.product.price);
}

function responseProducts(products: CatalogProduct[], ids: string[]) {
  const byId = new Map(products.map((product) => [product.id, product]));
  const ranked = ids.map((id) => byId.get(id)).filter((product): product is CatalogProduct => Boolean(product));
  return ranked.map((product) => ({
    ...product,
    image: productImageUrl(product.id, product.image)
  }));
}

async function loadCatalog(): Promise<CatalogProduct[]> {
  if (!process.env.DATABASE_URL) {
    return demoProducts.map((product) => ({ ...product, category: product.category }));
  }
  const records = await prisma.product.findMany({
    where: { isActive: true, isApproved: true, stock: { gt: 0 } },
    select: {
      id: true,
      name: true,
      description: true,
      price: true,
      image: true,
      category: { select: { name: true } },
      reviews: { where: { status: "APPROVED" }, select: { rating: true } }
    },
    take: 100
  });
  return records.map((product) => ({
    id: product.id,
    name: product.name,
    description: productDescriptionText(product.description),
    price: Number(product.price),
    image: product.image,
    category: product.category.name,
    rating: product.reviews.length ? product.reviews.reduce((sum, review) => sum + review.rating, 0) / product.reviews.length : 0,
    reviewCount: product.reviews.length
  }));
}

export async function POST(request: Request) {
  const blocked = await protectMutation(request, { key: "assistant", limit: 60, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const body: unknown = await request.json().catch(() => null);
  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Tell us a little more about what you are looking for." }, { status: 400 });

  try {
    const [allProducts, provider] = await Promise.all([loadCatalog(), getAIProvider()]);
    const ranked = rankProducts(allProducts, parsed.data.query, parsed.data.excludeProductId);
    const fallbackProducts = ranked.filter((item) => item.score > 0).slice(0, 5).map((item) => item.product);

    if (!provider) {
      return NextResponse.json({
        available: false,
        answer: customerUnavailableMessage,
        products: fallbackProducts.map((product) => ({ ...product, image: productImageUrl(product.id, product.image) })),
        suggestions: [],
        categorySuggestions: []
      });
    }

    const candidateProducts = (fallbackProducts.length ? fallbackProducts : ranked.slice(0, 30).map((item) => item.product)).slice(0, 30);
    const categories = process.env.DATABASE_URL
      ? (await prisma.category.findMany({ select: { name: true }, orderBy: { name: "asc" }, take: 100 })).map((category) => category.name)
      : demoCategories.map((category) => category.name);
    const prompt = [
      `Requested mode: ${parsed.data.mode}.`,
      `Customer request: ${parsed.data.query}`,
      `Allowed category names: ${JSON.stringify(categories)}.`,
      `Catalog products (only these may be recommended; use their exact IDs): ${JSON.stringify(candidateProducts.map(({ id, name, description, price, category, rating, reviewCount }) => ({ id, name, description, price, currency: MARKET_CURRENCY, category, rating, reviewCount })))}`,
      "Choose only products that truly match. Respect any stated budget. For comparisons, compare the requested catalog items fairly; for gifts, explain why the picks may suit the recipient; for category requests, return useful categorySuggestions. For autocomplete, return 2-4 concise search suggestions and a brief answer. Never invent product IDs, prices, or categories. If nothing fits, return no productIds and say so."
    ].join("\n");
    const raw = await provider.complete(prompt);
    let decoded: unknown;
    try {
      decoded = JSON.parse(raw);
    } catch {
      throw new Error("The AI provider returned an invalid response.");
    }
    const completion = responseSchema.safeParse(decoded);
    if (!completion.success) throw new Error("The AI provider returned an incomplete response.");

    const allowedIds = new Set(candidateProducts.map((product) => product.id));
    const selectedIds = completion.data.productIds.filter((id) => allowedIds.has(id) && id !== parsed.data.excludeProductId);
    const selectedProducts = responseProducts(candidateProducts, selectedIds);
    const allowedCategories = new Set(categories);
    const categorySuggestions = completion.data.categorySuggestions.filter((name) => allowedCategories.has(name));
    return NextResponse.json({
      available: true,
      answer: completion.data.answer || "Here are a few catalog finds to explore.",
      products: selectedProducts,
      suggestions: completion.data.suggestions,
      categorySuggestions
    });
  } catch (error) {
    console.error("AI shopping assistant request failed.", error);
    return NextResponse.json({
      available: false,
      answer: customerUnavailableMessage,
      products: [],
      suggestions: [],
      categorySuggestions: []
    });
  }
}
