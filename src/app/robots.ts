import type { MetadataRoute } from "next";
import { absoluteUrl } from "@/lib/seo";

// /vendor/register is public marketing, so only the seller dashboard sections are blocked.
const privatePaths = [
  "/account", "/admin", "/api", "/cart", "/checkout", "/orders", "/order-status", "/support",
  "/login", "/register", "/forgot-password", "/reset-password", "/verify-email",
  "/vendor$", "/vendor/analytics", "/vendor/earnings", "/vendor/notifications", "/vendor/orders",
  "/vendor/products", "/vendor/profile", "/vendor/returns", "/vendor/shipping"
];

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: "*", allow: ["/", "/api/products/*/media/"], disallow: privatePaths }],
    sitemap: absoluteUrl("/sitemap.xml"),
    host: absoluteUrl("/")
  };
}