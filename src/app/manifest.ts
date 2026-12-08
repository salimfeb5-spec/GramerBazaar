import type { MetadataRoute } from "next";

/** Web app manifest: lets iPhone / iPad users "Add to Home Screen" (required for iOS web push). */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "GramerBazaar",
    short_name: "GramerBazaar",
    description: "বাংলাদেশের বিশ্বস্ত অনলাইন বাজার — Bangladesh's trusted online marketplace",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#006a4e",
    lang: "bn-BD",
    icons: [
      { src: "/icon-192.png?v=2", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png?v=2", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/apple-touch-icon.png?v=2", sizes: "180x180", type: "image/png" }
    ]
  };
}
