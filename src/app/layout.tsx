import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { BrandDefs } from "@/components/ui/brand";
import "./globals.css";
import { TooltipLayer } from "@/components/tooltip-layer";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Gen",
  description: "Personal AI image and video studio",
  icons: { apple: "/apple-touch-icon.png" },
  appleWebApp: { capable: true, title: "Gen", statusBarStyle: "black-translucent" },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col bg-canvas text-ink">
        <BrandDefs />
        {children}
        <TooltipLayer />
      </body>
    </html>
  );
}
