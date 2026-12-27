"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Download,
  FileImage,
  FileText,
  Lock,
  ShieldCheck,
  UploadCloud,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { RequirePatientAuth } from "@/components/RequirePatientAuth";
import { ZoomablePhotoViewer } from "@/components/ZoomablePhotoViewer";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Skeleton,
  useToast,
} from "@/design-system";
import { ApiError, apiRequest } from "@/lib/api-client";

interface MedicalFileRow {
  id: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  scanStatus: "PENDING" | "CLEAN" | "QUARANTINED";
  createdAt: string;
}

interface ConsentRow {
  id: string;
  clinicId: string;
  purpose:
    | "MEDICAL_FILE_ACCESS"
    | "CROSS_BORDER_TRANSFER_KVKK"
    | "DIRECT_MESSAGING";
  grantedAt: string;
  revokedAt: string | null;
}

interface MatchClinicItem {
  id: string;
  clinicId: string;
  clinicName: string;
  city: string;
  district: string;
  state: string;
}

function VaultWorkspace() {
  const { pushToast } = useToast();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [files, setFiles] = useState<MedicalFileRow[]>([]);
  const [consents, setConsents] = useState<ConsentRow[]>([]);
  const [matches, setMatches] = useState<MatchClinicItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [pendingToggles, setPendingToggles] = useState<Record<string, boolean>>({});
  const [viewerFile, setViewerFile] = useState<{
    url: string;
    label: string;
  } | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [filesRes, consentsRes, matchesRes] = await Promise.all([
        apiRequest<{ items: MedicalFileRow[] }>(
          "/api/v1/patients/me/medical-files",
        ),
        apiRequest<{ items: ConsentRow[] }>("/api/v1/patients/me/consents"),
        apiRequest<{ items: MatchClinicItem[] }>("/api/v1/matches/"),
      ]);
      setFiles(filesRes.items);
      setConsents(consentsRes.items);
      setMatches(matchesRes.items);
    } catch {
      pushToast("Could not load Medical Vault.", "error");
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function uploadFile(file: File) {
    setUploading(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const created = await apiRequest<MedicalFileRow>(
        "/api/v1/patients/me/medical-files",
        {
          method: "POST",
          body: form,
        },
      );
      setFiles((prev) => [created, ...prev]);
      pushToast(
        "File sanitized (EXIF/GPS stripped) and stored in private vault.",
        "success",
      );
    } catch (err) {
      pushToast(
        err instanceof ApiError
          ? err.detail
          : "Upload rejected. Only clean JPEG, PNG, WebP, or safe PDF allowed.",
        "error",
      );
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  async function openPresignedDownload(file: MedicalFileRow) {
    try {
      const res = await apiRequest<{ url: string; expiresInSeconds: number }>(
        `/api/v1/patients/me/medical-files/${file.id}/download-url`,
      );
      if (file.mimeType.startsWith("image/")) {
        setViewerFile({
          url: res.url,
          label: `${file.mimeType.replace("image/", "").toUpperCase()} · ${(file.sizeBytes / 1024).toFixed(0)} KB`,
        });
      } else {
        window.open(res.url, "_blank", "noopener,noreferrer");
      }
    } catch (err) {
      pushToast(
        err instanceof ApiError ? err.detail : "Could not generate download link.",
        "error",
      );
    }
  }

  async function toggleClinicConsent(
    clinicId: string,
    purpose: "MEDICAL_FILE_ACCESS" | "CROSS_BORDER_TRANSFER_KVKK",
  ) {
    const toggleKey = `${clinicId}:${purpose}`;
    if (pendingToggles[toggleKey]) return;

    const active = consents.find(
      (c) =>
        c.clinicId === clinicId && c.purpose === purpose && c.revokedAt === null,
    );
    setPendingToggles((prev) => ({ ...prev, [toggleKey]: true }));
    try {
      if (active) {
        const updated = await apiRequest<ConsentRow>(
          `/api/v1/patients/me/consents/${active.id}`,
          { method: "DELETE" },
        );
        setConsents((prev) =>
          prev.map((c) => (c.id === active.id ? updated : c)),
        );
        pushToast("Consent revoked immediately.", "info");
      } else {
        const created = await apiRequest<ConsentRow>(
          "/api/v1/patients/me/consents",
          {
            method: "POST",
            body: { clinicId, purpose },
          },
        );
        setConsents((prev) => [created, ...prev]);
        pushToast("Consent granted for this clinic.", "success");
      }
    } catch (err) {
      pushToast(
        err instanceof ApiError ? err.detail : "Consent update failed.",
        "error",
      );
    } finally {
      setPendingToggles((prev) => {
        const next = { ...prev };
        delete next[toggleKey];
        return next;
      });
    }
  }

  // Unique matched clinics eligible for sharing
  const matchedClinics = Array.from(
    new Map(
      matches
        .filter((m) =>
          ["MATCHED", "OFFER_SENT", "CONSULTATION_BOOKED"].includes(m.state),
        )
        .map((m) => [m.clinicId, m]),
    ).values(),
  );

  return (
    <div className="mx-auto max-w-[1160px] px-4 md:px-8 py-8 space-y-8">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div className="space-y-2">
          <Badge tone="encrypted">Private encrypted vault · 60s links</Badge>
          <h1 className="text-[28px] md:text-[36px] font-semibold text-[#1D3B2F]">
            <span className="font-editorial-italic text-[#C4693F]">Your</span>{" "}
            medical vault &amp; consent control
            <span className="text-[#C4693F]">.</span>
          </h1>
          <p className="text-[16px] text-[#3F594E] max-w-2xl">
            Every uploaded dental photo or panoramic X-ray is re-encoded to strip
            100% of EXIF/GPS camera metadata. Clinics see nothing unless you
            explicitly toggle access below.
          </p>
        </div>
        <a
          href="/consultant-chat?openCamera=1"
          className="inline-flex min-h-[46px] shrink-0 items-center justify-center gap-2 rounded-full bg-[#1D3B2F] px-5 py-2.5 text-[14px] font-semibold text-[#F3ECE1] hover:bg-[#152D24] transition"
        >
          Take photos in chat
        </a>
      </div>

      {/* Upload Dropzone */}
      <Card
        surface="warm-white"
        className={[
          "p-7 border-2 border-dashed transition-colors text-center",
          dragOver ? "border-[#C4693F] bg-[#DDE6DB]/35" : "border-[#1D3B2F]/25",
        ].join(" ")}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          const f = e.dataTransfer.files?.[0];
          if (f) void uploadFile(f);
        }}
      >
        <div className="max-w-md mx-auto space-y-3">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#DDE6DB] text-[#1D3B2F]">
            <UploadCloud className="h-6 w-6" aria-hidden="true" />
          </div>
          <h2 className="text-[20px] font-semibold text-[#1D3B2F]">
            Upload X-ray or dental photo
          </h2>
          <p className="text-[14px] text-[#3F594E]">
            JPEG, PNG, WebP, or safe PDF · Max 10 MB · Automatic EXIF/GPS
            removal
          </p>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,application/pdf"
            aria-label="Choose medical file"
            className="sr-only"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void uploadFile(f);
            }}
          />
          <Button
            size="md"
            loading={uploading}
            onClick={() => fileInputRef.current?.click()}
          >
            Select file to upload
          </Button>
        </div>
      </Card>

      {/* Two columns on desktop: Files + Per-Clinic Consent Controls */}
      {loading ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <Skeleton className="h-56" />
          <Skeleton className="h-56" />
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
          {/* Uploaded Files */}
          <div className="space-y-3">
            <h2 className="text-[20px] font-semibold text-[#1D3B2F]">
              Stored files ({files.length})
            </h2>
            {files.length === 0 ? (
              <EmptyState
                icon={<FileImage className="h-5 w-5" />}
                title="No medical files uploaded yet"
                description="Uploading photos or panoramic X-rays is completely optional."
              />
            ) : (
              <div className="space-y-3">
                {files.map((f) => (
                  <Card
                    key={f.id}
                    surface="warm-white"
                    className="p-4 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#DDE6DB] text-[#1D3B2F] shrink-0">
                        {f.mimeType === "application/pdf" ? (
                          <FileText className="h-5 w-5" />
                        ) : (
                          <FileImage className="h-5 w-5" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="text-[15px] font-semibold text-[#1D3B2F] truncate">
                          {f.mimeType} · {(f.sizeBytes / 1024).toFixed(1)} KB
                        </p>
                        <p className="text-[13px] text-[#3F594E]">
                          Status: {f.scanStatus} ·{" "}
                          {new Date(f.createdAt).toLocaleDateString()}
                        </p>
                      </div>
                    </div>

                    <Button
                      variant="secondary"
                      size="md"
                      className="shrink-0 whitespace-nowrap"
                      onClick={() => void openPresignedDownload(f)}
                    >
                      <Download className="h-4 w-4 inline mr-1.5" />
                      {f.mimeType.startsWith("image/") ? "Inspect" : "60s Link"}
                    </Button>
                  </Card>
                ))}
              </div>
            )}
          </div>

          {/* Per-Clinic Consent Ledger */}
          <div className="space-y-3">
            <h2 className="text-[20px] font-semibold text-[#1D3B2F]">
              Clinic file access consents
            </h2>
            {matchedClinics.length === 0 ? (
              <EmptyState
                icon={<Lock className="h-5 w-5" />}
                title="No matched clinics yet"
                description="Once you match with a clinic, you can grant or revoke access to your medical files individually here."
              />
            ) : (
              <div className="space-y-3">
                {matchedClinics.map((mc) => {
                  const hasFileAccess = consents.some(
                    (c) =>
                      c.clinicId === mc.clinicId &&
                      c.purpose === "MEDICAL_FILE_ACCESS" &&
                      c.revokedAt === null,
                  );
                  const hasKvkk = consents.some(
                    (c) =>
                      c.clinicId === mc.clinicId &&
                      c.purpose === "CROSS_BORDER_TRANSFER_KVKK" &&
                      c.revokedAt === null,
                  );
                  const filePending = Boolean(
                    pendingToggles[`${mc.clinicId}:MEDICAL_FILE_ACCESS`],
                  );
                  const kvkkPending = Boolean(
                    pendingToggles[`${mc.clinicId}:CROSS_BORDER_TRANSFER_KVKK`],
                  );
                  const displayFileAccess = filePending
                    ? !hasFileAccess
                    : hasFileAccess;
                  const displayKvkk = kvkkPending ? !hasKvkk : hasKvkk;

                  return (
                    <Card
                      key={mc.clinicId}
                      surface="warm-white"
                      className="p-5 space-y-3"
                    >
                      <div className="flex items-center justify-between">
                        <div>
                          <h3 className="text-[18px] font-semibold text-[#1D3B2F]">
                            {mc.clinicName}
                          </h3>
                          <p className="text-[13px] text-[#3F594E]">
                            {mc.district}, {mc.city}
                          </p>
                        </div>
                        <Badge tone={displayFileAccess ? "verified" : "neutral"}>
                          {displayFileAccess ? "Access active" : "Private"}
                        </Badge>
                      </div>

                      <div className="space-y-2 pt-2 border-t border-[#1D3B2F]/10">
                        <label className="flex items-center justify-between gap-3 cursor-pointer py-1">
                          <span className="text-[14px] font-medium text-[#1D3B2F]">
                            Share medical files with this clinic
                          </span>
                          <input
                            type="checkbox"
                            checked={displayFileAccess}
                            disabled={filePending}
                            onChange={() =>
                              void toggleClinicConsent(
                                mc.clinicId,
                                "MEDICAL_FILE_ACCESS",
                              )
                            }
                            className="h-5 w-5 accent-[#1D3B2F]"
                          />
                        </label>

                        <label className="flex items-center justify-between gap-3 cursor-pointer py-1">
                          <span className="text-[14px] font-medium text-[#1D3B2F]">
                            Cross-border encrypted transfer (KVKK / GDPR)
                          </span>
                          <input
                            type="checkbox"
                            checked={displayKvkk}
                            disabled={kvkkPending}
                            onChange={() =>
                              void toggleClinicConsent(
                                mc.clinicId,
                                "CROSS_BORDER_TRANSFER_KVKK",
                              )
                            }
                            className="h-5 w-5 accent-[#1D3B2F]"
                          />
                        </label>
                      </div>

                      <p className="text-[12px] text-[#3F594E] flex items-center gap-1.5">
                        <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                        Revoking blocks clinic download URLs immediately.
                      </p>
                    </Card>
                  );
                })}
              </div>
            )}
          </div>
          <ZoomablePhotoViewer
            open={Boolean(viewerFile)}
            src={viewerFile?.url ?? null}
            alt={viewerFile?.label ?? "Medical photo"}
            caption="Encrypted medical vault · EXIF/GPS stripped · 60s signed access"
            onClose={() => setViewerFile(null)}
          />
        </div>
      )}
    </div>
  );
}

export default function VaultPage() {
  return (
    <AppShell>
      <RequirePatientAuth>
        <VaultWorkspace />
      </RequirePatientAuth>
    </AppShell>
  );
}
