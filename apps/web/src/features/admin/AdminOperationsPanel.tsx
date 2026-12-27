"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Badge, Button, Card, Modal, Skeleton, useToast } from "@/design-system";
import { ApiError, apiRequest } from "@/lib/api-client";
import { downloadCsv } from "./csv";

interface AdminMatchRow {
  id: string;
  clinicId: string;
  clinicName: string;
  patientCountry: string | null;
  state: string;
  suitabilityScore: number;
  visibilityBoostApplied: boolean;
  latestOfferPriceEur: number | null;
  latestOfferStayDays: number | null;
  createdAt: string;
  updatedAt: string;
}

interface AdminGuideRow {
  id: string;
  userId: string;
  displayName: string;
  languages: string[];
  phoneE164: string | null;
  whatsappE164: string | null;
  isAvailable: boolean;
  activeAssignmentsCount: number;
}

interface AdminGuideAssignmentRow {
  id: string;
  guideName: string;
  preferredChannel: string;
  status: string;
  assignedAt: string;
}

interface SystemHealthPayload {
  postgres: "up" | "down";
  postgresLatencyMs: number;
  valkey: "up" | "down";
  valkeyLatencyMs: number;
  googleOAuthConfigured: boolean;
  smtpConfigured: boolean;
  billingProvider: string;
  nodeEnv: string;
  timestamp: string;
}

