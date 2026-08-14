import type { Metadata } from "next";

import { ThemeProvider } from "@framekin/ui/theme";
import { Geist, Geist_Mono } from "next/font/google";
import { QueryProvider } from "~/providers/query";

import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Framekin Video Matcher",
  description: "Cross-aspect-ratio creative matching for uploaded MP4s",
};

export default function RootLayout(props: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <body className="flex min-h-full flex-col font-sans">
        <ThemeProvider>
          <QueryProvider>{props.children}</QueryProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
