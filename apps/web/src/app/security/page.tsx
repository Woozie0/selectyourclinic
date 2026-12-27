import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Security & Data Protection",
  description:
    "How SelectYourClinic protects patient health data with AES-256-GCM encryption, PostgreSQL Row-Level Security, EdDSA sessions, EXIF/GPS stripping, and mandatory 2FA.",
  alternates: { canonical: "https://selectyourclinic.com/security" },
};

const SAFEGUARDS = [
  {
    title: "Per-Patient AES-256-GCM Envelope Encryption",
    body: "Every patient profile receives a dedicated Data Encryption Key (DEK). Sensitive identity fields, encrypted chats, and Concierge history are encrypted at rest and can be permanently shredded on account deletion.",
  },
  {
    title: "Automatic EXIF & GPS Stripping on Every Photo",
    body: "Dental photos and panoramic X-rays are pixel-re-encoded server-side before entering our private medical vault, removing 100% of camera EXIF/GPS metadata and blocking polyglot or scripted PDF payloads.",
  },
  {
    title: "Strict Multi-Tenant Database Isolation (PostgreSQL RLS)",
    body: "Every API query executes under an unprivileged database role with FORCE ROW LEVEL SECURITY enabled. One clinic can never access another clinic's patients, offers, or internal data.",
  },
  {
    title: "EdDSA (Ed25519) Sessions & HttpOnly Refresh Cookies",
    body: "Access tokens stay strictly in memory (never in localStorage). Rotating 256-bit refresh tokens live in __Host- HttpOnly SameSite=Strict cookies with automatic token-theft family revocation.",
  },
  {
    title: "Mandatory Two-Factor Authentication (TOTP) for Clinics & Admins",
    body: "All clinic staff, patient guides, and platform administrators are strictly blocked from accessing workspace routes until RFC 6238 2FA verification is active.",
  },
  {
    title: "Hardened HTTP & Content Security Policy (CSP Nonces)",
    body: "Strict per-request cryptographic CSP nonces, HSTS preload, X-Frame-Options DENY, COOP/CORP isolation, and Valkey-backed rate limiting protect every request end-to-end.",
  },
];

export default function SecurityPage() {
  return (
    <div className="min-h-dvh bg-[#F3ECE1] text-[#1D3B2F]">
      <div className="mx-auto max-w-3xl px-5 py-10 md:py-16 space-y-8">
        <div className="flex items-center justify-between border-b border-[#1D3B2F]/12 pb-6">
          <Link href="/">
            <img
              src="/brand/logo-light.svg"
              alt="select your clinic"
              className="h-6 w-auto"
            />
          </Link>
          <Link
            href="/"
            className="text-[14px] font-semibold text-[#A4522C] hover:underline"
          >
            Back to home
          </Link>
        </div>

        <header className="space-y-2">
          <p className="text-[12px] font-semibold uppercase tracking-widest text-[#A4522C]">
            Security Architecture
          </p>
          <h1 className="text-[32px] md:text-[42px] font-semibold leading-tight">
            Built for{" "}
            <span className="font-editorial-italic text-[#C4693F]">
              medical-grade
            </span>{" "}
            trust<span className="text-[#C4693F]">.</span>
          </h1>
          <p className="text-[15.5px] text-[#3F594E]">
            Every layer of SelectYourClinic is engineered from the ground up to
            protect patient health data and prevent unauthorized access.
          </p>
        </header>

        <div className="grid grid-cols-1 gap-4">
          {SAFEGUARDS.map((item) => (
            <div
              key={item.title}
              className="rounded-2xl border border-[#1D3B2F]/12 bg-[#FFFDF8] p-6 space-y-1.5"
            >
              <h2 className="text-[17px] font-semibold text-[#1D3B2F]">
                {item.title}
              </h2>
              <p className="text-[14.5px] leading-relaxed text-[#3F594E]">
                {item.body}
              </p>
            </div>
          ))}
        </div>

        <div className="rounded-2xl border border-[#1D3B2F]/14 bg-[#1D3B2F] text-[#F3ECE1] p-6 space-y-2">
          <h2 className="text-[17px] font-semibold">
            Responsible Vulnerability Disclosure
          </h2>
          <p className="text-[14px] text-[#F3ECE1]/82 leading-relaxed">
            If you believe you have discovered a security issue on{" "}
            <strong>selectyourclinic.com</strong>, please report it responsibly
            to{" "}
            <a
              href="mailto:info@selectyourclinic.com"
              className="text-[#E89A73] underline underline-offset-4 font-semibold"
            >
              info@selectyourclinic.com
            </a>{" "}
            (also published at{" "}
            <code className="text-[#E89A73]">/.well-known/security.txt</code>).
          </p>
        </div>

        <footer className="flex flex-wrap items-center justify-between gap-4 text-[13px] text-[#3F594E] pt-2">
          <span>© {new Date().getFullYear()} SelectYourClinic</span>
          <div className="flex items-center gap-5">
            <Link href="/privacy" className="hover:text-[#1D3B2F] underline">
              Privacy Policy
            </Link>
            <Link href="/cookies" className="hover:text-[#1D3B2F] underline">
              Cookie Policy
            </Link>
          </div>
        </footer>
      </div>
    </div>
  );
}
