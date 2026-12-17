import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "@/ui/tokens.css";
import "../../docs/design/system/components/bundle.css";

export const metadata: Metadata = {
  title: "MyARC",
  description: "Club management for amateur radio clubs.",
  icons: {
    icon: [{ url: "/icons/favicon-32.png", sizes: "32x32" }],
    apple: "/icons/apple-touch-icon.png",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en-US">
      <body>{children}</body>
    </html>
  );
}
