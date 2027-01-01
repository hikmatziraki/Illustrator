import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Vector Studio — Raster to SVG & EPS",
  description:
    "Convert PNG, JPG and WEBP images into clean vector SVG and Illustrator-10-compatible EPS in your browser. Guests convert free; sign in only to save projects.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="dark" suppressHydrationWarning>
      <body>{children}</body>
    </html>
  );
}
