import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import localFont from "next/font/local";
import "./globals.css";
import { AuthProvider } from "@/lib/auth-context";
import { AdminTestModeBar } from "@/components/AdminTestModeBar";
import { CookieConsentBanner } from "@/components/CookieConsentBanner";
import { EmailOptInModal } from "@/components/EmailOptInModal";
import { PwaInstallPrompt } from "@/components/PwaInstallPrompt";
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
  title: {
    default: "SelectYourClinic — Find the Right Dental Clinic for You",
    template: "%s | SelectYourClinic",
  },
  description:
    "Compare audited dental clinics in Istanbul & abroad by stay length, visits, languages, and remote aftercare. Match freely and receive your personalized treatment plan and price after consultation — 100% free for patients.",
  keywords: [
    "SelectYourClinic",
    "Select Your Clinic",
    "dental clinic Turkey",
    "verified dental clinics Istanbul",
    "dental implants Turkey",
    "dental veneers Istanbul",
    "compare dental clinics abroad",
    "international dental care",
    "dental tourism Turkey",
    "hollywood smile Istanbul",
  ],
  applicationName: "SelectYourClinic",
  authors: [{ name: "SelectYourClinic", url: "https://selectyourclinic.com" }],
  creator: "SelectYourClinic",
  publisher: "SelectYourClinic",
  category: "Health & Dental Care",
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-image-preview": "large",
      "max-snippet": -1,
      "max-video-preview": -1,
    },
  },
  alternates: {
    canonical: "https://selectyourclinic.com/",
  },
  verification: {
    google: "ZwKSyTC_sqT_t-QG7uQmDNWOrso_UHlg_m5aoV863XI",
  },
  openGraph: {
    title: "SelectYourClinic — Choice, made clear.",
    description:
      "Compare audited dental clinics by stay length, visits, languages, and remote aftercare — personalized pricing revealed after your consultation. 100% free for patients.",
    url: "https://selectyourclinic.com",
    siteName: "SelectYourClinic",
    type: "website",
    locale: "en_US",
  },
  twitter: {
    card: "summary_large_image",
    title: "SelectYourClinic — Choice, made clear.",
    description:
      "Compare audited dental clinics and receive your personalized treatment plan and price after consultation — 100% free for patients.",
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

  const organizationJsonLd = {
    "@context": "https://schema.org",
    "@type": "Organization",
    name: "SelectYourClinic",
    alternateName: "Select Your Clinic",
    url: "https://selectyourclinic.com",
    logo: "https://selectyourclinic.com/brand/logo-light.svg",
    email: "info@selectyourclinic.com",
    sameAs: [
      "https://www.instagram.com/select_yourclinic",
      "https://tiktok.com/@selectyourclinic",
      "https://www.facebook.com/profile.php?id=61574788304817",
      "https://pinterest.com/selectyourclinic",
      "https://youtube.com/@selectyourclinic",
    ],
  };

  return (
    <html
      lang="en"
      data-csp-nonce={nonce ? "active" : "none"}
      className={`${figtree.variable} ${fraunces.variable}`}
    >
      <body className="min-h-dvh bg-[#F3ECE1] text-[#1D3B2F] antialiased">
        <script
          type="application/ld+json"
          nonce={nonce}
          dangerouslySetInnerHTML={{
            __html: JSON.stringify(organizationJsonLd),
          }}
        />
        <AuthProvider>
          <ToastProvider>
            <AdminTestModeBar />
            {children}
            <EmailOptInModal />
            <CookieConsentBanner />
            <PwaInstallPrompt />
          </ToastProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
