"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  BookOpen,
  Building2,
  Plus,
  ShieldCheck,
  Trash2,
  Users,
} from "lucide-react";
import {
  ClinicPortalShell,
  type ClinicPortalProfile,
} from "@/components/ClinicPortalShell";
import { Badge, Button, Card, ClinicLogo, Skeleton, useToast } from "@/design-system";
import { ApiError, apiRequest } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";

interface ClinicTreatmentRow {
  id: string;
  treatmentId: string;
  treatmentSlug: string;
  treatmentName: string;
  priceMinEur: number;
  priceMaxEur: number;
  stayDaysMin: number;
  stayDaysMax: number;
  visitsCount: number;
  remoteAftercareIncluded: boolean;
  isActive: boolean;
}

interface KnowledgeEntry {
  id: string;
  entryType: "SPECIALTY" | "HIGHLIGHT" | "PRACTITIONER" | "FAQ";
  title: string;
  body: string;
  tags: string[];
  anxietyFriendly: boolean;
  sedationAvailable: boolean;
  inHouseLab: boolean;
  vipTransfer: boolean;
  updatedAt: string;
}

interface TeamMember {
  userId: string;
  email: string;
  memberRole: "CLINIC_ADMIN" | "CLINIC_STAFF";
  isActive: boolean;
  mfaEnrolled: boolean;
  joinedAt: string;
}

