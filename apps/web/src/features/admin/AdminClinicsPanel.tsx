"use client";

import React, { useState } from "react";
import type { LogoSurfaceTone } from "@syc/shared-types";
import {
  Badge,
  Button,
  Card,
  ClinicLogo,
  Modal,
  Skeleton,
  useToast,
} from "@/design-system";
import { ApiError, apiRequest } from "@/lib/api-client";
import { downloadCsv } from "./csv";

export interface AdminClinicRow {
  id: string;
  slug: string;
  name: string;
  legalName: string;
  countryCode: string;
  city: string;
  district: string;
  verificationStatus: "PENDING" | "VERIFIED" | "SUSPENDED";
  logoUrl: string | null;
  logoSurfaceTone: LogoSurfaceTone;
  activePlanTier: "VERIFIED" | "GROWTH" | "PRIORITY" | null;
  matchesCount: number;
  creditBalance: number;
  updatedAt: string;
}

interface KnowledgeEntryRow {
  id: string;
  entryType: "SPECIALTY" | "HIGHLIGHT" | "PRACTITIONER" | "FAQ";
  title: string;
  body: string;
  tags: string[];
  anxietyFriendly: boolean;
  sedationAvailable: boolean;
  inHouseLab: boolean;
  vipTransfer: boolean;
}

