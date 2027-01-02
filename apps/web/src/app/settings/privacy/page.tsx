"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  AlertTriangle,
  LogOut,
  Mail,
  Shield,
  Trash2,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { RequirePatientAuth } from "@/components/RequirePatientAuth";
import { ShareReferralCard } from "@/components/ShareReferralCard";
import {
  Badge,
  Button,
  Card,
  Modal,
  Skeleton,
  useToast,
} from "@/design-system";
import { ApiError, apiRequest } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";

interface PatientProfileData {
  id: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  email: string | null;
  emailNotificationsOptIn: boolean;
  shouldPromptForEmail: boolean;
  medicalNotes: string | null;
  dentalHistory: string | null;
  allergies: string | null;
  preferredLocale: string;
  countryCode: string;
}

const SIMPLE_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function PrivacyWorkspace() {
  const router = useRouter();
  const { logout, clearLocalSession, updateUserSummary } = useAuth();
  const { pushToast } = useToast();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savingEmail, setSavingEmail] = useState(false);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [forgetModalOpen, setForgetModalOpen] = useState(false);
  const [forgetting, setForgetting] = useState(false);

  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [emailNotificationsOptIn, setEmailNotificationsOptIn] = useState(false);
  const [medicalNotes, setMedicalNotes] = useState("");
  const [dentalHistory, setDentalHistory] = useState("");
  const [allergies, setAllergies] = useState("");
  const [preferredLocale, setPreferredLocale] = useState("en");
  const [countryCode, setCountryCode] = useState("GB");

  const load = useCallback(async () => {
    try {
      const p = await apiRequest<PatientProfileData>(
        "/api/v1/patients/me/profile",
      );
      setFirstName(p.firstName);
      setLastName(p.lastName);
      setPhone(p.phone ?? "");
      setEmail(p.email ?? "");
      setEmailNotificationsOptIn(p.emailNotificationsOptIn);
      setMedicalNotes(p.medicalNotes ?? "");
      setDentalHistory(p.dentalHistory ?? "");
      setAllergies(p.allergies ?? "");
      setPreferredLocale(p.preferredLocale);
      setCountryCode(p.countryCode);
    } catch {
      pushToast("Unable to load your encrypted profile.", "error");
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    void load();
  }, [load]);

  async function saveEmailPreferences(e: React.FormEvent) {
    e.preventDefault();
    setEmailError(null);
    const trimmed = email.trim().toLowerCase();
    if (trimmed && !SIMPLE_EMAIL_RE.test(trimmed)) {
      setEmailError("Please enter a valid email address.");
      return;
    }

    setSavingEmail(true);
    try {
      const res = await apiRequest<{
        email: string | null;
        emailNotificationsOptIn: boolean;
        shouldPromptForEmail: boolean;
      }>("/api/v1/patients/me/email", {
        method: "PATCH",
        body: {
          email: trimmed ? trimmed : null,
          emailNotificationsOptIn: trimmed ? emailNotificationsOptIn : false,
        },
      });
      setEmail(res.email ?? "");
      setEmailNotificationsOptIn(res.emailNotificationsOptIn);
      updateUserSummary({
        email: res.email,
        emailNotificationsOptIn: res.emailNotificationsOptIn,
        shouldPromptForEmail: res.shouldPromptForEmail,
      });
      pushToast("Email preferences saved.", "success");
    } catch (err) {
      setEmailError(
        err instanceof ApiError
          ? err.detail
          : "Unable to update your email right now.",
      );
    } finally {
      setSavingEmail(false);
    }
  }

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const updated = await apiRequest<PatientProfileData>(
        "/api/v1/patients/me/profile",
        {
          method: "PUT",
          body: {
            firstName,
            lastName,
            phone: phone.trim() ? phone.trim() : null,
            medicalNotes: medicalNotes.trim() ? medicalNotes.trim() : null,
            dentalHistory: dentalHistory.trim() ? dentalHistory.trim() : null,
            allergies: allergies.trim() ? allergies.trim() : null,
            preferredLocale,
            countryCode,
          },
        },
      );
      updateUserSummary({
        firstName: updated.firstName,
        lastName: updated.lastName,
        phone: updated.phone,
      });
      pushToast("Encrypted profile updated.", "success");
    } catch (err) {
      pushToast(
        err instanceof ApiError ? err.detail : "Unable to save changes.",
        "error",
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleForget() {
    setForgetting(true);
    try {
      await apiRequest("/api/v1/patients/me/forget", {
        method: "DELETE",
      });
      clearLocalSession();
      setForgetModalOpen(false);
      pushToast(
        "Your personal encryption key has been destroyed (GDPR Art. 17).",
        "info",
      );
      router.push("/");
    } catch (err) {
      pushToast(
        err instanceof ApiError ? err.detail : "Unable to erase account.",
        "error",
      );
    } finally {
      setForgetting(false);
    }
  }

  async function handleLogout() {
    await logout();
    pushToast("Signed out securely.", "info");
    router.push("/");
  }

  return (
    <div className="mx-auto max-w-2xl px-4 py-8 md:py-12 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-[26px] md:text-[32px] font-semibold text-[#1D3B2F]">
            Account &amp; privacy
          </h1>
          <p className="text-[14.5px] text-[#3F594E]">
            Your details and medical notes are stored encrypted with your
            personal key.
          </p>
        </div>
        <Button
          variant="secondary"
          size="md"
          onClick={() => void handleLogout()}
        >
          <LogOut className="h-4 w-4 inline mr-1.5" />
          Sign out
        </Button>
      </div>

      {loading ? (
        <Skeleton className="h-72 w-full" />
      ) : (
        <>
          {/* Dedicated Contact & Email Card */}
          <Card surface="warm-white" className="p-6 md:p-8 space-y-5">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#DDE6DB] text-[#1D3B2F] shrink-0">
                <Mail className="h-5 w-5" aria-hidden="true" />
              </div>
              <div className="space-y-1">
                <h2 className="text-[20px] font-semibold text-[#1D3B2F]">
                  Contact &amp; Email Preferences
                </h2>
                <p className="text-[14px] text-[#3F594E]">
                  Add or update your email address anytime and choose whether
                  you want to receive quiet follow-up notifications.
                </p>
              </div>
            </div>

            <form
              onSubmit={saveEmailPreferences}
              noValidate
              className="space-y-4"
            >
              {emailError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-[#8C2D19]/40 bg-[#8C2D19]/8 p-3 text-[14px] text-[#8C2D19]"
                >
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{emailError}</span>
                </div>
              )}

              <div className="space-y-1.5">
                <label
                  htmlFor="settings-email"
                  className="block text-[14px] font-semibold text-[#1D3B2F]"
                >
                  Email address (optional)
                </label>
                <input
                  id="settings-email"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    setEmailError(null);
                  }}
                  placeholder="you@example.com"
                  className="w-full min-h-[46px] rounded-xl border border-[#1D3B2F]/25 bg-[#FFFDF8] px-3.5 text-[16px] text-[#1D3B2F]"
                />
              </div>

              <div className="flex items-center justify-between gap-4 rounded-2xl bg-[#F3ECE1]/80 px-4 py-3.5">
                <div className="text-[14px] text-[#1D3B2F]">
                  <strong className="block">Receive email notifications</strong>
                  <span className="text-[13px] text-[#3F594E]">
                    New proposals from matched clinics and case updates.
                  </span>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={emailNotificationsOptIn}
                  aria-label="Receive email notifications"
                  disabled={!email.trim()}
                  onClick={() => setEmailNotificationsOptIn((v) => !v)}
                  className={[
                    "relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors duration-200 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed",
                    emailNotificationsOptIn
                      ? "bg-[#1D3B2F]"
                      : "bg-[#1D3B2F]/22",
                  ].join(" ")}
                >
                  <span
                    className={[
                      "inline-block h-4 w-4 transform rounded-full bg-[#FFFDF8] shadow-xs transition-transform duration-200",
                      emailNotificationsOptIn
                        ? "translate-x-6"
                        : "translate-x-1",
                    ].join(" ")}
                  />
                </button>
              </div>

              <Button
                type="submit"
                variant="secondary"
                size="md"
                loading={savingEmail}
              >
                Save email preferences
              </Button>
            </form>
          </Card>

          {/* Encrypted Identity & Medical Notes Card */}
          <Card surface="warm-white" className="p-6 md:p-8 space-y-4">
            <h2 className="text-[20px] font-semibold text-[#1D3B2F]">
              Identity &amp; Medical Notes
            </h2>
            <form onSubmit={saveProfile} noValidate className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="text-[14px] font-semibold">First name</label>
                  <input
                    type="text"
                    value={firstName}
                    onChange={(e) => setFirstName(e.target.value)}
                    className="w-full min-h-[46px] rounded-xl border border-[#1D3B2F]/25 bg-[#FFFDF8] px-3.5 text-[16px]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[14px] font-semibold">Last name</label>
                  <input
                    type="text"
                    value={lastName}
                    onChange={(e) => setLastName(e.target.value)}
                    className="w-full min-h-[46px] rounded-xl border border-[#1D3B2F]/25 bg-[#FFFDF8] px-3.5 text-[16px]"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-[14px] font-semibold">
                  Phone number (international E.164 format)
                </label>
                <input
                  type="tel"
                  inputMode="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+447700900123"
                  className="w-full min-h-[46px] rounded-xl border border-[#1D3B2F]/25 bg-[#FFFDF8] px-3.5 text-[16px]"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[14px] font-semibold">
                  Medical notes (encrypted at rest)
                </label>
                <textarea
                  rows={3}
                  value={medicalNotes}
                  onChange={(e) => setMedicalNotes(e.target.value)}
                  className="w-full rounded-xl border border-[#1D3B2F]/25 bg-[#FFFDF8] p-3.5 text-[16px]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="text-[14px] font-semibold">
                    Dental history
                  </label>
                  <input
                    type="text"
                    value={dentalHistory}
                    onChange={(e) => setDentalHistory(e.target.value)}
                    className="w-full min-h-[46px] rounded-xl border border-[#1D3B2F]/25 bg-[#FFFDF8] px-3.5 text-[16px]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[14px] font-semibold">Allergies</label>
                  <input
                    type="text"
                    value={allergies}
                    onChange={(e) => setAllergies(e.target.value)}
                    className="w-full min-h-[46px] rounded-xl border border-[#1D3B2F]/25 bg-[#FFFDF8] px-3.5 text-[16px]"
                  />
                </div>
              </div>

              <Button type="submit" size="lg" fullWidth loading={saving}>
                Save encrypted profile
              </Button>
            </form>
          </Card>

          <ShareReferralCard />
        </>
      )}

      {/* GDPR Art. 17 Right to Erasure */}
      <Card surface="warm-white" className="p-6 border-[#8C2D19]/35 space-y-3">
        <div className="flex items-start gap-3">
          <Shield className="h-5 w-5 text-[#8C2D19] shrink-0 mt-1" />
          <div className="space-y-1">
            <h2 className="text-[18px] font-semibold text-[#1D3B2F]">
              Permanently delete account &amp; records
            </h2>
            <p className="text-[14px] text-[#3F594E]">
              Permanently destroys your personal encryption key, revokes all
              clinic consents and active sessions, and makes your medical data
              and conversations permanently unreadable.
            </p>
          </div>
        </div>
        <Button
          variant="danger"
          size="md"
          onClick={() => setForgetModalOpen(true)}
        >
          <Trash2 className="h-4 w-4 inline mr-1.5" />
          Delete account &amp; destroy key
        </Button>
      </Card>

      <Modal
        open={forgetModalOpen}
        onClose={() => setForgetModalOpen(false)}
        title="Confirm permanent erasure"
      >
        <div className="space-y-4">
          <div className="flex items-start gap-3 rounded-2xl bg-[#8C2D19]/8 p-4 text-[15px] text-[#8C2D19]">
            <AlertTriangle className="h-5 w-5 shrink-0 mt-0.5" />
            <span>
              This action is irreversible. Your encryption key will be
              destroyed and your account deactivated immediately.
            </span>
          </div>
          <div className="flex flex-col sm:flex-row gap-3">
            <Button
              variant="secondary"
              fullWidth
              onClick={() => setForgetModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              variant="danger"
              fullWidth
              loading={forgetting}
              onClick={() => void handleForget()}
            >
              Confirm erasure
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

export default function PrivacySettingsPage() {
  return (
    <AppShell>
      <RequirePatientAuth>
        <PrivacyWorkspace />
      </RequirePatientAuth>
    </AppShell>
  );
}
