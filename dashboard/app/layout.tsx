import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "ColdChain Intelligence",
  description: "Real-time cold-chain compliance monitoring powered by Condense",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
