"use client";

import React, { useEffect, useState } from "react";
import { Image as ImageIcon, Lock, ZoomIn } from "lucide-react";
import type { DentalAngle } from "@syc/shared-types";
import { getDentalAngleLabel } from "@/features/dental-camera/protocol";
import { apiRequest } from "@/lib/api-client";
import { ZoomablePhotoViewer } from "./ZoomablePhotoViewer";

interface SecureChatPhotoProps {
  fileId: string;
  angle: DentalAngle | null;
  downloadUrlEndpoint?: string;
  isOwnMessage?: boolean;
}

export function SecureChatPhoto({
  fileId,
  angle,
  downloadUrlEndpoint = `/api/v1/patients/me/medical-files/${fileId}/download-url`,
  isOwnMessage = true,
}: SecureChatPhotoProps) {
  const [signedUrl, setSignedUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [viewerOpen, setViewerOpen] = useState(false);
  const [viewerUrl, setViewerUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await apiRequest<{ url: string }>(downloadUrlEndpoint);
        if (active) setSignedUrl(res.url);
      } catch {
        if (active) setFailed(true);
      }
    })();
    return () => {
      active = false;
    };
  }, [downloadUrlEndpoint]);

  const label = angle ? getDentalAngleLabel(angle) : "Encrypted photo";

  async function handleOpenZoomViewer() {
    try {
      const res = await apiRequest<{ url: string }>(downloadUrlEndpoint);
      setViewerUrl(res.url);
      setViewerOpen(true);
    } catch {
      if (signedUrl) {
        setViewerUrl(signedUrl);
        setViewerOpen(true);
      }
    }
  }

  return (
    <div className="mt-2 space-y-1.5">
      {signedUrl && !failed ? (
        <button
          type="button"
          onClick={() => void handleOpenZoomViewer()}
          className="relative block overflow-hidden rounded-xl border border-white/15 bg-black/15 cursor-pointer group focus:outline-none"
          aria-label={`Inspect ${label} full size`}
        >
          <img
            src={signedUrl}
            alt={label}
            data-testid="chat-secure-thumbnail"
            onError={() => setFailed(true)}
            className="h-36 w-48 object-cover transition-transform duration-200 group-hover:scale-[1.03]"
          />
          <span className="absolute bottom-2 right-2 flex h-7 w-7 items-center justify-center rounded-full bg-[#1D3B2F]/80 text-[#F3ECE1] backdrop-blur-xs opacity-90 group-hover:opacity-100 transition-opacity">
            <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
          </span>
        </button>
      ) : (
        <button
          type="button"
          onClick={() => void handleOpenZoomViewer()}
          className={[
            "inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-[12px] font-semibold transition cursor-pointer",
            isOwnMessage
              ? "bg-[#F3ECE1]/15 text-[#F3ECE1] hover:bg-[#F3ECE1]/25"
              : "bg-[#FFFDF8] text-[#1D3B2F] border border-[#1D3B2F]/15",
          ].join(" ")}
        >
          <ImageIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{label} · Tap to inspect</span>
        </button>
      )}

      <p
        className={[
          "inline-flex items-center gap-1 text-[11px]",
          isOwnMessage ? "text-[#F3ECE1]/75" : "text-[#3F594E]",
        ].join(" ")}
      >
        <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />
        <span>{label} · Encrypted vault (60s)</span>
      </p>

      <ZoomablePhotoViewer
        open={viewerOpen}
        src={viewerUrl}
        alt={label}
        caption="Encrypted medical vault · EXIF/GPS stripped"
        onClose={() => setViewerOpen(false)}
      />
    </div>
  );
}
