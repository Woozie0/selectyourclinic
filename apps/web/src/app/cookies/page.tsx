import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Cookie Policy",
  description:
    "How SelectYourClinic uses strictly necessary security cookies and optional navigation preference cookies.",
  alternates: { canonical: "https://selectyourclinic.com/cookies" },
};

export default function CookiePolicyPage() {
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
            Navigation &amp; Cookie Transparency
          </p>
          <h1 className="text-[32px] md:text-[42px] font-semibold leading-tight">
            Cookie{" "}
            <span className="font-editorial-italic text-[#C4693F]">policy</span>
            <span className="text-[#C4693F]">.</span>
          </h1>
          <p className="text-[15px] text-[#3F594E]">
            We keep cookies minimal, first-party, and focused on security —
            never selling your browsing data to ad networks.
          </p>
        </header>

        <div className="rounded-3xl border border-[#1D3B2F]/12 bg-[#FFFDF8] p-6 md:p-9 space-y-6 text-[15px] leading-relaxed text-[#3F594E]">
          <section className="space-y-2">
            <h2 className="text-[18px] font-semibold text-[#1D3B2F]">
              1. Strictly Necessary Security Cookies (Always Active)
            </h2>
            <p>
              These cookies are required for authentication, CSRF protection,
              and storing your cookie preference. They cannot be switched off:
            </p>
            <ul className="list-disc pl-5 space-y-1.5">
              <li>
                <strong>
                  <code>__Host-syc_refresh</code>
                </strong>{" "}
                — HttpOnly, Secure, SameSite=Strict rotating session cookie used
                to keep you safely signed in without storing tokens in browser
                storage.
              </li>
              <li>
                <strong>
                  <code>syc_cookie_consent</code>
                </strong>{" "}
                — First-party cookie remembering your cookie banner choice for
                180 days.
              </li>
            </ul>
          </section>

          <section className="space-y-2">
            <h2 className="text-[18px] font-semibold text-[#1D3B2F]">
              2. Optional Navigation &amp; Experience Preferences
            </h2>
            <p>
              Only enabled if you click <strong>Accept all</strong> or enable
              preferences in the cookie banner. Used solely to remember your
              preferred language, country code selector, and smooth navigation
              state across visits.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-[18px] font-semibold text-[#1D3B2F]">
              3. Zero Third-Party Ad Trackers
            </h2>
            <p>
              SelectYourClinic does not load third-party ad-network tracking
              pixels or sell patient navigation histories. Questions? Email{" "}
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
            <Link href="/privacy" className="hover:text-[#1D3B2F] underline">
              Privacy Policy
            </Link>
            <Link href="/security" className="hover:text-[#1D3B2F] underline">
              Security &amp; Protection
            </Link>
          </div>
        </footer>
      </div>
    </div>
  );
}
