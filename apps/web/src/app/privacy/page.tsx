import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Privacy Policy",
  description:
    "How SelectYourClinic collects, encrypts, protects, and lets you control your dental answers, photos, X-rays, and personal information under GDPR and KVKK.",
  alternates: { canonical: "https://selectyourclinic.com/privacy" },
};

export default function PrivacyPolicyPage() {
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
            Legal &amp; Medical Privacy · Policy Version 2026-01
          </p>
          <h1 className="text-[32px] md:text-[42px] font-semibold leading-tight">
            Privacy{" "}
            <span className="font-editorial-italic text-[#C4693F]">policy</span>
            <span className="text-[#C4693F]">.</span>
          </h1>
          <p className="text-[15px] text-[#3F594E]">
            Last updated: December 2026 · Contact:{" "}
            <a
              href="mailto:info@selectyourclinic.com"
              className="font-semibold text-[#1D3B2F] underline underline-offset-4"
            >
              info@selectyourclinic.com
            </a>
          </p>
        </header>

        <div className="rounded-3xl border border-[#1D3B2F]/12 bg-[#FFFDF8] p-6 md:p-9 space-y-7 text-[15px] leading-relaxed text-[#3F594E]">
          <section className="space-y-2">
            <h2 className="text-[19px] font-semibold text-[#1D3B2F]">
              1. Who we are &amp; what this policy covers
            </h2>
            <p>
              SelectYourClinic operates a patient-first dental clinic matching
              platform at <strong>selectyourclinic.com</strong>. We process
              health-related information strictly under{" "}
              <strong>GDPR Article 9 (explicit consent)</strong> and applicable
              cross-border medical data transfer safeguards (including{" "}
              <strong>KVKK</strong> for audited partner clinics in Turkey).
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-[19px] font-semibold text-[#1D3B2F]">
              2. Information you choose to share
            </h2>
            <ul className="list-disc pl-5 space-y-1.5">
              <li>
                <strong>Account details:</strong> First name, last name, phone
                number (or Google verified email), and optional email address.
                You must be <strong>18 or over</strong> to create an account.
              </li>
              <li>
                <strong>Clinical preferences &amp; answers:</strong> Treatment
                goals, preferred languages, stay length, and aftercare needs.
              </li>
              <li>
                <strong>Optional medical files:</strong> Dental photos,
                panoramic X-rays, scans, or scan links you voluntarily upload.
                Every uploaded image is automatically re-encoded on our server
                to strip <strong>100% of EXIF/GPS metadata</strong> before
                storage.
              </li>
            </ul>
          </section>

          <section className="space-y-2">
            <h2 className="text-[19px] font-semibold text-[#1D3B2F]">
              3. How clinics receive your information (Never your contact details
              without consent)
            </h2>
            <p>
              When you agree during account creation, SelectYourClinic uses your
              answers and any dental photos, X-rays, scans, or scan links you
              share to match you with suitable audited clinics and allow those
              suggested clinics to evaluate your case clinically.{" "}
              <strong className="text-[#1D3B2F]">
                We never share your personal contact details (phone number or
                email) with clinics without your explicit match and consent.
              </strong>
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-[19px] font-semibold text-[#1D3B2F]">
              4. Encryption, isolation &amp; retention
            </h2>
            <p>
              Your identity fields, medical notes, and messages are encrypted
              using <strong>AES-256-GCM envelope encryption</strong> with a
              unique Data Encryption Key (DEK) per patient. Medical files are
              stored in a private, isolated object vault accessible only via
              60-second signed links. Clinics are strictly isolated by database
              Row-Level Security (RLS) and can never view another clinic&apos;s
              leads or patients.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-[19px] font-semibold text-[#1D3B2F]">
              5. Your rights (Access, Revocation &amp; Instant Erasure)
            </h2>
            <p>
              Inside <strong>Privacy &amp; Profile</strong>, you can revoke any
              clinic&apos;s access to your medical files in one click, change
              your update preferences, or permanently erase your account via{" "}
              <strong>cryptographic erasure (crypto-shredding)</strong> — which
              destroys your personal encryption key so encrypted health records
              become permanently unreadable.
            </p>
            <p>
              For any privacy inquiry or GDPR/KVKK request, email{" "}
              <a
                href="mailto:info@selectyourclinic.com"
                className="font-semibold text-[#A4522C] underline underline-offset-4"
              >
                info@selectyourclinic.com
              </a>
              .
            </p>
          </section>
        </div>

        <footer className="flex flex-wrap items-center justify-between gap-4 text-[13px] text-[#3F594E] pt-2">
          <span>© {new Date().getFullYear()} SelectYourClinic</span>
          <div className="flex items-center gap-5">
            <Link href="/security" className="hover:text-[#1D3B2F] underline">
              Security &amp; Protection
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
