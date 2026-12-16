import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import localFont from "next/font/local";
import "./globals.css";
import { AuthProvider } from "@/lib/auth-context";
import { EmailOptInModal } from "@/components/EmailOptInModal";
import { ToastProvider } from "@/design-system";

const figtree = localFont({
  src: [
    {
      path: "../fonts/figtree-latin-ext-wght-normal.woff2",
      weight: "300 900",
      style: "normal",
    },
    {
      path: "../fonts/figtree-latin-wght-normal.woff2",
      weight: "300 900",
      style: "normal",
    },
  ],
  variable: "--font-figtree",
  display: "swap",
});

const fraunces = localFont({
  src: [
    {
      path: "../fonts/fraunces-latin-ext-wght-italic.woff2",
      weight: "100 900",
      style: "italic",
    },
    {
      path: "../fonts/fraunces-latin-wght-italic.woff2",
      weight: "100 900",
      style: "italic",
    },
  ],
  variable: "--font-fraunces",
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL(
    process.env.NEXT_PUBLIC_APP_URL || "https://selectyourclinic.com",
  ),
  title: "SelectYourClinic — Choice, made clear.",
  description:
    "Explore verified dental clinics freely, match based on your criteria, unlock indicative pricing, and message directly — 100% free for patients.",
  alternates: {
    canonical: "/",
  },
  openGraph: {
    title: "SelectYourClinic — Choice, made clear.",
    description:
      "Verified dental clinics, transparent comparison, remote aftercare, and encrypted messaging — 100% free for patients.",
    url: "https://selectyourclinic.com",
    siteName: "SelectYourClinic",
    type: "website",
    locale: "en_US",
  },
  twitter: {
    card: "summary_large_image",
    title: "SelectYourClinic — Choice, made clear.",
    description:
      "Explore verified dental clinics freely and unlock pricing as soon as you match.",
  },
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "48x48" },
      { url: "/favicon.svg", type: "image/svg+xml" },
    ],
    apple: "/apple-touch-icon-180.png",
  },
  manifest: "/manifest.webmanifest",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#1D3B2F",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Reading the per-request nonce header activates dynamic nonce injection on Next.js scripts
  const reqHeaders = await headers();
  const nonce = reqHeaders.get("x-nonce") ?? undefined;

  return (
    <html
      lang="en"
      data-csp-nonce={nonce ? "active" : "none"}
      className={`${figtree.variable} ${fraunces.variable}`}
    >
      <body className="min-h-dvh bg-[#F3ECE1] text-[#1D3B2F] antialiased">
        <AuthProvider>
          <ToastProvider>
            {children}
            <EmailOptInModal />
          </ToastProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
