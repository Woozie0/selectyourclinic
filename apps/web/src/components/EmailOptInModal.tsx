"use client";

import React, { useState } from "react";
import { AlertCircle, Mail } from "lucide-react";
import { Button, Modal, useToast } from "@/design-system";
import { ApiError, apiRequest } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";

const SIMPLE_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function EmailOptInModal() {
  const { user, updateUserSummary } = useAuth();
  const { pushToast } = useToast();

  const [showEmailField, setShowEmailField] = useState(false);
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const open = Boolean(user?.role === "PATIENT" && user.shouldPromptForEmail);

  async function handleDismiss() {
    if (saving) return;
    setSaving(true);
    try {
      await apiRequest<{
        email: string | null;
        emailNotificationsOptIn: boolean;
        shouldPromptForEmail: boolean;
      }>("/api/v1/patients/me/email", {
        method: "PATCH",
        body: { dismissed: true },
      });
      updateUserSummary({ shouldPromptForEmail: false });
      setShowEmailField(false);
      setError(null);
    } catch {
      updateUserSummary({ shouldPromptForEmail: false });
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveEmail(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const trimmed = email.trim().toLowerCase();
    if (!SIMPLE_EMAIL_RE.test(trimmed)) {
      setError("Please enter a valid email address (e.g. you@example.com).");
      return;
    }

    setSaving(true);
    try {
      const updated = await apiRequest<{
        email: string | null;
        emailNotificationsOptIn: boolean;
        shouldPromptForEmail: boolean;
      }>("/api/v1/patients/me/email", {
        method: "PATCH",
        body: {
          email: trimmed,
          emailNotificationsOptIn: true,
        },
      });
      updateUserSummary({
        email: updated.email,
        emailNotificationsOptIn: updated.emailNotificationsOptIn,
        shouldPromptForEmail: updated.shouldPromptForEmail,
      });
      setEmail("");
      setShowEmailField(false);
      pushToast("Email notifications enabled.", "success");
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.detail);
      } else {
        setError("Unable to save your email right now.");
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={() => void handleDismiss()}
      title="Would you like to receive email notifications?"
    >
      <div className="space-y-5">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#DDE6DB] text-[#1D3B2F] shrink-0">
            <Mail className="h-5 w-5" aria-hidden="true" />
          </div>
          <p className="text-[15px] leading-relaxed text-[#3F594E]">
            Receive a quiet summary when you match or receive new proposals from
            verified clinics — zero spam, adjustable anytime in your account.
          </p>
        </div>

        {!showEmailField ? (
          <div className="flex flex-col sm:flex-row gap-3 pt-1">
            <Button
              type="button"
              fullWidth
              size="lg"
              onClick={() => setShowEmailField(true)}
            >
              Yes, add my email
            </Button>
            <Button
              type="button"
              variant="secondary"
              fullWidth
              size="lg"
              loading={saving}
              onClick={() => void handleDismiss()}
            >
              Not now
            </Button>
          </div>
        ) : (
          <form onSubmit={handleSaveEmail} noValidate className="space-y-4">
            {error && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-xl border border-[#8C2D19]/40 bg-[#8C2D19]/8 p-3 text-[14px] text-[#8C2D19]"
              >
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{error}</span>
              </div>
            )}

            <div className="space-y-1.5">
              <label
                htmlFor="syc-optin-email"
                className="block text-[14px] font-semibold text-[#1D3B2F]"
              >
                Your email address
              </label>
              <input
                id="syc-optin-email"
                type="email"
                inputMode="email"
                autoComplete="email"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  setError(null);
                }}
                placeholder="you@example.com"
                className="w-full min-h-[48px] rounded-xl border border-[#1D3B2F]/25 bg-[#FFFDF8] px-3.5 text-[16px] text-[#1D3B2F] placeholder:text-[#3F594E]/55 focus:outline-none focus:border-[#1D3B2F]"
              />
            </div>

            <div className="flex flex-col sm:flex-row gap-3">
              <Button type="submit" fullWidth size="lg" loading={saving}>
                Save email
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="lg"
                disabled={saving}
                onClick={() => void handleDismiss()}
              >
                Not now
              </Button>
            </div>
          </form>
        )}
      </div>
    </Modal>
  );
}
