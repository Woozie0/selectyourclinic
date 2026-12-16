"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Camera,
  Check,
  Flashlight,
  FlashlightOff,
  ImagePlus,
  RotateCcw,
  Send,
  SwitchCamera,
  X,
} from "lucide-react";
import type { DentalAngle } from "@syc/shared-types";
import { ApiError, apiRequest } from "@/lib/api-client";
import { useToast } from "@/design-system";
import { DentalOverlaySvg } from "./DentalOverlaySvg";
import { analyzeDentalFrame } from "./frame-analyzer";
import {
  DENTAL_CAPTURE_STEPS,
  getDentalAngleLabel,
  type GuidedDentalAngle,
} from "./protocol";

export interface UploadedChatPhoto {
  fileId: string;
  angle: DentalAngle;
  previewUrl: string;
}

interface QueuedPhoto {
  id: string;
  angle: DentalAngle;
  blob: Blob;
  previewUrl: string;
}

type CameraMode = "guided" | "free";

interface ChatCameraModalProps {
  open: boolean;
  onClose: () => void;
  shareWithConsultant?: boolean;
  onPhotosUploaded: (photos: UploadedChatPhoto[]) => Promise<void> | void;
}

const VIBRATE_COOLDOWN_MS = 2500;
const READY_HOLD_MS = 350;

