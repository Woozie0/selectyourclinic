"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Coins,
  Download,
  FileLock2,
  FolderLock,
  MessageSquareLock,
  Send,
  ShieldCheck,
} from "lucide-react";
import { ClinicPortalShell } from "@/components/ClinicPortalShell";
import { MatchEncryptedChat } from "@/components/MatchEncryptedChat";
import { Badge, Button, Card, Skeleton, useToast } from "@/design-system";
import { ApiError, apiRequest } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";

interface ClinicMatchDetail {
  matchId: string;
  patientId: string;
  state: string;
  suitabilityScore: number;
  fitReasons: Array<{ code: string; label: string }>;
  updatedAt: string;
  offerCreditCost: number;
  criteria: {
    treatmentIntent: string;
    priorities: string[];
    budgetEurMax: number | null;
    preferredTimeline: string | null;
  } | null;
  consents: {
    medicalFileAccess: boolean;
    crossBorderTransferKvkk: boolean;
    directMessaging: boolean;
  };
  patientSummary: {
    firstName: string;
    lastName: string;
    preferredLocale: string;
    countryCode: string;
  } | null;
  medicalAccessBlockedReason:
    | "CONSENT_REQUIRED"
    | "KVKK_CONSENT_REQUIRED"
    | null;
  medicalFiles: Array<{
    id: string;
    mimeType: string;
    sizeBytes: number;
    sha256: string;
    scanStatus: "PENDING" | "CLEAN" | "QUARANTINED";
    createdAt: string;
  }>;
  offers: Array<{
    id: string;
    confirmedPriceEur: number;
    stayDays: number;
    visitsCount: number;
    inclusions: string[];
    aftercareProtocol: string;
    clinicMessage: string;
    createdAt: string;
  }>;
}

