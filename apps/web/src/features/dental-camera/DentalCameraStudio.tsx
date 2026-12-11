"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  Flashlight,
  FlashlightOff,
  Lock,
  MessageSquare,
  RefreshCw,
  RotateCcw,
  ScanFace,
  ShieldCheck,
  Sun,
  Upload,
  Volume2,
  VolumeX,
} from "lucide-react";
import { Badge, Button, Card, useToast } from "@/design-system";
import { ApiError, apiRequest } from "@/lib/api-client";
import { DentalOverlaySvg } from "./DentalOverlaySvg";
import { analyzeDentalFrame, type FrameQualityResult } from "./frame-analyzer";
import {
  CLINICAL_CAPTURE_RULES,
  DENTAL_CAPTURE_STEPS,
  type GuidedDentalAngle,
} from "./protocol";

interface CapturedPhotoRecord {
  angle: GuidedDentalAngle;
  fileId: string;
  previewUrl: string;
  sharedWithConsultant: boolean;
}

interface UploadedFileResponse {
  id: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  scanStatus: "PENDING" | "CLEAN" | "QUARANTINED";
  dentalAngle: GuidedDentalAngle | "GENERAL";
  sharedWithConsultant: boolean;
  createdAt: string;
}

interface DentalCameraStudioProps {
  defaultShareWithConsultant?: boolean;
  onPhotoUploaded?: (record: CapturedPhotoRecord) => void;
  onFinish?: (records: CapturedPhotoRecord[]) => void;
}

function playSubtleClick(enabled: boolean): void {
  if (!enabled || typeof window === "undefined") return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(420, ctx.currentTime + 0.045);
    gain.gain.setValueAtTime(0.06, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.05);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.055);
    setTimeout(() => void ctx.close().catch(() => undefined), 120);
  } catch {
    // Ignore audio context autoplay restrictions
  }
}

function triggerHaptic(pattern: number | number[]): void {
  if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
    try {
      navigator.vibrate(pattern);
    } catch {
      // Ignore unsupported environments
    }
  }
}

