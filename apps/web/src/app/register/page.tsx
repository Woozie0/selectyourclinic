"use client";

import React, { Suspense, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertCircle, ShieldCheck } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { Button, Card, useToast } from "@/design-system";
import { ApiError } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";

function RegisterForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const nextPath = searchParams.get("next") ?? "/onboarding";
  const { registerPatient } = useAuth();
  const { pushToast } = useToast();

  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [preferredLocale, setPreferredLocale] = useState<
    "en" | "fr" | "de" | "tr"
  >("en");
  const [countryCode, setCountryCode] = useState("DE");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await registerPatient({
        email: email.trim(),
        password,
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        preferredLocale,
        countryCode,
      });
      pushToast("Your encrypted patient space is ready.", "success");
      router.push(nextPath);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.detail);
      } else {
        setError("Unable to create account right now. Please try again.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="mx-auto max-w-lg px-4 py-10 md:py-14">
      <Card surface="warm-white" className="p-6 md:p-8 space-y-6">
        <div className="space-y-1.5">
          <h1 className="text-[28px] md:text-[32px] font-semibold leading-tight text-[#1D3B2F]">
            Free patient account<span className="text-[#C4693F]">.</span>
          </h1>
          <p className="text-[16px] text-[#3F594E]">
            Always 100% free for{" "}
            <span className="font-editorial-italic text-[#A4522C] text-[1.08em]">
              you
            </span>
            . Your personal details are encrypted with a dedicated key.
          </p>
        </div>

        {error && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-2xl border border-[#8C2D19]/40 bg-[#8C2D19]/8 p-3.5 text-[15px] text-[#8C2D19]"
          >
            <AlertCircle className="h-5 w-5 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={onSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label
                htmlFor="reg-first"
                className="block text-[15px] font-semibold text-[#1D3B2F]"
              >
                First name
              </label>
              <input
                id="reg-first"
                type="text"
                required
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                className="w-full min-h-[48px] rounded-xl border border-[#1D3B2F]/25 bg-[#FFFDF8] px-4 text-[16px] text-[#1D3B2F]"
              />
            </div>
            <div className="space-y-1.5">
              <label
                htmlFor="reg-last"
                className="block text-[15px] font-semibold text-[#1D3B2F]"
              >
                Last name
              </label>
              <input
                id="reg-last"
                type="text"
                required
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                className="w-full min-h-[48px] rounded-xl border border-[#1D3B2F]/25 bg-[#FFFDF8] px-4 text-[16px] text-[#1D3B2F]"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="reg-email"
              className="block text-[15px] font-semibold text-[#1D3B2F]"
            >
              Email address
            </label>
            <input
              id="reg-email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className="w-full min-h-[48px] rounded-xl border border-[#1D3B2F]/25 bg-[#FFFDF8] px-4 text-[16px] text-[#1D3B2F]"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="reg-password"
              className="block text-[15px] font-semibold text-[#1D3B2F]"
            >
              Password (12 characters minimum)
            </label>
            <input
              id="reg-password"
              type="password"
              required
              minLength={12}
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full min-h-[48px] rounded-xl border border-[#1D3B2F]/25 bg-[#FFFDF8] px-4 text-[16px] text-[#1D3B2F]"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label
                htmlFor="reg-locale"
                className="block text-[15px] font-semibold text-[#1D3B2F]"
              >
                Preferred language
              </label>
              <select
                id="reg-locale"
                value={preferredLocale}
                onChange={(e) =>
                  setPreferredLocale(
                    e.target.value as "en" | "fr" | "de" | "tr",
                  )
                }
                className="w-full min-h-[48px] rounded-xl border border-[#1D3B2F]/25 bg-[#FFFDF8] px-3 text-[16px] text-[#1D3B2F]"
              >
                <option value="en">English</option>
                <option value="fr">Français</option>
                <option value="de">Deutsch</option>
                <option value="tr">Türkçe</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="reg-country"
                className="block text-[15px] font-semibold text-[#1D3B2F]"
              >
                Country of residence
              </label>
              <select
                id="reg-country"
                value={countryCode}
                onChange={(e) => setCountryCode(e.target.value)}
                className="w-full min-h-[48px] rounded-xl border border-[#1D3B2F]/25 bg-[#FFFDF8] px-3 text-[16px] text-[#1D3B2F]"
              >
                <option value="DE">Germany (DE)</option>
                <option value="FR">France (FR)</option>
                <option value="GB">United Kingdom (GB)</option>
                <option value="NL">Netherlands (NL)</option>
                <option value="BE">Belgium (BE)</option>
                <option value="CH">Switzerland (CH)</option>
                <option value="US">United States (US)</option>
              </select>
            </div>
          </div>

          <div className="flex items-start gap-2.5 rounded-2xl bg-[#DDE6DB]/65 p-3.5 text-[14px] text-[#1D3B2F]">
            <ShieldCheck className="h-5 w-5 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              Your identity is never shared with any clinic until you explicitly
              choose to match or share medical documents.
            </span>
          </div>

          <Button type="submit" fullWidth size="lg" loading={submitting}>
            Create my free account
          </Button>
        </form>

        <p className="text-center text-[15px] text-[#3F594E]">
          Already registered?{" "}
          <Link
            href="/login"
            className="font-semibold text-[#A4522C] underline underline-offset-4"
          >
            Sign in
          </Link>
        </p>
      </Card>
    </div>
  );
}

export default function RegisterPage() {
  return (
    <AppShell>
      <Suspense fallback={<div className="p-8 text-center">Loading…</div>}>
        <RegisterForm />
      </Suspense>
    </AppShell>
  );
}
