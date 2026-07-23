import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Sweetpotato Digital Twin",
  description: "Planting-date-driven sweetpotato crop development demo",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