export function AdminClinicsPanel({
  clinics,
  loading,
  onClinicsChanged,
}: {
  clinics: AdminClinicRow[];
  loading: boolean;
  onClinicsChanged: () => void;
}) {
  const { pushToast } = useToast();
  const [statusFilter, setStatusFilter] = useState("ALL");

  // Moderation modal
  const [moderationTarget, setModerationTarget] = useState<{
    clinic: AdminClinicRow;
    nextStatus: "VERIFIED" | "SUSPENDED" | "PENDING";
  } | null>(null);
  const [moderationReason, setModerationReason] = useState(
    "Verified credentials & accreditation review complete.",
  );
  const [savingMod, setSavingMod] = useState(false);

  // Add / Edit Clinic modal
  const [clinicFormOpen, setClinicFormOpen] = useState(false);
  const [editingClinic, setEditingClinic] = useState<AdminClinicRow | null>(null);
  const [cName, setCName] = useState("");
  const [cLegal, setCLegal] = useState("");
  const [cSlug, setCSlug] = useState("");
  const [cCity, setCCity] = useState("Istanbul");
  const [cDistrict, setCDistrict] = useState("");
  const [cLangs, setCLangs] = useState("en, tr");
  const [cAftercare, setCAftercare] = useState(
    "12-month remote follow-up with digital check-ins included.",
  );
  const [savingClinic, setSavingClinic] = useState(false);

  // Credits modal
  const [creditTarget, setCreditTarget] = useState<AdminClinicRow | null>(null);
  const [creditDelta, setCreditDelta] = useState("10");
  const [creditNote, setCreditNote] = useState("Admin B2B credit grant");
  const [savingCredit, setSavingCredit] = useState(false);

  // Knowledge Base modal
  const [kbTarget, setKbTarget] = useState<AdminClinicRow | null>(null);
  const [kbItems, setKbItems] = useState<KnowledgeEntryRow[]>([]);
  const [kbLoading, setKbLoading] = useState(false);
  const [kbType, setKbType] = useState<KnowledgeEntryRow["entryType"]>("HIGHLIGHT");
  const [kbTitle, setKbTitle] = useState("");
  const [kbBody, setKbBody] = useState("");
  const [kbTags, setKbTags] = useState("");
  const [savingKb, setSavingKb] = useState(false);

  const visibleClinics =
    statusFilter === "ALL"
      ? clinics
      : clinics.filter((c) => c.verificationStatus === statusFilter);

  function openNewClinic() {
    setEditingClinic(null);
    setCName("");
    setCLegal("");
    setCSlug("");
    setCCity("Istanbul");
    setCDistrict("");
    setCLangs("en, tr");
    setCAftercare("12-month remote follow-up with digital check-ins included.");
    setClinicFormOpen(true);
  }

  function openEditClinic(c: AdminClinicRow) {
    setEditingClinic(c);
    setCName(c.name);
    setCLegal(c.legalName);
    setCSlug(c.slug);
    setCCity(c.city);
    setCDistrict(c.district);
    setCLangs("en, tr");
    setCAftercare("12-month remote follow-up with digital check-ins included.");
    setClinicFormOpen(true);
  }

  async function saveClinicForm(e: React.FormEvent) {
    e.preventDefault();
    setSavingClinic(true);
    const langs = cLangs
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    try {
      if (editingClinic) {
        await apiRequest(`/api/v1/admin/clinics/${editingClinic.id}`, {
          method: "PATCH",
          body: {
            name: cName.trim(),
            legalName: cLegal.trim(),
            city: cCity.trim(),
            district: cDistrict.trim(),
            languagesSpoken: langs.length ? langs : ["en"],
            aftercarePolicy: cAftercare.trim(),
          },
        });
        pushToast(`${cName} updated.`, "success");
      } else {
        await apiRequest("/api/v1/admin/clinics", {
          method: "POST",
          body: {
            name: cName.trim(),
            legalName: cLegal.trim() || cName.trim(),
            slug: cSlug
              .trim()
              .toLowerCase()
              .replace(/[^a-z0-9-]+/g, "-"),
            countryCode: "TR",
            city: cCity.trim(),
            district: cDistrict.trim(),
            languagesSpoken: langs.length ? langs : ["en"],
            aftercarePolicy: cAftercare.trim(),
            verificationStatus: "VERIFIED",
          },
        });
        pushToast(`${cName} created and verified.`, "success");
      }
      setClinicFormOpen(false);
      onClinicsChanged();
    } catch (err) {
      if (err instanceof ApiError) pushToast(err.detail, "error");
    } finally {
      setSavingClinic(false);
    }
  }

  async function confirmModeration() {
    if (!moderationTarget) return;
    setSavingMod(true);
    try {
      await apiRequest(
        `/api/v1/admin/clinics/${moderationTarget.clinic.id}/verification`,
        {
          method: "PATCH",
          body: {
            verificationStatus: moderationTarget.nextStatus,
            ...(moderationReason.trim().length >= 3
              ? { reason: moderationReason.trim() }
              : {}),
          },
        },
      );
      pushToast(
        `${moderationTarget.clinic.name} updated to ${moderationTarget.nextStatus}.`,
        "success",
      );
      setModerationTarget(null);
      onClinicsChanged();
    } catch (err) {
      if (err instanceof ApiError) pushToast(err.detail, "error");
    } finally {
      setSavingMod(false);
    }
  }

  async function submitCredits(e: React.FormEvent) {
    e.preventDefault();
    if (!creditTarget) return;
    const delta = Number.parseInt(creditDelta, 10);
    if (!Number.isFinite(delta) || delta === 0) {
      pushToast("Enter a non-zero credit delta (e.g. 20 or -5).", "error");
      return;
    }
    setSavingCredit(true);
    try {
      const res = await apiRequest<{ balanceAfter: number }>(
        `/api/v1/admin/clinics/${creditTarget.id}/credits`,
        {
          method: "POST",
          body: { delta, note: creditNote.trim() || "Admin adjustment" },
        },
      );
      pushToast(
        `Credits updated. New balance: ${res.balanceAfter}.`,
        "success",
      );
      setCreditTarget(null);
      onClinicsChanged();
    } catch (err) {
      if (err instanceof ApiError) pushToast(err.detail, "error");
    } finally {
      setSavingCredit(false);
    }
  }

  async function openKnowledge(c: AdminClinicRow) {
    setKbTarget(c);
    setKbLoading(true);
    try {
      const res = await apiRequest<{ items: KnowledgeEntryRow[] }>(
        `/api/v1/admin/clinics/${c.id}/knowledge`,
      );
      setKbItems(res.items);
    } catch (err) {
      if (err instanceof ApiError) pushToast(err.detail, "error");
    } finally {
      setKbLoading(false);
    }
  }

  async function addKnowledgeEntry(e: React.FormEvent) {
    e.preventDefault();
    if (!kbTarget || !kbTitle.trim() || !kbBody.trim()) return;
    setSavingKb(true);
    try {
      await apiRequest(`/api/v1/admin/clinics/${kbTarget.id}/knowledge`, {
        method: "POST",
        body: {
          entryType: kbType,
          title: kbTitle.trim(),
          body: kbBody.trim(),
          tags: kbTags
            .split(",")
            .map((t) => t.trim())
            .filter(Boolean),
        },
      });
      setKbTitle("");
      setKbBody("");
      setKbTags("");
      pushToast("Concierge knowledge entry added.", "success");
      await openKnowledge(kbTarget);
    } catch (err) {
      if (err instanceof ApiError) pushToast(err.detail, "error");
    } finally {
      setSavingKb(false);
    }
  }

  async function deleteKnowledgeEntry(entryId: string) {
    if (!kbTarget) return;
    try {
      await apiRequest(
        `/api/v1/admin/clinics/${kbTarget.id}/knowledge/${entryId}`,
        { method: "DELETE" },
      );
      setKbItems((prev) => prev.filter((x) => x.id !== entryId));
      pushToast("Entry deleted.", "success");
    } catch (err) {
      if (err instanceof ApiError) pushToast(err.detail, "error");
    }
  }

  function exportCsv() {
    downloadCsv(
      `syc-clinics-${new Date().toISOString().slice(0, 10)}.csv`,
      [
        "ID",
        "Slug",
        "Name",
        "City",
        "District",
        "Status",
        "B2B Tier",
        "Matches",
        "Credits",
      ],
      visibleClinics.map((c) => [
        c.id,
        c.slug,
        c.name,
        c.city,
        c.district,
        c.verificationStatus,
        c.activePlanTier ?? "NONE",
        c.matchesCount,
        c.creditBalance,
      ]),
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {(["ALL", "VERIFIED", "PENDING", "SUSPENDED"] as const).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setStatusFilter(s)}
              className={[
                "rounded-full px-3.5 py-1.5 text-[13px] font-semibold transition-colors cursor-pointer",
                statusFilter === s
                  ? "bg-[#1D3B2F] text-[#F3ECE1]"
                  : "bg-[#FFFDF8] border border-[#1D3B2F]/18 text-[#1D3B2F]",
              ].join(" ")}
            >
              {s}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <Button variant="secondary" size="md" onClick={exportCsv}>
            Export CSV
          </Button>
          <Button size="md" onClick={openNewClinic}>
            + Add clinic
          </Button>
        </div>
      </div>

      {loading ? (
        <div className="space-y-3">
          <Skeleton className="h-32 w-full" />
          <Skeleton className="h-32 w-full" />
        </div>
      ) : (
        <Card surface="warm-white" className="overflow-hidden border-[#1D3B2F]/12">
          <div className="divide-y divide-[#1D3B2F]/10">
            {visibleClinics.map((clinic) => (
              <div
                key={clinic.id}
                className="px-5 py-4 flex flex-col xl:flex-row xl:items-center justify-between gap-4 hover:bg-[#F3ECE1]/30 transition-colors"
              >
                <div className="flex items-start sm:items-center gap-4 min-w-0">
                  <ClinicLogo
                    clinicName={clinic.name}
                    logoUrl={clinic.logoUrl}
                    logoSurfaceTone={clinic.logoSurfaceTone}
                    size="sm"
                  />
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-[16px] font-semibold text-[#1D3B2F] truncate">
                        {clinic.name}
                      </h2>
                      <Badge
                        tone={
                          clinic.verificationStatus === "VERIFIED"
                            ? "verified"
                            : clinic.verificationStatus === "PENDING"
                              ? "featured"
                              : "neutral"
                        }
                      >
                        {clinic.verificationStatus}
                      </Badge>
                      {clinic.activePlanTier && (
                        <Badge tone="neutral">{clinic.activePlanTier}</Badge>
                      )}
                    </div>
                    <p className="text-[13px] text-[#3F594E]">
                      {clinic.district}, {clinic.city} · {clinic.matchesCount}{" "}
                      matches ·{" "}
                      <strong className="text-[#1D3B2F]">
                        {clinic.creditBalance} credits
                      </strong>
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <Button
                    variant="ghost"
                    size="md"
                    onClick={() => openEditClinic(clinic)}
                  >
                    Edit
                  </Button>
                  <Button
                    variant="ghost"
                    size="md"
                    onClick={() => {
                      setCreditTarget(clinic);
                      setCreditDelta("20");
                      setCreditNote("Admin B2B credit grant");
                    }}
                  >
                    Credits
                  </Button>
                  <Button
                    variant="ghost"
                    size="md"
                    onClick={() => void openKnowledge(clinic)}
                  >
                    Knowledge
                  </Button>
                  {clinic.verificationStatus !== "VERIFIED" ? (
                    <Button
                      size="md"
                      onClick={() =>
                        setModerationTarget({ clinic, nextStatus: "VERIFIED" })
                      }
                    >
                      Verify
                    </Button>
                  ) : (
                    <Button
                      variant="secondary"
                      size="md"
                      onClick={() =>
                        setModerationTarget({ clinic, nextStatus: "SUSPENDED" })
                      }
                    >
                      Suspend
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Add / Edit Clinic Modal */}
      <Modal
        open={clinicFormOpen}
        onClose={() => setClinicFormOpen(false)}
        title={editingClinic ? `Edit ${editingClinic.name}` : "Add New Partner Clinic"}
      >
        <form onSubmit={saveClinicForm} className="space-y-3.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[13px] font-semibold text-[#1D3B2F] mb-1">
                Clinic name
              </label>
              <input
                required
                value={cName}
                onChange={(e) => {
                  setCName(e.target.value);
                  if (!editingClinic && !cSlug) {
                    setCSlug(
                      e.target.value
                        .toLowerCase()
                        .replace(/[^a-z0-9]+/g, "-")
                        .replace(/^-|-$/g, ""),
                    );
                  }
                }}
                className="w-full min-h-[42px] rounded-xl border border-[#1D3B2F]/22 bg-[#FFFDF8] px-3 text-[14px]"
              />
            </div>
            <div>
              <label className="block text-[13px] font-semibold text-[#1D3B2F] mb-1">
                Legal name
              </label>
              <input
                required
                value={cLegal}
                onChange={(e) => setCLegal(e.target.value)}
                className="w-full min-h-[42px] rounded-xl border border-[#1D3B2F]/22 bg-[#FFFDF8] px-3 text-[14px]"
              />
            </div>
          </div>

          {!editingClinic && (
            <div>
              <label className="block text-[13px] font-semibold text-[#1D3B2F] mb-1">
                URL Slug
              </label>
              <input
                required
                value={cSlug}
                onChange={(e) => setCSlug(e.target.value)}
                placeholder="smile-istanbul-clinic"
                className="w-full min-h-[42px] rounded-xl border border-[#1D3B2F]/22 bg-[#FFFDF8] px-3 text-[14px]"
              />
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[13px] font-semibold text-[#1D3B2F] mb-1">
                City
              </label>
              <input
                required
                value={cCity}
                onChange={(e) => setCCity(e.target.value)}
                className="w-full min-h-[42px] rounded-xl border border-[#1D3B2F]/22 bg-[#FFFDF8] px-3 text-[14px]"
              />
            </div>
            <div>
              <label className="block text-[13px] font-semibold text-[#1D3B2F] mb-1">
                District
              </label>
              <input
                required
                value={cDistrict}
                onChange={(e) => setCDistrict(e.target.value)}
                placeholder="Sisli / Nisantasi"
                className="w-full min-h-[42px] rounded-xl border border-[#1D3B2F]/22 bg-[#FFFDF8] px-3 text-[14px]"
              />
            </div>
          </div>

          <div>
            <label className="block text-[13px] font-semibold text-[#1D3B2F] mb-1">
              Languages spoken (comma-separated)
            </label>
            <input
              required
              value={cLangs}
              onChange={(e) => setCLangs(e.target.value)}
              placeholder="en, tr, de, fr"
              className="w-full min-h-[42px] rounded-xl border border-[#1D3B2F]/22 bg-[#FFFDF8] px-3 text-[14px]"
            />
          </div>

          <div>
            <label className="block text-[13px] font-semibold text-[#1D3B2F] mb-1">
              Remote aftercare policy
            </label>
            <textarea
              required
              rows={2}
              value={cAftercare}
              onChange={(e) => setCAftercare(e.target.value)}
              className="w-full rounded-xl border border-[#1D3B2F]/22 bg-[#FFFDF8] p-3 text-[14px]"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="ghost"
              onClick={() => setClinicFormOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" loading={savingClinic}>
              {editingClinic ? "Save changes" : "Create clinic"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Moderation Modal */}
      <Modal
        open={Boolean(moderationTarget)}
        onClose={() => setModerationTarget(null)}
        title="Confirm Verification Status"
      >
        {moderationTarget && (
          <div className="space-y-4">
            <p className="text-[14px] text-[#3F594E]">
              Set{" "}
              <strong className="text-[#1D3B2F]">
                {moderationTarget.clinic.name}
              </strong>{" "}
              to <strong>{moderationTarget.nextStatus}</strong>?
            </p>
            <textarea
              rows={2}
              value={moderationReason}
              onChange={(e) => setModerationReason(e.target.value)}
              className="w-full rounded-xl border border-[#1D3B2F]/22 bg-[#FFFDF8] p-3 text-[14px]"
            />
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setModerationTarget(null)}>
                Cancel
              </Button>
              <Button loading={savingMod} onClick={() => void confirmModeration()}>
                Confirm
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* B2B Credit Ledger Adjustment Modal */}
      <Modal
        open={Boolean(creditTarget)}
        onClose={() => setCreditTarget(null)}
        title={
          creditTarget ? `Adjust B2B Credits · ${creditTarget.name}` : "Credits"
        }
      >
        {creditTarget && (
          <form onSubmit={submitCredits} className="space-y-4">
            <p className="text-[14px] text-[#3F594E]">
              Current balance:{" "}
              <strong className="text-[#1D3B2F]">
                {creditTarget.creditBalance} credits
              </strong>
            </p>
            <div>
              <label className="block text-[13px] font-semibold text-[#1D3B2F] mb-1">
                Credit delta (positive to add, negative to deduct)
              </label>
              <input
                type="number"
                required
                value={creditDelta}
                onChange={(e) => setCreditDelta(e.target.value)}
                className="w-full min-h-[42px] rounded-xl border border-[#1D3B2F]/22 bg-[#FFFDF8] px-3 text-[14px]"
              />
            </div>
            <div>
              <label className="block text-[13px] font-semibold text-[#1D3B2F] mb-1">
                Audit ledger note
              </label>
              <input
                required
                value={creditNote}
                onChange={(e) => setCreditNote(e.target.value)}
                className="w-full min-h-[42px] rounded-xl border border-[#1D3B2F]/22 bg-[#FFFDF8] px-3 text-[14px]"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                onClick={() => setCreditTarget(null)}
              >
                Cancel
              </Button>
              <Button type="submit" loading={savingCredit}>
                Apply adjustment
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Concierge Knowledge Base Editor Modal */}
      <Modal
        open={Boolean(kbTarget)}
        onClose={() => setKbTarget(null)}
        title={kbTarget ? `Concierge Knowledge · ${kbTarget.name}` : "Knowledge"}
      >
        {kbTarget && (
          <div className="space-y-4 max-h-[70dvh] overflow-y-auto pr-1">
            <form
              onSubmit={addKnowledgeEntry}
              className="rounded-2xl border border-[#1D3B2F]/14 bg-[#F3ECE1]/55 p-4 space-y-3"
            >
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <select
                  value={kbType}
                  onChange={(e) =>
                    setKbType(e.target.value as KnowledgeEntryRow["entryType"])
                  }
                  className="min-h-[40px] rounded-xl border border-[#1D3B2F]/20 bg-[#FFFDF8] px-2.5 text-[13px]"
                >
                  <option value="HIGHLIGHT">HIGHLIGHT</option>
                  <option value="SPECIALTY">SPECIALTY</option>
                  <option value="PRACTITIONER">PRACTITIONER</option>
                  <option value="FAQ">FAQ</option>
                </select>
                <input
                  required
                  value={kbTitle}
                  onChange={(e) => setKbTitle(e.target.value)}
                  placeholder="Title (e.g. Same-day CAD/CAM lab)"
                  className="sm:col-span-2 min-h-[40px] rounded-xl border border-[#1D3B2F]/20 bg-[#FFFDF8] px-3 text-[13px]"
                />
              </div>
              <textarea
                required
                rows={2}
                value={kbBody}
                onChange={(e) => setKbBody(e.target.value)}
                placeholder="Verified clinical details used by the Concierge…"
                className="w-full rounded-xl border border-[#1D3B2F]/20 bg-[#FFFDF8] p-2.5 text-[13px]"
              />
              <div className="flex items-center gap-2">
                <input
                  value={kbTags}
                  onChange={(e) => setKbTags(e.target.value)}
                  placeholder="Tags (comma-separated: implants, sedation)"
                  className="flex-1 min-h-[38px] rounded-xl border border-[#1D3B2F]/20 bg-[#FFFDF8] px-3 text-[13px]"
                />
                <Button type="submit" size="md" loading={savingKb}>
                  Add
                </Button>
              </div>
            </form>

            {kbLoading ? (
              <Skeleton className="h-24 w-full" />
            ) : kbItems.length === 0 ? (
              <p className="text-[13.5px] text-[#3F594E] text-center py-4">
                No knowledge entries yet for this clinic.
              </p>
            ) : (
              <div className="space-y-2.5">
                {kbItems.map((entry) => (
                  <div
                    key={entry.id}
                    className="rounded-xl border border-[#1D3B2F]/12 bg-[#FFFDF8] p-3.5 flex items-start justify-between gap-3"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <Badge tone="neutral">{entry.entryType}</Badge>
                        <p className="text-[14px] font-semibold text-[#1D3B2F] truncate">
                          {entry.title}
                        </p>
                      </div>
                      <p className="text-[13px] text-[#3F594E]">{entry.body}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void deleteKnowledgeEntry(entry.id)}
                      className="px-2.5 py-1 rounded-lg text-[12px] font-semibold text-[#8C2D19] hover:bg-[#8C2D19]/10 cursor-pointer shrink-0"
                    >
                      Remove
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
