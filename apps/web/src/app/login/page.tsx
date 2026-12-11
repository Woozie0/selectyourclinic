"use client";

import React, { Suspense, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertCircle } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { Button, Card, useToast } from "@/design-system";
import { ApiError } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";
import { getDefaultHomeForUser } from "@/lib/role-routing";

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const nextPath = searchParams.get("next");
  const { login } = useAuth();
  const { pushToast } = useToast();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const signedInUser = await login(email.trim(), password);
      const destination = getDefaultHomeForUser(signedInUser, nextPath);
      if (signedInUser.mfaRequired && !signedInUser.mfaVerified) {
        pushToast("Two-factor verification required to continue.", "info");
      } else {
        pushToast("Welcome back.", "success");
      }
      router.push(destination);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.detail);
      } else {
        setError("Unable to sign in right now. Please try again.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="mx-auto max-w-md px-4 py-10 md:py-16">
      <Card surface="warm-white" className="p-6 md:p-8 space-y-6">
        <div className="space-y-1.5">
          <h1 className="text-[28px] md:text-[32px] font-semibold leading-tight text-[#1D3B2F]">
            Welcome back<span className="text-[#C4693F]">.</span>
          </h1>
          <p className="text-[16px] text-[#3F594E]">
            Access{" "}
            <span className="font-editorial-italic text-[#A4522C] text-[1.08em]">
              your
            </span>{" "}
            clinic matches, encrypted messages, and medical vault.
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
          <div className="space-y-1.5">
            <label
              htmlFor="login-email"
              className="block text-[15px] font-semibold text-[#1D3B2F]"
            >
              Email address
            </label>
            <input
              id="login-email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className="w-full min-h-[48px] rounded-xl border border-[#1D3B2F]/25 bg-[#FFFDF8] px-4 text-[16px] text-[#1D3B2F] placeholder:text-[#3F594E]/60"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="login-password"
              className="block text-[15px] font-semibold text-[#1D3B2F]"
            >
              Password
            </label>
            <input
              id="login-password"
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full min-h-[48px] rounded-xl border border-[#1D3B2F]/25 bg-[#FFFDF8] px-4 text-[16px] text-[#1D3B2F]"
            />
          </div>

          <Button type="submit" fullWidth size="lg" loading={submitting}>
            Sign in
          </Button>
        </form>

        <p className="text-center text-[15px] text-[#3F594E]">
          New to Select Your Clinic?{" "}
          <Link
            href="/register"
            className="font-semibold text-[#A4522C] underline underline-offset-4"
          >
            Create a free account
          </Link>
        </p>
      </Card>
    </div>
  );
}

export default function LoginPage() {
  return (
    <AppShell>
      <Suspense fallback={<div className="p-8 text-center">Loading…</div>}>
        <LoginForm />
      </Suspense>
    </AppShell>
  );
}
