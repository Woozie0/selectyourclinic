"use client";

import React from "react";
import Link from "next/link";
import { ArrowLeft, ShieldCheck } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { RequirePatientAuth } from "@/components/RequirePatientAuth";
import { DentalCameraStudio } from "@/features/dental-camera/DentalCameraStudio";

export default function DentalCameraPage() {
  return (
    <AppShell>
      <RequirePatientAuth>
        <div className="mx-auto max-w-6xl px-4 py-6 md:py-10 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <Link
                href="/vault"
                className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#A4522C] hover:underline"
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                Back to Medical Vault
              </Link>
              <h1 className="text-[28px] md:text-[34px] font-semibold leading-tight text-[#1D3B2F]">
                Guided Dental{" "}
                <span className="font-editorial-italic text-[#A4522C]">
                  Photo Studio
                </span>
                <span className="text-[#C4693F]">.</span>
              </h1>
              <p className="text-[15px] text-[#3F594E] max-w-2xl">
                Capture all 6 clinical angles with real-time on-device framing
                guidance. Nothing leaves your device until you confirm each
                photo.
              </p>
            </div>
            <div className="inline-flex items-center gap-2 rounded-full border border-[#1D3B2F]/15 bg-[#FFFDF8] px-3.5 py-2 text-[12px] font-semibold text-[#1D3B2F]">
              <ShieldCheck className="h-4 w-4 text-[#C4693F]" aria-hidden="true" />
              On-device analysis · End-to-end encrypted vault
            </div>
          </div>

          <DentalCameraStudio defaultShareWithConsultant />
        </div>
      </RequirePatientAuth>
    </AppShell>
  );
}
