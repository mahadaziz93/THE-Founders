import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "The Founders",
    short_name: "Founders",
    description:
      "Professional networking, visual storytelling, and startup ecosystem for founders and builders.",
    start_url: "/feed",
    display: "standalone",
    background_color: "#f8fafc",
    theme_color: "#2952cc",
    icons: [
      {
        src: "/brand/logo-192.png",
        sizes: "192x192",
        type: "image/png",
      },
      {
        src: "/brand/logo-512.png",
        sizes: "512x512",
        type: "image/png",
      },
    ],
  };
}