export default function ClinicMatchDetailPage() {
  const params = useParams<{ matchId: string }>();
  const matchId = params.matchId;
  const { user } = useAuth();
  const { pushToast } = useToast();
  const isAdmin = user?.role === "CLINIC_ADMIN";

  const [detail, setDetail] = useState<ClinicMatchDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [mobileTab, setMobileTab] = useState<
    "overview" | "vault" | "offer" | "chat"
  >("overview");

  // Offer Composer state
  const [confirmedPriceEur, setConfirmedPriceEur] = useState("3450");
  const [stayDays, setStayDays] = useState("5");
  const [visitsCount, setVisitsCount] = useState("2");
  const [inclusionsRaw, setInclusionsRaw] = useState(
    "Airport transfers\n3D CBCT panoramic imaging\nZirconia crowns",
  );
  const [aftercareProtocol, setAftercareProtocol] = useState(
    "Video follow-ups at 2 weeks, 3 months, and 12 months with bilingual aftercare desk.",
  );
  const [clinicMessage, setClinicMessage] = useState(
    "Hello, our lead prosthodontist reviewed your goals and prepared this transparent treatment plan.",
  );
  const [sendingOffer, setSendingOffer] = useState(false);
  const [paymentRequiredError, setPaymentRequiredError] = useState<
    string | null
  >(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const loadDetail = useCallback(async () => {
    try {
      const res = await apiRequest<ClinicMatchDetail>(
        `/api/v1/clinic-portal/matches/${matchId}`,
      );
      setDetail(res);
    } catch (err) {
      if (err instanceof ApiError) {
        pushToast(err.detail, "error");
      }
    } finally {
      setLoading(false);
    }
  }, [matchId, pushToast]);

  useEffect(() => {
    if (!user || (user.mfaRequired && !user.mfaVerified)) return;
    void loadDetail();
  }, [user, loadDetail]);

  async function handleDownloadFile(fileId: string) {
    if (!detail) return;
    setDownloadingId(fileId);
    try {
      const res = await apiRequest<{ url: string; expiresInSeconds: number }>(
        `/api/v1/clinic-portal/patients/${detail.patientId}/medical-files/${fileId}/download-url`,
      );
      window.open(res.url, "_blank", "noopener,noreferrer");
      pushToast(
        `Pre-signed URL issued (${res.expiresInSeconds}s TTL, logged in audit trail).`,
        "info",
      );
    } catch (err) {
      if (err instanceof ApiError) {
        pushToast(err.detail, "error");
      } else {
        pushToast("Unable to download file right now.", "error");
      }
    } finally {
      setDownloadingId(null);
    }
  }

  async function handleSendOffer(e: React.FormEvent) {
    e.preventDefault();
    if (!detail) return;
    setPaymentRequiredError(null);
    setSendingOffer(true);
    try {
      const inclusions = inclusionsRaw
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean);

      const res = await apiRequest<{
        offerId: string;
        creditsDebited: number;
        balanceAfter: number;
      }>(`/api/v1/clinic-portal/matches/${detail.matchId}/offer`, {
        method: "POST",
        body: {
          confirmedPriceEur: Number.parseInt(confirmedPriceEur, 10),
          stayDays: Number.parseInt(stayDays, 10),
          visitsCount: Number.parseInt(visitsCount, 10),
          inclusions,
          aftercareProtocol: aftercareProtocol.trim(),
          clinicMessage: clinicMessage.trim(),
        },
      });
      pushToast(
        `Confirmed offer sent (-${res.creditsDebited} credits, balance ${res.balanceAfter}).`,
        "success",
      );
      await loadDetail();
    } catch (err) {
      if (err instanceof ApiError && err.status === 402) {
        setPaymentRequiredError(err.detail);
      } else if (err instanceof ApiError) {
        pushToast(err.detail, "error");
      } else {
        pushToast("Unable to send offer.", "error");
      }
    } finally {
      setSendingOffer(false);
    }
  }

  const viewerRole =
    user?.role === "CLINIC_ADMIN" ? "CLINIC_ADMIN" : "CLINIC_STAFF";

  return (
    <ClinicPortalShell>
      <div className="space-y-5">
        <div className="flex items-center justify-between gap-3">
          <Link
            href="/clinic-portal/matches"
            className="inline-flex items-center gap-1.5 text-[14px] font-semibold text-[#A4522C] hover:underline underline-offset-4"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Back to pipeline</span>
          </Link>
        </div>

        {loading || !detail ? (
          <div className="space-y-4">
            <Skeleton className="h-36 w-full" />
            <Skeleton className="h-36 w-full" />
          </div>
        ) : (
          <>
            {/* Header Summary */}
            <Card surface="warm-white" className="p-5 md:p-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge
                      tone={
                        detail.state === "MATCHED"
                          ? "featured"
                          : detail.state === "OFFER_SENT"
                            ? "verified"
                            : "neutral"
                      }
                    >
                      {detail.state.replace("_", " ")}
                    </Badge>
                    <span className="text-[14px] font-bold text-[#A4522C]">
                      {detail.suitabilityScore}% suitability fit
                    </span>
                  </div>
                  <h1 className="text-[24px] md:text-[30px] font-semibold text-[#1D3B2F]">
                    {detail.patientSummary
                      ? `${detail.patientSummary.firstName} ${detail.patientSummary.lastName} · ${detail.patientSummary.countryCode}`
                      : `Anonymized Lead #${detail.matchId.slice(0, 8)}`}
                  </h1>
                  <p className="text-[13px] text-[#3F594E]">
                    {detail.fitReasons.map((r) => r.label).join(" · ")}
                  </p>
                </div>

                <div className="rounded-2xl bg-[#F3ECE1]/70 px-4 py-2.5 text-[13px] text-[#1D3B2F] shrink-0">
                  <span className="block text-[11px] font-bold uppercase tracking-wide text-[#3F594E]">
                    Offer unlock cost
                  </span>
                  <span className="inline-flex items-center gap-1.5 font-bold text-[16px]">
                    <Coins className="h-4 w-4 text-[#C4693F]" aria-hidden="true" />
                    {detail.offerCreditCost}{" "}
                    {detail.offerCreditCost === 1 ? "credit" : "credits"}
                  </span>
                </div>
              </div>
            </Card>

            {/* Mobile Tab Switcher */}
            <div className="grid grid-cols-4 gap-1.5 lg:hidden">
              {(
                [
                  { id: "overview", label: "Need" },
                  { id: "vault", label: "Medical" },
                  { id: "offer", label: "Offer" },
                  { id: "chat", label: "Chat" },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setMobileTab(t.id)}
                  className={[
                    "rounded-full py-2 text-[12px] font-semibold transition-colors",
                    mobileTab === t.id
                      ? "bg-[#1D3B2F] text-[#F3ECE1]"
                      : "bg-[#FFFDF8] border border-[#1D3B2F]/18 text-[#1D3B2F]",
                  ].join(" ")}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {/* Desktop Split-View / Mobile Active Tab */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Left Column: Qualification Need + Consent + Medical Vault + Chat */}
              <div className="lg:col-span-7 space-y-5">
                {/* Need & Consent Card */}
                <div
                  className={
                    mobileTab === "overview" ? "block" : "hidden lg:block"
                  }
                >
                  <Card surface="warm-white" className="p-5 space-y-4">
                    <h2 className="text-[18px] font-semibold text-[#1D3B2F]">
                      Patient need & active privacy consents
                    </h2>

                    {detail.criteria && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-2xl bg-[#F3ECE1]/60 p-4 text-[14px]">
                        <div>
                          <span className="block text-[12px] text-[#3F594E]">
                            Treatment intent
                          </span>
                          <span className="font-semibold text-[#1D3B2F]">
                            {detail.criteria.treatmentIntent.replace(/_/g, " ")}
                          </span>
                        </div>
                        <div>
                          <span className="block text-[12px] text-[#3F594E]">
                            Indicative budget ceiling
                          </span>
                          <span className="font-semibold text-[#1D3B2F]">
                            {detail.criteria.budgetEurMax
                              ? `Up to €${detail.criteria.budgetEurMax.toLocaleString("en-US")}`
                              : "Flexible / exploring"}
                          </span>
                        </div>
                        <div>
                          <span className="block text-[12px] text-[#3F594E]">
                            Priorities
                          </span>
                          <span className="font-semibold text-[#1D3B2F]">
                            {detail.criteria.priorities.length > 0
                              ? detail.criteria.priorities.join(", ")
                              : "Transparent care"}
                          </span>
                        </div>
                        <div>
                          <span className="block text-[12px] text-[#3F594E]">
                            Timeline
                          </span>
                          <span className="font-semibold text-[#1D3B2F]">
                            {detail.criteria.preferredTimeline ?? "Flexible"}
                          </span>
                        </div>
                      </div>
                    )}

                    <div className="flex flex-wrap gap-2">
                      <Badge
                        tone={
                          detail.consents.medicalFileAccess
                            ? "verified"
                            : "neutral"
                        }
                      >
                        <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                        MEDICAL_FILE_ACCESS:{" "}
                        {detail.consents.medicalFileAccess ? "Granted" : "Not shared"}
                      </Badge>
                      <Badge
                        tone={
                          detail.consents.crossBorderTransferKvkk
                            ? "verified"
                            : "neutral"
                        }
                      >
                        KVKK Cross-Border:{" "}
                        {detail.consents.crossBorderTransferKvkk
                          ? "Granted"
                          : "Not shared"}
                      </Badge>
                    </div>
                  </Card>
                </div>

                {/* Medical Vault Consent-Gated Card */}
                <div
                  className={mobileTab === "vault" ? "block" : "hidden lg:block"}
                >
                  <Card surface="warm-white" className="p-5 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="text-[18px] font-semibold text-[#1D3B2F] inline-flex items-center gap-2">
                        <FolderLock className="h-5 w-5 text-[#C4693F]" aria-hidden="true" />
                        Medical vault access
                      </h2>
                      <span className="text-[12px] font-semibold text-[#3F594E]">
                        60s pre-signed · Audited
                      </span>
                    </div>

                    {detail.medicalAccessBlockedReason ? (
                      <div
                        data-testid="medical-consent-blocked"
                        className="rounded-2xl border border-[#1D3B2F]/14 bg-[#F3ECE1]/65 p-4 flex items-start gap-3 text-[14px] text-[#1D3B2F]"
                      >
                        <FileLock2
                          className="h-5 w-5 text-[#A4522C] shrink-0 mt-0.5"
                          aria-hidden="true"
                        />
                        <div className="space-y-1">
                          <p className="font-semibold">
                            Le patient n&apos;a pas encore partagé ses pièces médicales avec votre clinique.
                          </p>
                          <p className="text-[13px] text-[#3F594E]">
                            {detail.medicalAccessBlockedReason ===
                            "KVKK_CONSENT_REQUIRED"
                              ? "Cross-border transfer consent (KVKK) is required before medical imaging can be unlocked."
                              : "Radiographs and quotes appear here automatically if the patient grants access from their encrypted Vault."}
                          </p>
                        </div>
                      </div>
                    ) : detail.medicalFiles.length === 0 ? (
                      <p className="text-[14px] text-[#3F594E] rounded-2xl bg-[#F3ECE1]/50 p-4">
                        Consent granted, no clean files uploaded by this patient yet.
                      </p>
                    ) : (
                      <div className="space-y-2.5">
                        <p className="text-[12px] text-[#3F594E]">
                          Every download issues an isolated 60-second URL and writes an immutable{" "}
                          <code className="font-mono">MEDICAL_FILE_ACCESSED</code> audit entry.
                        </p>
                        {detail.medicalFiles.map((f) => (
                          <div
                            key={f.id}
                            className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-2xl border border-[#1D3B2F]/12 bg-[#FFFDF8] p-3.5"
                          >
                            <div className="min-w-0">
                              <p className="text-[14px] font-semibold text-[#1D3B2F] truncate">
                                {f.mimeType} · {(f.sizeBytes / 1024).toFixed(1)} KB
                              </p>
                              <p className="text-[12px] font-mono text-[#3F594E] truncate">
                                SHA-256: {f.sha256.slice(0, 16)}…
                              </p>
                            </div>
                            <Button
                              type="button"
                              size="md"
                              variant="secondary"
                              loading={downloadingId === f.id}
                              onClick={() => handleDownloadFile(f.id)}
                            >
                              <Download className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>60s secure link</span>
                            </Button>
                          </div>
                        ))}
                      </div>
                    )}
                  </Card>
                </div>

                {/* Encrypted Real-Time Chat (SSE) */}
                <div
                  className={mobileTab === "chat" ? "block" : "hidden lg:block"}
                >
                  <Card surface="warm-white" className="p-5 space-y-3">
                    <h2 className="text-[18px] font-semibold text-[#1D3B2F] inline-flex items-center gap-2">
                      <MessageSquareLock
                        className="h-5 w-5 text-[#1D3B2F]"
                        aria-hidden="true"
                      />
                      Direct encrypted patient messaging
                    </h2>
                    <MatchEncryptedChat
                      matchId={detail.matchId}
                      viewerRole={viewerRole}
                      placeholder="Reply to the patient cleanly (DEK-encrypted)…"
                    />
                  </Card>
                </div>
              </div>

              {/* Right Column: Structured Offer Composer + Sent Offers */}
              <div
                className={[
                  "lg:col-span-5 space-y-5",
                  mobileTab === "offer" ? "block" : "hidden lg:block",
                ].join(" ")}
              >
                <Card surface="warm-white" className="p-5 md:p-6 space-y-4">
                  <div className="space-y-1">
                    <h2 className="text-[20px] font-semibold text-[#1D3B2F]">
                      Structured offer composer
                    </h2>
                    <p className="text-[13px] text-[#3F594E]">
                      Sending a confirmed quote debits{" "}
                      <strong className="text-[#1D3B2F]">
                        {detail.offerCreditCost}{" "}
                        {detail.offerCreditCost === 1 ? "credit" : "credits"}
                      </strong>{" "}
                      atomically from your clinic balance.
                    </p>
                  </div>

                  {paymentRequiredError && (
                    <div
                      role="alert"
                      className="rounded-2xl border border-[#C4693F]/45 bg-[#C4693F]/10 p-4 space-y-2 text-[14px] text-[#1D3B2F]"
                    >
                      <div className="flex items-start gap-2 text-[#8C2D19] font-semibold">
                        <AlertCircle
                          className="h-5 w-5 shrink-0 mt-0.5"
                          aria-hidden="true"
                        />
                        <span>Insufficient credits: {paymentRequiredError}</span>
                      </div>
                      {isAdmin ? (
                        <Link
                          href="/clinic-portal/billing"
                          className="inline-flex items-center rounded-full bg-[#1D3B2F] px-4 py-2 text-[13px] font-bold text-[#F3ECE1]"
                        >
                          Recharge credits in Billing →
                        </Link>
                      ) : (
                        <p className="text-[13px] text-[#3F594E]">
                          Ask your Clinic Admin to recharge B2B credits in Billing.
                        </p>
                      )}
                    </div>
                  )}

                  <form onSubmit={handleSendOffer} className="space-y-3.5">
                    <div className="grid grid-cols-3 gap-2.5">
                      <div>
                        <label
                          htmlFor="offer-price"
                          className="block text-[12px] font-semibold text-[#1D3B2F] mb-1"
                        >
                          Price (€)
                        </label>
                        <input
                          id="offer-price"
                          type="number"
                          min={100}
                          max={200000}
                          required
                          value={confirmedPriceEur}
                          onChange={(e) => setConfirmedPriceEur(e.target.value)}
                          className="w-full min-h-[42px] rounded-xl border border-[#1D3B2F]/22 bg-[#FFFDF8] px-3 text-[14px] text-[#1D3B2F]"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="offer-stay"
                          className="block text-[12px] font-semibold text-[#1D3B2F] mb-1"
                        >
                          Stay days
                        </label>
                        <input
                          id="offer-stay"
                          type="number"
                          min={1}
                          max={60}
                          required
                          value={stayDays}
                          onChange={(e) => setStayDays(e.target.value)}
                          className="w-full min-h-[42px] rounded-xl border border-[#1D3B2F]/22 bg-[#FFFDF8] px-3 text-[14px] text-[#1D3B2F]"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="offer-visits"
                          className="block text-[12px] font-semibold text-[#1D3B2F] mb-1"
                        >
                          Visits
                        </label>
                        <input
                          id="offer-visits"
                          type="number"
                          min={1}
                          max={20}
                          required
                          value={visitsCount}
                          onChange={(e) => setVisitsCount(e.target.value)}
                          className="w-full min-h-[42px] rounded-xl border border-[#1D3B2F]/22 bg-[#FFFDF8] px-3 text-[14px] text-[#1D3B2F]"
                        />
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="offer-inclusions"
                        className="block text-[12px] font-semibold text-[#1D3B2F] mb-1"
                      >
                        Inclusions (one per line)
                      </label>
                      <textarea
                        id="offer-inclusions"
                        rows={3}
                        value={inclusionsRaw}
                        onChange={(e) => setInclusionsRaw(e.target.value)}
                        className="w-full rounded-xl border border-[#1D3B2F]/22 bg-[#FFFDF8] p-3 text-[13px] text-[#1D3B2F]"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="offer-aftercare"
                        className="block text-[12px] font-semibold text-[#1D3B2F] mb-1"
                      >
                        Aftercare protocol
                      </label>
                      <textarea
                        id="offer-aftercare"
                        rows={2}
                        required
                        minLength={5}
                        value={aftercareProtocol}
                        onChange={(e) => setAftercareProtocol(e.target.value)}
                        className="w-full rounded-xl border border-[#1D3B2F]/22 bg-[#FFFDF8] p-3 text-[13px] text-[#1D3B2F]"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="offer-message"
                        className="block text-[12px] font-semibold text-[#1D3B2F] mb-1"
                      >
                        Personal clinical note to patient
                      </label>
                      <textarea
                        id="offer-message"
                        rows={3}
                        required
                        minLength={5}
                        value={clinicMessage}
                        onChange={(e) => setClinicMessage(e.target.value)}
                        className="w-full rounded-xl border border-[#1D3B2F]/22 bg-[#FFFDF8] p-3 text-[13px] text-[#1D3B2F]"
                      />
                    </div>

                    <Button
                      type="submit"
                      fullWidth
                      size="lg"
                      loading={sendingOffer}
                    >
                      <Send className="h-4 w-4" aria-hidden="true" />
                      <span>
                        Send confirmed offer (-{detail.offerCreditCost}{" "}
                        {detail.offerCreditCost === 1 ? "credit" : "credits"})
                      </span>
                    </Button>
                  </form>
                </Card>

                {/* Previously Sent Offers */}
                {detail.offers.length > 0 && (
                  <Card surface="warm-white" className="p-5 space-y-3">
                    <h3 className="text-[16px] font-semibold text-[#1D3B2F] inline-flex items-center gap-2">
                      <CheckCircle2
                        className="h-4 w-4 text-[#1D3B2F]"
                        aria-hidden="true"
                      />
                      Sent offers ({detail.offers.length})
                    </h3>
                    <div className="space-y-3">
                      {detail.offers.map((o) => (
                        <div
                          key={o.id}
                          className="rounded-2xl border border-[#1D3B2F]/12 bg-[#F3ECE1]/55 p-3.5 space-y-1.5 text-[13px]"
                        >
                          <div className="flex items-center justify-between font-semibold text-[#1D3B2F]">
                            <span className="tabular-price text-[17px]">
                              €{o.confirmedPriceEur.toLocaleString("en-US")}
                            </span>
                            <span>
                              {o.stayDays} days · {o.visitsCount} visits
                            </span>
                          </div>
                          <p className="text-[#3F594E]">{o.clinicMessage}</p>
                          <p className="text-[11px] text-[#3F594E]">
                            Sent{" "}
                            {new Date(o.createdAt).toLocaleString()}
                          </p>
                        </div>
                      ))}
                    </div>
                  </Card>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </ClinicPortalShell>
  );
}
