import type { MetadataRoute } from "next";

// Lets Gen be added to a phone's home screen as an app. On an iPhone that's also the only way a
// website can show notifications (Safari tabs can't).
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Gen",
    short_name: "Gen",
    description: "Personal AI image and video studio",
    start_url: "/",
    display: "standalone",
    background_color: "#0b0e14",
    theme_color: "#0b0e14",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