export function DentalCameraStudio({
  defaultShareWithConsultant = true,
  onPhotoUploaded,
  onFinish,
}: DentalCameraStudioProps) {
  const { pushToast } = useToast();

  const [activeIndex, setActiveIndex] = useState(0);
  const activeStep = DENTAL_CAPTURE_STEPS[activeIndex]!;

  const [facingMode, setFacingMode] = useState<"user" | "environment">(
    activeStep.preferredFacing,
  );
  const [cameraState, setCameraState] = useState<
    "initializing" | "live" | "unavailable"
  >("initializing");
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);

  const [autoCapture, setAutoCapture] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(true);
  const [shareWithConsultant, setShareWithConsultant] = useState(
    defaultShareWithConsultant,
  );

  const [quality, setQuality] = useState<FrameQualityResult | null>(null);
  const [isLockedReady, setIsLockedReady] = useState(false);
  const [autoCountdown, setAutoCountdown] = useState<number | null>(null);

  const [pendingCapture, setPendingCapture] = useState<{
    blob: Blob;
    previewUrl: string;
  } | null>(null);
  const [uploading, setUploading] = useState(false);

  const [capturedByAngle, setCapturedByAngle] = useState<
    Partial<Record<GuidedDentalAngle, CapturedPhotoRecord>>
  >({});

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const analysisCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const prevLumaRef = useRef<Uint8Array | null>(null);
  const readySinceRef = useRef<number | null>(null);
  const lastVibratedLockRef = useRef<number>(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const stopStream = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    setTorchSupported(false);
    setTorchOn(false);
  }, []);

  const startCamera = useCallback(
    async (mode: "user" | "environment") => {
      stopStream();
      setCameraState("initializing");
      setCameraError(null);

      if (
        typeof navigator === "undefined" ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== "function"
      ) {
        setCameraState("unavailable");
        setCameraError(
          "Camera access is unavailable on this browser or requires HTTPS. You can upload photos directly into each of the 6 clinical slots below.",
        );
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            facingMode: { ideal: mode },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
        });
        streamRef.current = stream;

        const videoTrack = stream.getVideoTracks()[0];
        if (videoTrack && typeof videoTrack.getCapabilities === "function") {
          const caps = videoTrack.getCapabilities() as { torch?: boolean };
          setTorchSupported(Boolean(caps?.torch));
        }

        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => undefined);
        }
        setCameraState("live");
      } catch {
        setCameraState("unavailable");
        setCameraError(
          "Camera permission was not granted or no camera was detected. Use direct photo upload below for each clinical angle.",
        );
      }
    },
    [stopStream],
  );

  // Start camera & clean up on unmount or facingMode switch
  useEffect(() => {
    void startCamera(facingMode);
    return () => {
      stopStream();
    };
  }, [facingMode, startCamera, stopStream]);

  // Reset analyzer state when switching steps
  useEffect(() => {
    prevLumaRef.current = null;
    readySinceRef.current = null;
    setIsLockedReady(false);
    setAutoCountdown(null);
    setQuality(null);
  }, [activeIndex]);

  // Toggle torch hardware constraint
  async function toggleTorch() {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track || !torchSupported) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      pushToast("Flashlight is not available for this camera lens.", "info");
    }
  }

  // Capture high-res frame from live video (never accidentally mirrored for L/R clinical accuracy)
  const captureCurrentFrame = useCallback(() => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0 || video.videoHeight === 0) return;

    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    // Draw raw unmirrored clinical image so Left/Right anatomical orientation is preserved
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

    triggerHaptic(25);
    playSubtleClick(soundEnabled);

    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        const previewUrl = URL.createObjectURL(blob);
        setPendingCapture((prev) => {
          if (prev) URL.revokeObjectURL(prev.previewUrl);
          return { blob, previewUrl };
        });
        setAutoCountdown(null);
      },
      "image/jpeg",
      0.92,
    );
  }, [soundEnabled]);

  // ~8 FPS on-device canvas quality & alignment analyzer
  useEffect(() => {
    if (cameraState !== "live" || pendingCapture) return;

    const timer = window.setInterval(() => {
      const video = videoRef.current;
      if (!video || video.readyState < 2 || video.videoWidth === 0) return;

      let canvas = analysisCanvasRef.current;
      if (!canvas) {
        canvas = document.createElement("canvas");
        canvas.width = 240;
        canvas.height = 180;
        analysisCanvasRef.current = canvas;
      }
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) return;

      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const { result, currentLuma } = analyzeDentalFrame(
        ctx,
        canvas.width,
        canvas.height,
        activeStep,
        prevLumaRef.current,
      );
      prevLumaRef.current = currentLuma;
      setQuality(result);

      const now = Date.now();
      if (result.allPassed) {
        if (readySinceRef.current === null) {
          readySinceRef.current = now;
        }
        const heldMs = now - readySinceRef.current;
        if (heldMs >= 400) {
          setIsLockedReady((wasReady) => {
            if (!wasReady && now - lastVibratedLockRef.current > 2000) {
              lastVibratedLockRef.current = now;
              triggerHaptic([40, 30, 60]);
            }
            return true;
          });
        }
      } else {
        readySinceRef.current = null;
        setIsLockedReady(false);
        setAutoCountdown(null);
      }
    }, 125);

    return () => window.clearInterval(timer);
  }, [cameraState, pendingCapture, activeStep]);

  // Optional 1.5s hands-free auto-capture countdown when locked READY
  useEffect(() => {
    if (!autoCapture || !isLockedReady || pendingCapture) {
      setAutoCountdown(null);
      return;
    }

    const start = Date.now();
    const durationMs = 1500;
    const tick = window.setInterval(() => {
      const remaining = Math.max(0, durationMs - (Date.now() - start));
      setAutoCountdown(Number((remaining / 1000).toFixed(1)));
      if (remaining <= 0) {
        window.clearInterval(tick);
        captureCurrentFrame();
      }
    }, 100);

    return () => window.clearInterval(tick);
  }, [autoCapture, isLockedReady, pendingCapture, captureCurrentFrame]);

  async function uploadPhotoBlob(blob: Blob, filename: string) {
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append("file", blob, filename);

      const query = new URLSearchParams({
        dentalAngle: activeStep.angle,
        shareWithConsultant: shareWithConsultant ? "true" : "false",
      });

      const uploaded = await apiRequest<UploadedFileResponse>(
        `/api/v1/patients/me/medical-files?${query.toString()}`,
        {
          method: "POST",
          body: formData,
        },
      );

      const permanentPreview = URL.createObjectURL(blob);
      const record: CapturedPhotoRecord = {
        angle: activeStep.angle,
        fileId: uploaded.id,
        previewUrl: permanentPreview,
        sharedWithConsultant: uploaded.sharedWithConsultant,
      };

      setCapturedByAngle((prev) => ({
        ...prev,
        [activeStep.angle]: record,
      }));
      onPhotoUploaded?.(record);

      setPendingCapture((prev) => {
        if (prev) URL.revokeObjectURL(prev.previewUrl);
        return null;
      });

      pushToast(
        `${activeStep.shortLabel} saved to encrypted vault (EXIF stripped).`,
        "success",
      );

      // Smoothly advance to the next uncaptured slot
      if (activeIndex < DENTAL_CAPTURE_STEPS.length - 1) {
        const nextIdx = activeIndex + 1;
        setActiveIndex(nextIdx);
        const nextStep = DENTAL_CAPTURE_STEPS[nextIdx]!;
        if (nextStep.preferredFacing !== facingMode && cameraState === "live") {
          setFacingMode(nextStep.preferredFacing);
        }
      }
    } catch (err) {
      if (err instanceof ApiError) {
        pushToast(err.detail, "error");
      } else {
        pushToast("Upload failed. Please try again.", "error");
      }
    } finally {
      setUploading(false);
    }
  }

  function handleFallbackFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const previewUrl = URL.createObjectURL(file);
    setPendingCapture((prev) => {
      if (prev) URL.revokeObjectURL(prev.previewUrl);
      return { blob: file, previewUrl };
    });
    e.target.value = "";
  }

  const capturedList = Object.values(capturedByAngle).filter(
    (v): v is CapturedPhotoRecord => Boolean(v),
  );
  const capturedCount = capturedList.length;

  return (
    <div className="space-y-5">
      {/* Collapsible 3 Clinical Capture Rules */}
      <Card surface="warm-white" className="p-4">
        <button
          type="button"
          onClick={() => setRulesOpen((o) => !o)}
          className="flex w-full items-center justify-between text-left"
        >
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-[#C4693F]" aria-hidden="true" />
            <span className="text-[14px] font-semibold text-[#1D3B2F]">
              Clinical capture protocol · 3 rules for accurate review
            </span>
          </div>
          {rulesOpen ? (
            <ChevronUp className="h-4 w-4 text-[#3F594E]" />
          ) : (
            <ChevronDown className="h-4 w-4 text-[#3F594E]" />
          )}
        </button>

        {rulesOpen && (
          <div className="mt-3 grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-3 border-t border-[#1D3B2F]/10">
            {CLINICAL_CAPTURE_RULES.map((rule) => (
              <div
                key={rule.id}
                className="flex items-start gap-2.5 rounded-xl bg-[#F3ECE1]/60 p-3"
              >
                {rule.id === "lighting" && (
                  <Sun
                    className="h-4 w-4 text-[#C4693F] shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                )}
                {rule.id === "retract" && (
                  <ScanFace
                    className="h-4 w-4 text-[#C4693F] shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                )}
                {rule.id === "nofilters" && (
                  <Eye
                    className="h-4 w-4 text-[#C4693F] shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                )}
                <div>
                  <p className="text-[13px] font-semibold text-[#1D3B2F]">
                    {rule.title}
                  </p>
                  <p className="text-[12px] text-[#3F594E] leading-snug">
                    {rule.description}
                  </p>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Main Split-Stage: Camera / Preview on Left, 6-Shot Clinical Checklist on Right */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-8 space-y-4">
          <Card surface="evergreen" className="overflow-hidden p-0">
            {/* Top Step Banner */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-[#F3ECE1]/12">
              <div>
                <p className="text-[12px] uppercase tracking-wider text-[#F3ECE1]/70">
                  Step {activeStep.stepNumber} of {DENTAL_CAPTURE_STEPS.length}
                </p>
                <h2 className="text-[18px] font-semibold text-[#F3ECE1]">
                  {activeStep.title}
                </h2>
                <p className="text-[13px] text-[#F3ECE1]/80">
                  {activeStep.instruction}
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                {torchSupported && (
                  <button
                    type="button"
                    onClick={toggleTorch}
                    aria-label={torchOn ? "Turn flashlight off" : "Turn flashlight on"}
                    className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-[#F3ECE1]/12 text-[#F3ECE1] hover:bg-[#F3ECE1]/20 transition"
                  >
                    {torchOn ? (
                      <Flashlight className="h-4 w-4 text-[#C4693F]" />
                    ) : (
                      <FlashlightOff className="h-4 w-4" />
                    )}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    setFacingMode((m) => (m === "user" ? "environment" : "user"))
                  }
                  aria-label="Flip front and rear camera"
                  className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#F3ECE1]/12 px-3 text-[12px] font-semibold text-[#F3ECE1] hover:bg-[#F3ECE1]/20 transition"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{facingMode === "user" ? "Front" : "Rear"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSoundEnabled((s) => !s)}
                  aria-label={soundEnabled ? "Mute shutter sound" : "Enable shutter sound"}
                  className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-[#F3ECE1]/12 text-[#F3ECE1] hover:bg-[#F3ECE1]/20 transition"
                >
                  {soundEnabled ? (
                    <Volume2 className="h-4 w-4" />
                  ) : (
                    <VolumeX className="h-4 w-4 opacity-70" />
                  )}
                </button>
              </div>
            </div>

            {/* Viewport: Live Video + Precision SVG Schema OR Review Preview OR Fallback */}
            <div className="relative aspect-[4/3] w-full bg-[#0E2019] overflow-hidden">
              {pendingCapture ? (
                <img
                  src={pendingCapture.previewUrl}
                  alt={`${activeStep.shortLabel} review preview`}
                  className="h-full w-full object-cover"
                />
              ) : (
                <>
                  <video
                    ref={videoRef}
                    playsInline
                    muted
                    autoPlay
                    className={`h-full w-full object-cover ${
                      facingMode === "user" ? "-scale-x-100" : ""
                    } ${cameraState !== "live" ? "opacity-0" : "opacity-100"} transition-opacity duration-300`}
                  />

                  <DentalOverlaySvg
                    angle={activeStep.angle}
                    ready={isLockedReady}
                  />

                  {/* Live Status Pill */}
                  <div className="absolute top-3 left-1/2 -translate-x-1/2 z-10 max-w-[90%]">
                    <div
                      data-testid="camera-status-pill"
                      className={`inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-[13px] font-semibold shadow-sm backdrop-blur-sm transition-colors duration-300 ${
                        isLockedReady
                          ? "bg-[#1D3B2F]/90 text-[#34D399] border border-[#34D399]/60"
                          : "bg-[#1D3B2F]/85 text-[#F3ECE1] border border-[#C4693F]/60"
                      }`}
                    >
                      <span
                        className={`h-2 w-2 rounded-full ${
                          isLockedReady
                            ? "bg-[#34D399] animate-pulse"
                            : "bg-[#C4693F]"
                        }`}
                      />
                      <span>
                        {cameraState === "live"
                          ? autoCountdown !== null
                            ? `Hold steady · capturing in ${autoCountdown}s`
                            : isLockedReady
                              ? "Ready — tap to capture"
                              : (quality?.hint ?? activeStep.framingHint)
                          : cameraState === "initializing"
                            ? "Starting camera…"
                            : "Upload photo for this angle"}
                      </span>
                    </div>
                  </div>

                  {/* Camera Unavailable Fallback Overlay */}
                  {cameraState === "unavailable" && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center bg-[#1D3B2F]/80">
                      <AlertCircle className="h-7 w-7 text-[#C4693F] mb-2" />
                      <p className="text-[14px] text-[#F3ECE1] max-w-sm">
                        {cameraError}
                      </p>
                      <Button
                        type="button"
                        variant="secondary"
                        size="md"
                        className="mt-4 bg-[#F3ECE1] text-[#1D3B2F]"
                        onClick={() => fileInputRef.current?.click()}
                      >
                        <Upload className="h-4 w-4" aria-hidden="true" />
                        Upload {activeStep.shortLabel}
                      </Button>
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Bottom Controls Bar */}
            <div className="px-4 py-4 space-y-3 bg-[#152D24]">
              {/* Real-time 4-indicator bar when live */}
              {cameraState === "live" && !pendingCapture && (
                <div className="grid grid-cols-4 gap-1.5 text-center text-[11px] font-medium">
                  {[
                    { label: "Lighting", ok: quality?.lightingOk },
                    { label: "Focus", ok: quality?.sharpnessOk },
                    { label: "Steady", ok: quality?.stabilityOk },
                    { label: "Aligned", ok: quality?.framingOk },
                  ].map((ind) => (
                    <div
                      key={ind.label}
                      className={`rounded-lg py-1 px-2 border transition-colors ${
                        ind.ok
                          ? "border-[#34D399]/40 bg-[#34D399]/10 text-[#34D399]"
                          : "border-[#F3ECE1]/15 bg-[#F3ECE1]/5 text-[#F3ECE1]/70"
                      }`}
                    >
                      {ind.label}
                    </div>
                  ))}
                </div>
              )}

              {pendingCapture ? (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => {
                      URL.revokeObjectURL(pendingCapture.previewUrl);
                      setPendingCapture(null);
                    }}
                    disabled={uploading}
                    className="border-[#F3ECE1]/30 text-[#F3ECE1] hover:bg-[#F3ECE1]/10"
                  >
                    <RotateCcw className="h-4 w-4" aria-hidden="true" />
                    Retake
                  </Button>
                  <Button
                    type="button"
                    loading={uploading}
                    onClick={() =>
                      uploadPhotoBlob(
                        pendingCapture.blob,
                        `${activeStep.angle.toLowerCase()}.jpg`,
                      )
                    }
                    className="bg-[#C4693F] text-[#FFFDF8] hover:bg-[#A4522C]"
                  >
                    <Check className="h-4 w-4" aria-hidden="true" />
                    Use Photo & Save Encrypted
                  </Button>
                </div>
              ) : (
                <div className="flex items-center justify-between gap-3">
                  <label className="inline-flex items-center gap-2 text-[12px] text-[#F3ECE1]/85 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={autoCapture}
                      onChange={(e) => setAutoCapture(e.target.checked)}
                      className="h-4 w-4 accent-[#C4693F]"
                    />
                    Auto-capture (1.5s)
                  </label>

                  {/* Shutter Button with Tactile Pulse Ring when READY */}
                  <button
                    type="button"
                    onClick={captureCurrentFrame}
                    disabled={cameraState !== "live"}
                    aria-label={`Capture ${activeStep.shortLabel}`}
                    data-testid="camera-shutter-button"
                    className={`relative flex h-16 w-16 items-center justify-center rounded-full border-4 transition-all active:scale-95 disabled:opacity-40 ${
                      isLockedReady
                        ? "border-[#34D399] bg-[#FFFDF8] ring-4 ring-[#34D399]/35"
                        : "border-[#F3ECE1] bg-[#F3ECE1]/90"
                    }`}
                  >
                    <span
                      className={`h-11 w-11 rounded-full transition-colors ${
                        isLockedReady ? "bg-[#1D3B2F]" : "bg-[#C4693F]"
                      }`}
                    />
                  </button>

                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-full border border-[#F3ECE1]/25 px-3 py-2 text-[12px] font-semibold text-[#F3ECE1] hover:bg-[#F3ECE1]/10 transition"
                  >
                    <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                    Upload
                  </button>
                </div>
              )}

              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={handleFallbackFileChange}
                className="hidden"
                data-testid="camera-fallback-input"
              />
            </div>
          </Card>

          {/* Privacy & Consultant Sharing Toggle */}
          <Card surface="warm-white" className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={shareWithConsultant}
                onChange={(e) => setShareWithConsultant(e.target.checked)}
                className="mt-1 h-4 w-4 accent-[#1D3B2F]"
              />
              <span className="text-[13px] text-[#1D3B2F]">
                <strong className="font-semibold">
                  Share captured photos with my SelectYourClinic Dental Consultant
                </strong>
                <span className="block text-[12px] text-[#3F594E]">
                  All EXIF & GPS metadata are stripped server-side. Stored in your private encrypted vault.
                </span>
              </span>
            </label>
            <Badge tone="encrypted" className="shrink-0">
              EXIF Stripped
            </Badge>
          </Card>
        </div>

        {/* Right / Bottom 6-Shot Clinical Progress Strip */}
        <div className="lg:col-span-4 space-y-4">
          <Card surface="warm-white" className="p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-[15px] font-semibold text-[#1D3B2F]">
                6-Angle Clinical Set
              </h3>
              <span className="text-[13px] font-semibold text-[#A4522C]">
                {capturedCount} / {DENTAL_CAPTURE_STEPS.length}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-1 gap-2">
              {DENTAL_CAPTURE_STEPS.map((step, idx) => {
                const saved = capturedByAngle[step.angle];
                const isActive = idx === activeIndex;
                return (
                  <button
                    key={step.angle}
                    type="button"
                    onClick={() => {
                      setActiveIndex(idx);
                      if (pendingCapture) {
                        URL.revokeObjectURL(pendingCapture.previewUrl);
                        setPendingCapture(null);
                      }
                    }}
                    data-testid={`dental-step-${step.angle}`}
                    className={`flex items-center gap-3 rounded-xl border p-2.5 text-left transition ${
                      isActive
                        ? "border-[#C4693F] bg-[#F3ECE1]/80"
                        : "border-[#1D3B2F]/12 bg-[#FFFDF8] hover:border-[#1D3B2F]/30"
                    }`}
                  >
                    <div className="h-11 w-11 shrink-0 rounded-lg overflow-hidden bg-[#1D3B2F]/8 flex items-center justify-center border border-[#1D3B2F]/10">
                      {saved ? (
                        <img
                          src={saved.previewUrl}
                          alt={step.shortLabel}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <Camera className="h-4 w-4 text-[#3F594E]" aria-hidden="true" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-[13px] font-semibold text-[#1D3B2F] truncate">
                        {step.title}
                      </p>
                      <p className="text-[11px] text-[#3F594E] truncate">
                        {saved ? "Saved in Vault" : step.shortLabel}
                      </p>
                    </div>
                    {saved && (
                      <CheckCircle2
                        className="h-4 w-4 text-[#1D3B2F] shrink-0"
                        aria-hidden="true"
                      />
                    )}
                  </button>
                );
              })}
            </div>

            {capturedCount > 0 && (
              <div className="pt-2 border-t border-[#1D3B2F]/10 space-y-2">
                {onFinish ? (
                  <Button
                    type="button"
                    fullWidth
                    onClick={() => onFinish(capturedList)}
                  >
                    Attach {capturedCount} photo{capturedCount > 1 ? "s" : ""} to chat
                  </Button>
                ) : (
                  <Link href="/consultant-chat" className="block">
                    <Button type="button" fullWidth>
                      <MessageSquare className="h-4 w-4" aria-hidden="true" />
                      Continue to Consultant Chat
                    </Button>
                  </Link>
                )}
              </div>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