export function AdminMatchesPanel() {
  const { pushToast } = useToast();
  const [items, setItems] = useState<AdminMatchRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [stateFilter, setStateFilter] = useState("ALL");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ items: AdminMatchRow[] }>(
        "/api/v1/admin/matches?limit=150",
      );
      setItems(res.items);
    } catch (err) {
      if (err instanceof ApiError) pushToast(err.detail, "error");
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    void load();
  }, [load]);

  const visible =
    stateFilter === "ALL"
      ? items
      : items.filter((m) => m.state === stateFilter);

  function exportCsv() {
    downloadCsv(
      `syc-matches-${new Date().toISOString().slice(0, 10)}.csv`,
      [
        "Match ID",
        "Clinic",
        "Patient Country",
        "State",
        "Suitability Score",
        "Boosted",
        "Confirmed Offer EUR",
        "Stay Days",
        "Updated At",
      ],
      visible.map((m) => [
        m.id,
        m.clinicName,
        m.patientCountry ?? "",
        m.state,
        m.suitabilityScore,
        m.visibilityBoostApplied,
        m.latestOfferPriceEur ?? "",
        m.latestOfferStayDays ?? "",
        m.updatedAt,
      ]),
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              "ALL",
              "MATCHED",
              "OFFER_SENT",
              "CONSULTATION_BOOKED",
              "SAVED",
            ] as const
          ).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setStateFilter(s)}
              className={[
                "rounded-full px-3 py-1.5 text-[12px] font-semibold transition-colors cursor-pointer",
                stateFilter === s
                  ? "bg-[#1D3B2F] text-[#F3ECE1]"
                  : "bg-[#FFFDF8] border border-[#1D3B2F]/18 text-[#1D3B2F]",
              ].join(" ")}
            >
              {s.replace("_", " ")}
            </button>
          ))}
        </div>

        <Button variant="secondary" size="md" onClick={exportCsv}>
          Export CSV
        </Button>
      </div>

      {loading ? (
        <Skeleton className="h-40 w-full" />
      ) : visible.length === 0 ? (
        <Card surface="warm-white" className="p-8 text-center text-[#3F594E]">
          No matches in this stage yet.
        </Card>
      ) : (
        <Card surface="warm-white" className="overflow-hidden border-[#1D3B2F]/12">
          <div className="divide-y divide-[#1D3B2F]/10">
            {visible.map((m) => (
              <div
                key={m.id}
                className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[#F3ECE1]/30 transition-colors"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[15px] font-semibold text-[#1D3B2F]">
                      {m.clinicName}
                    </span>
                    <Badge
                      tone={
                        m.state === "CONSULTATION_BOOKED" ||
                        m.state === "OFFER_SENT"
                          ? "verified"
                          : "neutral"
                      }
                    >
                      {m.state}
                    </Badge>
                    <span className="text-[12px] font-bold text-[#A4522C] tabular-price">
                      {m.suitabilityScore}% fit
                    </span>
                    {m.visibilityBoostApplied && (
                      <Badge tone="featured">Boosted</Badge>
                    )}
                  </div>
                  <p className="text-[12.5px] text-[#3F594E]">
                    Patient country: {m.patientCountry ?? "Unknown"} · Updated{" "}
                    {new Date(m.updatedAt).toLocaleString()}
                  </p>
                </div>

                <div className="text-left sm:text-right shrink-0">
                  {m.latestOfferPriceEur !== null ? (
                    <div>
                      <p className="tabular-price text-[18px] font-semibold text-[#1D3B2F]">
                        €{m.latestOfferPriceEur.toLocaleString("en-US")}
                      </p>
                      <p className="text-[12px] text-[#3F594E]">
                        {m.latestOfferStayDays ?? "-"} days offer
                      </p>
                    </div>
                  ) : (
                    <span className="text-[12.5px] text-[#3F594E]">
                      Awaiting post-consultation offer
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}

export function AdminGuidesPanel() {
  const { pushToast } = useToast();
  const [guides, setGuides] = useState<AdminGuideRow[]>([]);
  const [assignments, setAssignments] = useState<AdminGuideAssignmentRow[]>([]);
  const [loading, setLoading] = useState(true);

  const [editGuide, setEditGuide] = useState<AdminGuideRow | null>(null);
  const [gName, setGName] = useState("");
  const [gPhone, setGPhone] = useState("");
  const [gWhatsapp, setGWhatsapp] = useState("");
  const [gLangs, setGLangs] = useState("");
  const [gAvailable, setGAvailable] = useState(true);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{
        guides: AdminGuideRow[];
        assignments: AdminGuideAssignmentRow[];
      }>("/api/v1/admin/guides");
      setGuides(res.guides);
      setAssignments(res.assignments);
    } catch (err) {
      if (err instanceof ApiError) pushToast(err.detail, "error");
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    void load();
  }, [load]);

  async function saveGuide(e: React.FormEvent) {
    e.preventDefault();
    if (!editGuide) return;
    setSaving(true);
    try {
      await apiRequest(`/api/v1/admin/guides/${editGuide.id}`, {
        method: "PATCH",
        body: {
          displayName: gName.trim(),
          phoneE164: gPhone.trim() || null,
          whatsappE164: gWhatsapp.trim() || null,
          languages: gLangs
            .split(",")
            .map((l) => l.trim().toLowerCase())
            .filter(Boolean),
          isAvailable: gAvailable,
        },
      });
      pushToast("Guide routing updated.", "success");
      setEditGuide(null);
      await load();
    } catch (err) {
      if (err instanceof ApiError) pushToast(err.detail, "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <h2 className="text-[17px] font-semibold text-[#1D3B2F]">
          Active Patient Guides &amp; Consultant Routing
        </h2>
        {loading ? (
          <Skeleton className="h-28 w-full" />
        ) : guides.length === 0 ? (
          <Card surface="warm-white" className="p-6 text-[#3F594E]">
            No Patient Guides configured yet. Promote any user to{" "}
            <code>PATIENT_GUIDE</code> from the Users tab.
          </Card>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {guides.map((g) => (
              <Card
                key={g.id}
                surface="warm-white"
                className="p-5 flex items-start justify-between gap-3"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2">
                    <span className="text-[16px] font-semibold text-[#1D3B2F]">
                      {g.displayName}
                    </span>
                    <Badge tone={g.isAvailable ? "verified" : "neutral"}>
                      {g.isAvailable ? "Available" : "Paused"}
                    </Badge>
                  </div>
                  <p className="text-[13px] text-[#3F594E]">
                    WhatsApp: {g.whatsappE164 ?? "—"} · Phone:{" "}
                    {g.phoneE164 ?? "—"}
                  </p>
                  <p className="text-[12.5px] text-[#3F594E]">
                    Languages: {g.languages.join(", ").toUpperCase()} ·{" "}
                    {g.activeAssignmentsCount} active patient(s)
                  </p>
                </div>
                <Button
                  variant="ghost"
                  size="md"
                  onClick={() => {
                    setEditGuide(g);
                    setGName(g.displayName);
                    setGPhone(g.phoneE164 ?? "");
                    setGWhatsapp(g.whatsappE164 ?? "");
                    setGLangs(g.languages.join(", "));
                    setGAvailable(g.isAvailable);
                  }}
                >
                  Edit
                </Button>
              </Card>
            ))}
          </div>
        )}
      </div>

      <div className="space-y-3">
        <h3 className="text-[16px] font-semibold text-[#1D3B2F]">
          Recent Patient Guide Requests ({assignments.length})
        </h3>
        {assignments.length === 0 ? (
          <Card surface="warm-white" className="p-5 text-[14px] text-[#3F594E]">
            No guide requests yet.
          </Card>
        ) : (
          <div className="space-y-2">
            {assignments.map((a) => (
              <Card
                key={a.id}
                surface="warm-white"
                className="p-3.5 flex items-center justify-between gap-3 text-[13.5px]"
              >
                <span className="font-medium text-[#1D3B2F]">
                  {a.guideName} · {a.preferredChannel}
                </span>
                <div className="flex items-center gap-2">
                  <Badge tone={a.status === "ACTIVE" ? "verified" : "neutral"}>
                    {a.status}
                  </Badge>
                  <span className="text-[12px] text-[#3F594E]">
                    {new Date(a.assignedAt).toLocaleDateString()}
                  </span>
                </div>
              </Card>
            ))}
          </div>
        )}
      </div>

      <Modal
        open={Boolean(editGuide)}
        onClose={() => setEditGuide(null)}
        title="Edit Consultant / Patient Guide Routing"
      >
        <form onSubmit={saveGuide} className="space-y-3.5">
          <div>
            <label className="block text-[13px] font-semibold text-[#1D3B2F] mb-1">
              Display name
            </label>
            <input
              required
              value={gName}
              onChange={(e) => setGName(e.target.value)}
              className="w-full min-h-[42px] rounded-xl border border-[#1D3B2F]/22 bg-[#FFFDF8] px-3 text-[14px]"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[13px] font-semibold text-[#1D3B2F] mb-1">
                Phone (E.164)
              </label>
              <input
                value={gPhone}
                onChange={(e) => setGPhone(e.target.value)}
                placeholder="+905519954439"
                className="w-full min-h-[42px] rounded-xl border border-[#1D3B2F]/22 bg-[#FFFDF8] px-3 text-[14px]"
              />
            </div>
            <div>
              <label className="block text-[13px] font-semibold text-[#1D3B2F] mb-1">
                WhatsApp (E.164)
              </label>
              <input
                value={gWhatsapp}
                onChange={(e) => setGWhatsapp(e.target.value)}
                placeholder="+905519954439"
                className="w-full min-h-[42px] rounded-xl border border-[#1D3B2F]/22 bg-[#FFFDF8] px-3 text-[14px]"
              />
            </div>
          </div>
          <div>
            <label className="block text-[13px] font-semibold text-[#1D3B2F] mb-1">
              Languages
            </label>
            <input
              required
              value={gLangs}
              onChange={(e) => setGLangs(e.target.value)}
              className="w-full min-h-[42px] rounded-xl border border-[#1D3B2F]/22 bg-[#FFFDF8] px-3 text-[14px]"
            />
          </div>
          <label className="flex items-center gap-2.5 text-[14px] text-[#1D3B2F] cursor-pointer">
            <input
              type="checkbox"
              checked={gAvailable}
              onChange={(e) => setGAvailable(e.target.checked)}
              className="h-4 w-4 accent-[#1D3B2F]"
            />
            <span>Available to accept new patients</span>
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="ghost"
              onClick={() => setEditGuide(null)}
            >
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              Save routing
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function AdminSystemPanel() {
  const { pushToast } = useToast();
  const [health, setHealth] = useState<SystemHealthPayload | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<SystemHealthPayload>(
        "/api/v1/admin/system-health",
      );
      setHealth(res);
    } catch (err) {
      if (err instanceof ApiError) pushToast(err.detail, "error");
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-[17px] font-semibold text-[#1D3B2F]">
          Live Infrastructure &amp; Integrations
        </h2>
        <Button variant="secondary" size="md" onClick={() => void load()}>
          Refresh
        </Button>
      </div>

      {loading || !health ? (
        <Skeleton className="h-40 w-full" />
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {[
            {
              title: "Neon PostgreSQL (RLS)",
              ok: health.postgres === "up",
              detail: `${health.postgres.toUpperCase()} · ${health.postgresLatencyMs} ms`,
            },
            {
              title: "Upstash Redis / Valkey",
              ok: health.valkey === "up",
              detail: `${health.valkey.toUpperCase()} · ${health.valkeyLatencyMs} ms`,
            },
            {
              title: "Google OAuth 2.0",
              ok: health.googleOAuthConfigured,
              detail: health.googleOAuthConfigured
                ? "Active & ready"
                : "Set GOOGLE_CLIENT_ID & SECRET in Render",
            },
            {
              title: "SMTP Email Delivery",
              ok: health.smtpConfigured,
              detail: health.smtpConfigured
                ? "Configured"
                : "Not configured (non-blocking)",
            },
            {
              title: "B2B Billing Provider",
              ok: true,
              detail: `Mode: ${health.billingProvider.toUpperCase()}`,
            },
            {
              title: "Runtime Environment",
              ok: health.nodeEnv === "production",
              detail: `NODE_ENV=${health.nodeEnv}`,
            },
          ].map((card) => (
            <Card key={card.title} surface="warm-white" className="p-4 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[14px] font-semibold text-[#1D3B2F]">
                  {card.title}
                </span>
                <Badge tone={card.ok ? "verified" : "featured"}>
                  {card.ok ? "Healthy" : "Action needed"}
                </Badge>
              </div>
              <p className="text-[13px] text-[#3F594E] flex items-center gap-2">
                <span
                  className={`h-2 w-2 rounded-full shrink-0 ${card.ok ? "bg-[#1D3B2F]" : "bg-[#C4693F]"}`}
                  aria-hidden="true"
                />
                <span>{card.detail}</span>
              </p>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