export default function ClinicPortalProfilePage() {
  const { user } = useAuth();
  const { pushToast } = useToast();
  const isAdmin = user?.role === "CLINIC_ADMIN";

  const [profile, setProfile] = useState<ClinicPortalProfile | null>(null);
  const [treatments, setTreatments] = useState<ClinicTreatmentRow[]>([]);
  const [knowledge, setKnowledge] = useState<KnowledgeEntry[]>([]);
  const [team, setTeam] = useState<TeamMember[]>([]);
  const [loading, setLoading] = useState(true);

  // Editable profile fields
  const [district, setDistrict] = useState("");
  const [languagesCsv, setLanguagesCsv] = useState("");
  const [aftercarePolicy, setAftercarePolicy] = useState("");
  const [savingProfile, setSavingProfile] = useState(false);

  // New concierge knowledge form
  const [entryType, setEntryType] = useState<
    "SPECIALTY" | "HIGHLIGHT" | "PRACTITIONER" | "FAQ"
  >("FAQ");
  const [entryTitle, setEntryTitle] = useState("");
  const [entryBody, setEntryBody] = useState("");
  const [entryTags, setEntryTags] = useState("");
  const [anxietyFriendly, setAnxietyFriendly] = useState(false);
  const [sedationAvailable, setSedationAvailable] = useState(false);
  const [inHouseLab, setInHouseLab] = useState(false);
  const [vipTransfer, setVipTransfer] = useState(false);
  const [addingKnowledge, setAddingKnowledge] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [prof, trRes, knowRes, teamRes] = await Promise.all([
        apiRequest<ClinicPortalProfile>("/api/v1/clinic-portal/profile"),
        apiRequest<{ items: ClinicTreatmentRow[] }>(
          "/api/v1/clinic-portal/treatments",
        ),
        apiRequest<{ items: KnowledgeEntry[] }>(
          "/api/v1/clinic-portal/knowledge",
        ),
        isAdmin
          ? apiRequest<{ items: TeamMember[] }>("/api/v1/clinic-portal/team")
          : Promise.resolve({ items: [] }),
      ]);
      setProfile(prof);
      setDistrict(prof.district);
      setLanguagesCsv(prof.languagesSpoken.join(", "));
      setAftercarePolicy(prof.aftercarePolicy);
      setTreatments(trRes.items);
      setKnowledge(knowRes.items);
      setTeam(teamRes.items);
    } catch (err) {
      if (err instanceof ApiError) pushToast(err.detail, "error");
    } finally {
      setLoading(false);
    }
  }, [isAdmin, pushToast]);

  useEffect(() => {
    if (!user || (user.mfaRequired && !user.mfaVerified)) return;
    void loadAll();
  }, [user, loadAll]);

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    setSavingProfile(true);
    try {
      const languagesSpoken = languagesCsv
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter((s) => s.length >= 2);
      const updated = await apiRequest<ClinicPortalProfile>(
        "/api/v1/clinic-portal/profile",
        {
          method: "PATCH",
          body: {
            district: district.trim(),
            aftercarePolicy: aftercarePolicy.trim(),
            languagesSpoken,
          },
        },
      );
      setProfile(updated);
      pushToast("Clinic profile updated.", "success");
    } catch (err) {
      if (err instanceof ApiError) pushToast(err.detail, "error");
    } finally {
      setSavingProfile(false);
    }
  }

  async function addKnowledgeEntry(e: React.FormEvent) {
    e.preventDefault();
    setAddingKnowledge(true);
    try {
      const created = await apiRequest<KnowledgeEntry>(
        "/api/v1/clinic-portal/knowledge",
        {
          method: "POST",
          body: {
            entryType,
            title: entryTitle.trim(),
            body: entryBody.trim(),
            tags: entryTags
              .split(",")
              .map((t) => t.trim().toLowerCase())
              .filter(Boolean),
            anxietyFriendly,
            sedationAvailable,
            inHouseLab,
            vipTransfer,
          },
        },
      );
      setKnowledge((prev) => [created, ...prev]);
      setEntryTitle("");
      setEntryBody("");
      setEntryTags("");
      setAnxietyFriendly(false);
      setSedationAvailable(false);
      setInHouseLab(false);
      setVipTransfer(false);
      pushToast(
        "Knowledge entry added & concierge search index refreshed.",
        "success",
      );
    } catch (err) {
      if (err instanceof ApiError) pushToast(err.detail, "error");
    } finally {
      setAddingKnowledge(false);
    }
  }

  async function removeKnowledge(entryId: string) {
    try {
      await apiRequest(`/api/v1/clinic-portal/knowledge/${entryId}`, {
        method: "DELETE",
      });
      setKnowledge((prev) => prev.filter((k) => k.id !== entryId));
      pushToast("Knowledge entry removed.", "info");
    } catch (err) {
      if (err instanceof ApiError) pushToast(err.detail, "error");
    }
  }

  return (
    <ClinicPortalShell>
      {loading || !profile ? (
        <div className="space-y-4">
          <Skeleton className="h-36 w-full" />
          <Skeleton className="h-36 w-full" />
        </div>
      ) : (
        <div className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center gap-4">
            <ClinicLogo
              clinicName={profile.name}
              logoUrl={profile.logoUrl}
              logoSurfaceTone={profile.logoSurfaceTone}
              size="md"
            />
            <div>
              <h1 className="text-[26px] md:text-[32px] font-semibold text-[#1D3B2F] leading-tight">
                Clinic profile &amp;{" "}
                <span className="font-editorial-italic text-[#A4522C] text-[1.06em]">
                  concierge
                </span>{" "}
                knowledge.
              </h1>
              <p className="text-[14px] text-[#3F594E]">
                {profile.legalName} · Real data here feeds patient matching and grounded concierge answers.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Profile & Indicative Treatments */}
            <div className="lg:col-span-6 space-y-5">
              <Card surface="warm-white" className="p-5 space-y-4">
                <h2 className="text-[18px] font-semibold text-[#1D3B2F] inline-flex items-center gap-2">
                  <Building2 className="h-5 w-5 text-[#1D3B2F]" aria-hidden="true" />
                  Clinic identity &amp; aftercare policy
                </h2>
                <form onSubmit={saveProfile} className="space-y-3">
                  <div>
                    <label
                      htmlFor="clinic-district"
                      className="block text-[12px] font-semibold text-[#1D3B2F] mb-1"
                    >
                      District
                    </label>
                    <input
                      id="clinic-district"
                      type="text"
                      disabled={!isAdmin}
                      value={district}
                      onChange={(e) => setDistrict(e.target.value)}
                      className="w-full min-h-[42px] rounded-xl border border-[#1D3B2F]/22 bg-[#FFFDF8] px-3 text-[14px] text-[#1D3B2F] disabled:opacity-65"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="clinic-langs"
                      className="block text-[12px] font-semibold text-[#1D3B2F] mb-1"
                    >
                      Spoken languages (comma-separated ISO codes)
                    </label>
                    <input
                      id="clinic-langs"
                      type="text"
                      disabled={!isAdmin}
                      value={languagesCsv}
                      onChange={(e) => setLanguagesCsv(e.target.value)}
                      className="w-full min-h-[42px] rounded-xl border border-[#1D3B2F]/22 bg-[#FFFDF8] px-3 text-[14px] text-[#1D3B2F] disabled:opacity-65"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="clinic-aftercare"
                      className="block text-[12px] font-semibold text-[#1D3B2F] mb-1"
                    >
                      Aftercare policy
                    </label>
                    <textarea
                      id="clinic-aftercare"
                      rows={3}
                      disabled={!isAdmin}
                      value={aftercarePolicy}
                      onChange={(e) => setAftercarePolicy(e.target.value)}
                      className="w-full rounded-xl border border-[#1D3B2F]/22 bg-[#FFFDF8] p-3 text-[14px] text-[#1D3B2F] disabled:opacity-65"
                    />
                  </div>
                  {isAdmin && (
                    <Button type="submit" size="md" loading={savingProfile}>
                      Save clinic profile
                    </Button>
                  )}
                </form>
              </Card>

              <Card surface="warm-white" className="p-5 space-y-3">
                <h2 className="text-[18px] font-semibold text-[#1D3B2F]">
                  Indicative treatment pricing
                </h2>
                <div className="space-y-2.5">
                  {treatments.map((t) => (
                    <div
                      key={t.id}
                      className="rounded-2xl border border-[#1D3B2F]/12 bg-[#FFFDF8] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                    >
                      <div>
                        <p className="text-[15px] font-semibold text-[#1D3B2F]">
                          {t.treatmentName}
                        </p>
                        <p className="text-[12px] text-[#3F594E]">
                          {t.stayDaysMin}–{t.stayDaysMax} days · {t.visitsCount} visits ·{" "}
                          {t.remoteAftercareIncluded
                            ? "Remote aftercare included"
                            : "In-clinic only"}
                        </p>
                      </div>
                      <span className="tabular-price text-[16px] font-bold text-[#1D3B2F] shrink-0">
                        €{t.priceMinEur.toLocaleString("en-US")}–€
                        {t.priceMaxEur.toLocaleString("en-US")}
                      </span>
                    </div>
                  ))}
                </div>
              </Card>

              {isAdmin && (
                <Card surface="warm-white" className="p-5 space-y-3">
                  <h2 className="text-[18px] font-semibold text-[#1D3B2F] inline-flex items-center gap-2">
                    <Users className="h-5 w-5 text-[#1D3B2F]" aria-hidden="true" />
                    Authorized clinic team ({team.length})
                  </h2>
                  <div className="space-y-2">
                    {team.map((m) => (
                      <div
                        key={m.userId}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#1D3B2F]/12 bg-[#FFFDF8] px-3.5 py-2.5 text-[13px]"
                      >
                        <span className="font-semibold text-[#1D3B2F] truncate">
                          {m.email}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <Badge tone="neutral">{m.memberRole}</Badge>
                          {m.mfaEnrolled && (
                            <Badge tone="verified">
                              <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                              2FA
                            </Badge>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </Card>
              )}
            </div>

            {/* Concierge Knowledge Base */}
            <div className="lg:col-span-6 space-y-5">
              <Card surface="warm-white" className="p-5 space-y-4">
                <div className="space-y-1">
                  <h2 className="text-[18px] font-semibold text-[#1D3B2F] inline-flex items-center gap-2">
                    <BookOpen className="h-5 w-5 text-[#C4693F]" aria-hidden="true" />
                    Concierge knowledge entries ({knowledge.length})
                  </h2>
                  <p className="text-[13px] text-[#3F594E]">
                    Indexed automatically with PostgreSQL full-text search (<code className="font-mono">tsvector</code> + <code className="font-mono">pg_trgm</code>).
                  </p>
                </div>

                {isAdmin && (
                  <form
                    onSubmit={addKnowledgeEntry}
                    className="rounded-2xl bg-[#F3ECE1]/65 p-4 space-y-3"
                  >
                    <p className="text-[14px] font-semibold text-[#1D3B2F] inline-flex items-center gap-1.5">
                      <Plus className="h-4 w-4 text-[#C4693F]" aria-hidden="true" />
                      Add knowledge highlight or FAQ
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <select
                        aria-label="Knowledge entry type"
                        value={entryType}
                        onChange={(e) =>
                          setEntryType(
                            e.target.value as
                              | "SPECIALTY"
                              | "HIGHLIGHT"
                              | "PRACTITIONER"
                              | "FAQ",
                          )
                        }
                        className="min-h-[40px] rounded-xl border border-[#1D3B2F]/20 bg-[#FFFDF8] px-2.5 text-[13px] text-[#1D3B2F]"
                      >
                        <option value="FAQ">FAQ</option>
                        <option value="HIGHLIGHT">Highlight</option>
                        <option value="SPECIALTY">Specialty</option>
                        <option value="PRACTITIONER">Practitioner</option>
                      </select>
                      <input
                        type="text"
                        required
                        minLength={4}
                        placeholder="Title (e.g. Same-day CAD/CAM lab)"
                        value={entryTitle}
                        onChange={(e) => setEntryTitle(e.target.value)}
                        className="sm:col-span-2 min-h-[40px] rounded-xl border border-[#1D3B2F]/20 bg-[#FFFDF8] px-3 text-[13px] text-[#1D3B2F]"
                      />
                    </div>
                    <textarea
                      rows={2}
                      required
                      minLength={10}
                      placeholder="Clear factual explanation grounded in clinic practice…"
                      value={entryBody}
                      onChange={(e) => setEntryBody(e.target.value)}
                      className="w-full rounded-xl border border-[#1D3B2F]/20 bg-[#FFFDF8] p-3 text-[13px] text-[#1D3B2F]"
                    />
                    <input
                      type="text"
                      placeholder="Tags (comma-separated, e.g. zirconia, gentle, french)"
                      value={entryTags}
                      onChange={(e) => setEntryTags(e.target.value)}
                      className="w-full min-h-[40px] rounded-xl border border-[#1D3B2F]/20 bg-[#FFFDF8] px-3 text-[13px] text-[#1D3B2F]"
                    />
                    <div className="flex flex-wrap gap-3 text-[12px] text-[#1D3B2F]">
                      <label className="inline-flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={anxietyFriendly}
                          onChange={(e) => setAnxietyFriendly(e.target.checked)}
                          className="accent-[#1D3B2F]"
                        />
                        Anxiety-friendly
                      </label>
                      <label className="inline-flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={sedationAvailable}
                          onChange={(e) => setSedationAvailable(e.target.checked)}
                          className="accent-[#1D3B2F]"
                        />
                        Sedation available
                      </label>
                      <label className="inline-flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={inHouseLab}
                          onChange={(e) => setInHouseLab(e.target.checked)}
                          className="accent-[#1D3B2F]"
                        />
                        In-house lab
                      </label>
                      <label className="inline-flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={vipTransfer}
                          onChange={(e) => setVipTransfer(e.target.checked)}
                          className="accent-[#1D3B2F]"
                        />
                        VIP transfer
                      </label>
                    </div>
                    <Button type="submit" size="md" loading={addingKnowledge}>
                      Publish to concierge index
                    </Button>
                  </form>
                )}

                <div className="space-y-2.5">
                  {knowledge.map((k) => (
                    <div
                      key={k.id}
                      className="rounded-2xl border border-[#1D3B2F]/12 bg-[#FFFDF8] p-4 space-y-1.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="space-y-0.5">
                          <Badge tone="neutral">{k.entryType}</Badge>
                          <p className="text-[15px] font-semibold text-[#1D3B2F] pt-1">
                            {k.title}
                          </p>
                        </div>
                        {isAdmin && (
                          <button
                            type="button"
                            aria-label={`Delete ${k.title}`}
                            onClick={() => removeKnowledge(k.id)}
                            className="rounded-lg p-1.5 text-[#8C2D19] hover:bg-[#8C2D19]/10"
                          >
                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                      <p className="text-[13px] text-[#3F594E] leading-relaxed">
                        {k.body}
                      </p>
                      {k.tags.length > 0 && (
                        <div className="flex flex-wrap gap-1 pt-1">
                          {k.tags.map((tag) => (
                            <span
                              key={tag}
                              className="rounded-full bg-[#F3ECE1] px-2.5 py-0.5 text-[11px] font-medium text-[#1D3B2F]"
                            >
                              #{tag}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </Card>
            </div>
          </div>
        </div>
      )}
    </ClinicPortalShell>
  );
}