export function ChatCameraModal({
  open,
  onClose,
  shareWithConsultant = false,
  onPhotosUploaded,
}: ChatCameraModalProps) {
  const { pushToast } = useToast();

  const [mode, setMode] = useState<CameraMode>("guided");
  const [stepIdx, setStepIdx] = useState(0);
  const [facing, setFacing] = useState<"user" | "environment">("environment");
  const [cameraState, setCameraState] = useState<
    "starting" | "live" | "denied" | "unsupported"
  >("starting");
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);

  const [isReady, setIsReady] = useState(false);
  const [hint, setHint] = useState("Align calmly within the guide");
  const [shutterFlash, setShutterFlash] = useState(false);

  // Latest shot under immediate review + queue of accepted shots ready to send
  const [reviewShot, setReviewShot] = useState<QueuedPhoto | null>(null);
  const [queuedShots, setQueuedShots] = useState<QueuedPhoto[]>([]);
  const [uploading, setUploading] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const streamGenRef = useRef(0);
  const analyzeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const prevLumaRef = useRef<Uint8Array | null>(null);
  const readySinceRef = useRef<number | null>(null);
  const lastVibrateAtRef = useRef<number>(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const currentStep =
    mode === "guided" ? DENTAL_CAPTURE_STEPS[stepIdx]! : null;
  const activeAngle: DentalAngle = currentStep ? currentStep.angle : "GENERAL";

  // Hide mobile bottom-nav while fullscreen camera is open
  useEffect(() => {
    if (!open || typeof document === "undefined") return;
    document.body.dataset.sycModalOpen = "true";
    window.dispatchEvent(
      new CustomEvent("syc:modal-state", { detail: { open: true } }),
    );
    return () => {
      delete document.body.dataset.sycModalOpen;
      window.dispatchEvent(
        new CustomEvent("syc:modal-state", { detail: { open: false } }),
      );
    };
  }, [open]);

  const stopStream = useCallback(() => {
    streamGenRef.current += 1;
    const stream = streamRef.current;
    if (stream) {
      for (const track of stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors
        }
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setTorchOn(false);
    setTorchSupported(false);
  }, []);

  const startStream = useCallback(
    async (targetFacing: "user" | "environment") => {
      // Always stop active tracks first & advance generation to cancel any in-flight getUserMedia
      stopStream();
      const myGen = ++streamGenRef.current;
      setCameraState("starting");
      setIsReady(false);
      prevLumaRef.current = null;
      readySinceRef.current = null;

      if (
        typeof navigator === "undefined" ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== "function"
      ) {
        setCameraState("unsupported");
        return;
      }

      // Progressive fallback constraints (prevents OverconstrainedError / black screen)
      const attempts: MediaStreamConstraints[] = [
        {
          video: {
            facingMode: { ideal: targetFacing },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
          audio: false,
        },
        {
          video: { facingMode: targetFacing },
          audio: false,
        },
        {
          video: true,
          audio: false,
        },
      ];

      let acquired: MediaStream | null = null;
      let denied = false;

      for (const constraints of attempts) {
        if (myGen !== streamGenRef.current) return;
        try {
          const candidate =
            await navigator.mediaDevices.getUserMedia(constraints);
          if (myGen !== streamGenRef.current) {
            // Modal closed or camera switched while getUserMedia was in flight -> stop immediately!
            for (const t of candidate.getTracks()) {
              try {
                t.stop();
              } catch {
                // Ignore
              }
            }
            return;
          }
          acquired = candidate;
          break;
        } catch (err) {
          const name = err instanceof Error ? err.name : "";
          if (name === "NotAllowedError" || name === "PermissionDeniedError") {
            denied = true;
            break;
          }
          // Otherwise try next looser constraint
        }
      }

      if (myGen !== streamGenRef.current) {
        if (acquired) {
          for (const t of acquired.getTracks()) t.stop();
        }
        return;
      }

      if (!acquired) {
        setCameraState(denied ? "denied" : "unsupported");
        return;
      }

      streamRef.current = acquired;
      const videoTrack = acquired.getVideoTracks()[0];
      if (videoTrack && typeof videoTrack.getCapabilities === "function") {
        try {
          const caps = videoTrack.getCapabilities() as MediaTrackCapabilities & {
            torch?: boolean;
          };
          setTorchSupported(Boolean(caps?.torch));
        } catch {
          setTorchSupported(false);
        }
      }

      const video = videoRef.current;
      if (video) {
        video.srcObject = acquired;
        try {
          await video.play();
        } catch {
          // Autoplay handled by muted + playsInline
        }
      }
      setCameraState("live");
    },
    [stopStream],
  );

  // Open / close lifecycle + guaranteed release on pagehide / visibilitychange
  useEffect(() => {
    if (!open) {
      stopStream();
      return;
    }

    if (!reviewShot) {
      void startStream(facing);
    }

    const onVisibility = () => {
      if (document.hidden) {
        stopStream();
      }
    };
    const onPageHide = () => {
      stopStream();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !uploading) {
        stopStream();
        onClose();
      }
    };

    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("keydown", onKeyDown);

    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("keydown", onKeyDown);
      stopStream();
    };
  }, [open, facing, reviewShot, startStream, stopStream, onClose, uploading]);

  // Lightweight 160x120 @ ~6 FPS on-device analyzer + debounced haptic vibration
  useEffect(() => {
    if (!open || cameraState !== "live" || reviewShot) return;

    if (!analyzeCanvasRef.current) {
      const c = document.createElement("canvas");
      c.width = 160;
      c.height = 120;
      analyzeCanvasRef.current = c;
    }
    const canvas = analyzeCanvasRef.current;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return;

    const timer = window.setInterval(() => {
      const video = videoRef.current;
      if (!video || video.readyState < 2 || video.videoWidth === 0) return;

      ctx.drawImage(video, 0, 0, 160, 120);
      const { result, currentLuma } = analyzeDentalFrame(
        ctx,
        160,
        120,
        currentStep,
        prevLumaRef.current,
      );
      prevLumaRef.current = currentLuma;
      setHint(result.hint);

      const now = Date.now();
      if (result.allPassed) {
        if (readySinceRef.current === null) {
          readySinceRef.current = now;
        }
        if (now - readySinceRef.current >= READY_HOLD_MS) {
          setIsReady((prevReady) => {
            if (
              !prevReady &&
              now - lastVibrateAtRef.current >= VIBRATE_COOLDOWN_MS
            ) {
              lastVibrateAtRef.current = now;
              if (
                typeof navigator !== "undefined" &&
                typeof navigator.vibrate === "function"
              ) {
                try {
                  navigator.vibrate([35, 25, 50]);
                } catch {
                  // Ignore unsupported vibrate
                }
              }
            }
            return true;
          });
        }
      } else {
        readySinceRef.current = null;
        setIsReady(false);
      }
    }, 165); // ~6 FPS

    return () => window.clearInterval(timer);
  }, [open, cameraState, reviewShot, currentStep]);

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
      setTorchSupported(false);
    }
  }

  function handleSwitchCamera() {
    setFacing((prev) => (prev === "environment" ? "user" : "environment"));
  }

  function handleCloseClean() {
    if (uploading) return;
    stopStream();
    for (const q of queuedShots) {
      URL.revokeObjectURL(q.previewUrl);
    }
    if (reviewShot) {
      URL.revokeObjectURL(reviewShot.previewUrl);
    }
    setQueuedShots([]);
    setReviewShot(null);
    setStepIdx(0);
    onClose();
  }

  function captureFrame() {
    const video = videoRef.current;
    if (!video || video.readyState < 2 || video.videoWidth === 0) return;

    // Subtle shutter haptic & 120ms white flash
    if (
      typeof navigator !== "undefined" &&
      typeof navigator.vibrate === "function"
    ) {
      try {
        navigator.vibrate(25);
      } catch {
        // Ignore
      }
    }
    setShutterFlash(true);
    window.setTimeout(() => setShutterFlash(false), 120);

    const captureCanvas = document.createElement("canvas");
    captureCanvas.width = video.videoWidth;
    captureCanvas.height = video.videoHeight;
    const ctx = captureCanvas.getContext("2d");
    if (!ctx) return;

    // Capture true un-mirrored clinical orientation
    ctx.drawImage(video, 0, 0, captureCanvas.width, captureCanvas.height);

    captureCanvas.toBlob(
      (blob) => {
        if (!blob) return;
        const previewUrl = URL.createObjectURL(blob);
        setReviewShot({
          id: `shot-${Date.now()}`,
          angle: activeAngle,
          blob,
          previewUrl,
        });
      },
      "image/jpeg",
      0.92,
    );
  }

  function handleGalleryPick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const previewUrl = URL.createObjectURL(file);
    setReviewShot({
      id: `gallery-${Date.now()}`,
      angle: activeAngle,
      blob: file,
      previewUrl,
    });
  }

  function acceptReviewAndNext() {
    if (!reviewShot) return;
    setQueuedShots((prev) => [
      ...prev.filter(
        (s) => mode !== "guided" || s.angle !== reviewShot.angle,
      ),
      reviewShot,
    ]);
    setReviewShot(null);
    if (mode === "guided" && stepIdx < DENTAL_CAPTURE_STEPS.length - 1) {
      setStepIdx((i) => i + 1);
    }
  }

  function retakeReview() {
    if (reviewShot) {
      URL.revokeObjectURL(reviewShot.previewUrl);
      setReviewShot(null);
    }
  }

  async function uploadAndSendAll() {
    const allShots = reviewShot
      ? [
          ...queuedShots.filter(
            (s) => mode !== "guided" || s.angle !== reviewShot.angle,
          ),
          reviewShot,
        ]
      : queuedShots;

    if (allShots.length === 0 || uploading) return;
    setUploading(true);
    try {
      const uploaded: UploadedChatPhoto[] = [];
      for (const shot of allShots) {
        const form = new FormData();
        const filename = `syc-${shot.angle.toLowerCase()}-${Date.now()}.jpg`;
        form.append("file", shot.blob, filename);

        const res = await apiRequest<{ id: string; dentalAngle: DentalAngle }>(
          `/api/v1/patients/me/medical-files?dentalAngle=${encodeURIComponent(
            shot.angle,
          )}&shareWithConsultant=${shareWithConsultant ? "true" : "false"}`,
          {
            method: "POST",
            body: form,
          },
        );
        uploaded.push({
          fileId: res.id,
          angle: res.dentalAngle,
          previewUrl: shot.previewUrl,
        });
      }

      stopStream();
      await onPhotosUploaded(uploaded);
      setQueuedShots([]);
      setReviewShot(null);
      setStepIdx(0);
      onClose();
    } catch (err) {
      pushToast(
        err instanceof ApiError
          ? err.detail
          : "Unable to send photo right now.",
        "error",
      );
    } finally {
      setUploading(false);
    }
  }

  if (!open) return null;

  const totalPendingCount =
    queuedShots.filter(
      (s) => !reviewShot || mode !== "guided" || s.angle !== reviewShot.angle,
    ).length + (reviewShot ? 1 : 0);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="SelectYourClinic secure camera"
      data-testid="chat-camera-modal"
      className="fixed inset-0 z-50 h-dvh w-screen bg-[#0D1A14] text-[#F3ECE1] flex flex-col overflow-hidden select-none"
    >
      {/* Hidden gallery fallback input */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        onChange={handleGalleryPick}
        className="hidden"
      />

      {/* Full-bleed Viewfinder or Captured Review */}
      <div className="relative flex-1 w-full h-full overflow-hidden">
        {reviewShot ? (
          <img
            src={reviewShot.previewUrl}
            alt={getDentalAngleLabel(reviewShot.angle)}
            className="h-full w-full object-contain bg-[#0D1A14]"
          />
        ) : cameraState === "denied" || cameraState === "unsupported" ? (
          <div className="h-full w-full flex flex-col items-center justify-center px-6 text-center space-y-5">
            <div className="flex h-16 w-16 items-center justify-center rounded-full bg-[#1D3B2F] text-[#E89A73]">
              <Camera className="h-7 w-7" aria-hidden="true" />
            </div>
            <div className="space-y-2 max-w-sm">
              <h2 className="text-[20px] font-semibold text-[#F3ECE1]">
                {cameraState === "denied"
                  ? "Camera access denied"
                  : "Camera unavailable on this device"}
              </h2>
              <p className="text-[14px] text-[#F3ECE1]/80 leading-relaxed">
                You can allow camera access in your browser settings or pick a
                photo directly from your gallery. EXIF/GPS metadata is stripped
                automatically.
              </p>
            </div>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex min-h-[48px] items-center gap-2 rounded-full bg-[#C4693F] px-6 py-3 text-[15px] font-semibold text-[#FFFDF8] hover:bg-[#A4522C] transition cursor-pointer"
            >
              <ImagePlus className="h-4 w-4" aria-hidden="true" />
              Choose from gallery
            </button>
          </div>
        ) : (
          <>
            <video
              ref={videoRef}
              playsInline
              muted
              autoPlay
              data-testid="chat-camera-video"
              className={[
                "h-full w-full object-cover",
                facing === "user" ? "-scale-x-100" : "",
              ].join(" ")}
            />
            {mode === "guided" && currentStep && (
              <DentalOverlaySvg
                angle={currentStep.angle as GuidedDentalAngle}
                ready={isReady}
              />
            )}
            {shutterFlash && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-white/75 transition-opacity duration-100"
              />
            )}
          </>
        )}

        {/* Top Floating Controls (safe-top-pad) */}
        <div className="absolute inset-x-0 top-0 z-20 safe-top-pad bg-gradient-to-b from-[#0D1A14]/85 via-[#0D1A14]/45 to-transparent px-4 pt-3 pb-6 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={handleCloseClean}
              aria-label="Close camera"
              data-testid="chat-camera-close"
              className="flex h-10 w-10 items-center justify-center rounded-full bg-[#0D1A14]/65 text-[#F3ECE1] hover:bg-[#1D3B2F] transition cursor-pointer"
            >
              <X className="h-5 w-5" />
            </button>

            {/* Guided (6 views) vs Free Mode Toggle */}
            <div className="inline-flex rounded-full bg-[#0D1A14]/70 p-1 border border-[#F3ECE1]/15">
              <button
                type="button"
                onClick={() => {
                  setMode("guided");
                  setIsReady(false);
                }}
                data-testid="camera-mode-guided"
                className={[
                  "rounded-full px-3 py-1.5 text-[12px] font-semibold transition cursor-pointer",
                  mode === "guided"
                    ? "bg-[#F3ECE1] text-[#1D3B2F]"
                    : "text-[#F3ECE1]/80 hover:text-[#F3ECE1]",
                ].join(" ")}
              >
                Guided (6 views)
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode("free");
                  setIsReady(false);
                }}
                data-testid="camera-mode-free"
                className={[
                  "rounded-full px-3 py-1.5 text-[12px] font-semibold transition cursor-pointer",
                  mode === "free"
                    ? "bg-[#F3ECE1] text-[#1D3B2F]"
                    : "text-[#F3ECE1]/80 hover:text-[#F3ECE1]",
                ].join(" ")}
              >
                Free photo
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              {torchSupported && !reviewShot && (
                <button
                  type="button"
                  onClick={() => void toggleTorch()}
                  aria-label={torchOn ? "Turn off flash" : "Turn on flash"}
                  className="flex h-10 w-10 items-center justify-center rounded-full bg-[#0D1A14]/65 text-[#F3ECE1] hover:bg-[#1D3B2F] transition cursor-pointer"
                >
                  {torchOn ? (
                    <FlashlightOff className="h-4 w-4 text-[#E89A73]" />
                  ) : (
                    <Flashlight className="h-4 w-4" />
                  )}
                </button>
              )}
              {!reviewShot && cameraState === "live" && (
                <button
                  type="button"
                  onClick={handleSwitchCamera}
                  aria-label="Switch camera"
                  data-testid="chat-camera-switch"
                  className="flex h-10 w-10 items-center justify-center rounded-full bg-[#0D1A14]/65 text-[#F3ECE1] hover:bg-[#1D3B2F] transition cursor-pointer"
                >
                  <SwitchCamera className="h-5 w-5" />
                </button>
              )}
            </div>
          </div>

          {/* Concise Instruction + 1/6..6/6 Jump Pills */}
          {mode === "guided" && currentStep && (
            <div className="flex flex-col items-center gap-2">
              <p className="text-center text-[13px] font-medium text-[#F3ECE1] bg-[#0D1A14]/60 px-3.5 py-1 rounded-full">
                <span className="font-bold text-[#E89A73]">
                  {currentStep.stepNumber}/6 · {currentStep.shortLabel}
                </span>{" "}
                — {currentStep.instruction}
              </p>

              <div className="flex items-center gap-1.5 overflow-x-auto max-w-full pb-0.5">
                {DENTAL_CAPTURE_STEPS.map((s, idx) => {
                  const captured = queuedShots.some((q) => q.angle === s.angle);
                  const active = idx === stepIdx;
                  return (
                    <button
                      key={s.angle}
                      type="button"
                      onClick={() => {
                        if (!reviewShot) {
                          setStepIdx(idx);
                          setIsReady(false);
                        }
                      }}
                      data-testid={`camera-step-${s.angle}`}
                      className={[
                        "inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold transition cursor-pointer whitespace-nowrap",
                        active
                          ? "bg-[#C4693F] text-[#FFFDF8]"
                          : captured
                            ? "bg-[#34D399]/25 text-[#A7F3D0] border border-[#34D399]/50"
                            : "bg-[#0D1A14]/60 text-[#F3ECE1]/75 border border-[#F3ECE1]/15",
                      ].join(" ")}
                    >
                      {captured && <Check className="h-3 w-3" aria-hidden="true" />}
                      <span>{s.stepNumber}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Bottom Floating Controls (safe-bottom-pad) */}
        <div className="absolute inset-x-0 bottom-0 z-20 safe-bottom-pad bg-gradient-to-t from-[#0D1A14]/92 via-[#0D1A14]/65 to-transparent px-5 pt-8 pb-6 space-y-4">
          {/* Live Status Pill */}
          {!reviewShot && cameraState === "live" && (
            <div className="flex justify-center">
              <span
                data-testid="camera-status-pill"
                className={[
                  "inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-[13px] font-semibold transition-colors",
                  isReady
                    ? "bg-[#10B981] text-[#052E16]"
                    : "bg-[#0D1A14]/75 text-[#F3ECE1] border border-[#F3ECE1]/20",
                ].join(" ")}
              >
                <span
                  className={[
                    "h-2 w-2 rounded-full",
                    isReady ? "bg-[#052E16]" : "bg-[#C4693F]",
                  ].join(" ")}
                />
                {hint}
              </span>
            </div>
          )}

          {reviewShot ? (
            <div className="flex flex-wrap items-center justify-center gap-2.5 max-w-lg mx-auto">
              <button
                type="button"
                onClick={retakeReview}
                disabled={uploading}
                className="inline-flex min-h-[46px] items-center gap-2 rounded-full border border-[#F3ECE1]/30 bg-[#0D1A14]/75 px-4 py-2 text-[14px] font-semibold text-[#F3ECE1] hover:bg-[#1D3B2F] transition cursor-pointer"
              >
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
                Retake
              </button>

              {mode === "guided" && stepIdx < DENTAL_CAPTURE_STEPS.length - 1 && (
                <button
                  type="button"
                  onClick={acceptReviewAndNext}
                  disabled={uploading}
                  className="inline-flex min-h-[46px] items-center gap-2 rounded-full bg-[#F3ECE1] px-4 py-2 text-[14px] font-semibold text-[#1D3B2F] hover:bg-white transition cursor-pointer"
                >
                  Next photo
                </button>
              )}

              <button
                type="button"
                onClick={() => void uploadAndSendAll()}
                disabled={uploading}
                data-testid="camera-send-chat"
                className="inline-flex min-h-[46px] items-center gap-2 rounded-full bg-[#C4693F] px-5 py-2 text-[14px] font-bold text-[#FFFDF8] hover:bg-[#A4522C] transition cursor-pointer disabled:opacity-60"
              >
                <Send className="h-4 w-4" aria-hidden="true" />
                {uploading
                  ? "Sending securely…"
                  : `Send in chat (${totalPendingCount})`}
              </button>
            </div>
          ) : (
            <div className="flex items-center justify-between max-w-sm mx-auto">
              {/* Gallery Picker */}
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                aria-label="Choose from gallery"
                className="flex h-12 w-12 items-center justify-center rounded-full bg-[#0D1A14]/75 border border-[#F3ECE1]/20 text-[#F3ECE1] hover:bg-[#1D3B2F] transition cursor-pointer"
              >
                <ImagePlus className="h-5 w-5" />
              </button>

              {/* Center Shutter Button (NEVER disabled when live) */}
              <button
                type="button"
                onClick={captureFrame}
                disabled={cameraState !== "live"}
                aria-label="Take photo"
                data-testid="chat-camera-shutter"
                className={[
                  "relative flex h-[74px] w-[74px] items-center justify-center rounded-full border-4 transition-transform active:scale-95 cursor-pointer disabled:opacity-40",
                  isReady
                    ? "border-[#34D399] shadow-[0_0_0_6px_rgba(52,211,153,0.28)]"
                    : "border-[#F3ECE1]",
                ].join(" ")}
              >
                <span
                  className={[
                    "h-[58px] w-[58px] rounded-full transition-colors",
                    isReady ? "bg-[#34D399]" : "bg-[#F3ECE1]",
                  ].join(" ")}
                />
              </button>

              {/* Quick Send button if photos already queued */}
              {queuedShots.length > 0 ? (
                <button
                  type="button"
                  onClick={() => void uploadAndSendAll()}
                  disabled={uploading}
                  data-testid="camera-send-queued"
                  className="inline-flex h-12 items-center gap-1.5 rounded-full bg-[#C4693F] px-3.5 text-[13px] font-bold text-[#FFFDF8] hover:bg-[#A4522C] transition cursor-pointer"
                >
                  <Send className="h-4 w-4" aria-hidden="true" />
                  <span>{queuedShots.length}</span>
                </button>
              ) : (
                <div className="h-12 w-12" aria-hidden="true" />
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
