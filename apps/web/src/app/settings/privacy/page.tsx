"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, LogOut, Shield, Trash2 } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { RequirePatientAuth } from "@/components/RequirePatientAuth";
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
  medicalNotes: string | null;
  dentalHistory: string | null;
  allergies: string | null;
  preferredLocale: string;
  countryCode: string;
}

function PrivacyWorkspace() {
  const router = useRouter();
  const { logout, clearLocalSession } = useAuth();
  const { pushToast } = useToast();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [forgetModalOpen, setForgetModalOpen] = useState(false);
  const [forgetting, setForgetting] = useState(false);

  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [phone, setPhone] = useState("");
  const [medicalNotes, setMedicalNotes] = useState("");
  const [dentalHistory, setDentalHistory] = useState("");
  const [allergies, setAllergies] = useState("");
  const [preferredLocale, setPreferredLocale] = useState("en");
  const [countryCode, setCountryCode] = useState("DE");

  const load = useCallback(async () => {
    try {
      const p = await apiRequest<PatientProfileData>(
        "/api/v1/patients/me/profile",
      );
      setFirstName(p.firstName);
      setLastName(p.lastName);
      setPhone(p.phone ?? "");
      setMedicalNotes(p.medicalNotes ?? "");
      setDentalHistory(p.dentalHistory ?? "");
      setAllergies(p.allergies ?? "");
      setPreferredLocale(p.preferredLocale);
      setCountryCode(p.countryCode);
    } catch {
      pushToast("Could not load encrypted profile.", "error");
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    void load();
  }, [load]);

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await apiRequest("/api/v1/patients/me/profile", {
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
      });
      pushToast("Encrypted profile updated.", "success");
    } catch (err) {
      pushToast(
        err instanceof ApiError ? err.detail : "Save failed.",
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
        "Your personal data key has been destroyed (GDPR Art. 17).",
        "info",
      );
      router.push("/");
    } catch (err) {
      pushToast(
        err instanceof ApiError ? err.detail : "Erasure request failed.",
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
          <Badge tone="encrypted">AES-256-GCM envelope encrypted</Badge>
          <h1 className="text-[28px] md:text-[34px] font-semibold text-[#1D3B2F]">
            Privacy &amp;{" "}
            <span className="font-editorial-italic text-[#C4693F]">your</span>{" "}
            profile<span className="text-[#C4693F]">.</span>
          </h1>
        </div>
        <Button variant="secondary" size="md" onClick={() => void handleLogout()}>
          <LogOut className="h-4 w-4 inline mr-1.5" />
          Sign out
        </Button>
      </div>

      {loading ? (
        <Skeleton className="h-72 w-full" />
      ) : (
        <Card surface="warm-white" className="p-6 md:p-8">
          <form onSubmit={saveProfile} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1">
                <label className="text-[14px] font-semibold">First name</label>
                <input
                  type="text"
                  required
                  value={firstName}
                  onChange={(e) => setFirstName(e.target.value)}
                  className="w-full min-h-[46px] rounded-xl border border-[#1D3B2F]/25 bg-[#FFFDF8] px-3.5 text-[16px]"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[14px] font-semibold">Last name</label>
                <input
                  type="text"
                  required
                  value={lastName}
                  onChange={(e) => setLastName(e.target.value)}
                  className="w-full min-h-[46px] rounded-xl border border-[#1D3B2F]/25 bg-[#FFFDF8] px-3.5 text-[16px]"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-[14px] font-semibold">Phone (optional)</label>
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+491701234567"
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
      )}

      {/* GDPR Art. 17 Right to Erasure */}
      <Card surface="warm-white" className="p-6 border-[#8C2D19]/35 space-y-3">
        <div className="flex items-start gap-3">
          <Shield className="h-5 w-5 text-[#8C2D19] shrink-0 mt-1" />
          <div className="space-y-1">
            <h2 className="text-[18px] font-semibold text-[#1D3B2F]">
              GDPR Right to Erasure (Crypto-Shredding)
            </h2>
            <p className="text-[14px] text-[#3F594E]">
              Permanently destroys your personal encryption key (DEK), revokes
              all clinic consents and sessions, and renders all encrypted
              medical data and conversations unreadable forever.
            </p>
          </div>
        </div>
        <Button
          variant="danger"
          size="md"
          onClick={() => setForgetModalOpen(true)}
        >
          <Trash2 className="h-4 w-4 inline mr-1.5" />
          Delete my account &amp; shred data key
        </Button>
      </Card>

      <Modal
        open={forgetModalOpen}
        onClose={() => setForgetModalOpen(false)}
        title="Confirm permanent data erasure"
      >
        <div className="space-y-4">
          <div className="flex items-start gap-3 rounded-2xl bg-[#8C2D19]/8 p-4 text-[15px] text-[#8C2D19]">
            <AlertTriangle className="h-5 w-5 shrink-0 mt-0.5" />
            <span>
              This action is irreversible. Your encryption key will be shredded
              and your account deactivated immediately.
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
              Confirm permanent erasure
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
