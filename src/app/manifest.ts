import type { MetadataRoute } from "next";

/** Web app manifest: lets iPhone / iPad users "Add to Home Screen" (required for iOS web push). */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "GramerBazaar",
    short_name: "GramerBazaar",
    description: "Bangladesh's online village marketplace",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#006a4e"
  };
}
