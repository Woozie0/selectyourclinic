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
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import type { DentalAngle } from "@syc/shared-types";
import { ApiError, apiRequest } from "@/lib/api-client";
import { useVoiceGuidance } from "@/lib/use-voice-guidance";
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
const READY_HOLD_MS = 140;
const MAX_UPLOAD_DIMENSION = 1600;
const UPLOAD_JPEG_QUALITY = 0.84;

type NativeFaceDetector = {
  detect: (
    source: HTMLCanvasElement,
  ) => Promise<Array<{ boundingBox: DOMRectReadOnly }>>;
};

function createNativeFaceDetector(): NativeFaceDetector | null {
  if (typeof window === "undefined") return null;
  const Ctor = (
    window as unknown as {
      FaceDetector?: new (opts?: {
        fastMode?: boolean;
        maxDetectedFaces?: number;
      }) => NativeFaceDetector;
    }
  ).FaceDetector;
  if (typeof Ctor !== "function") return null;
  try {
    return new Ctor({ fastMode: true, maxDetectedFaces: 1 });
  } catch {
    return null;
  }
}

async function compressPhotoBlob(blob: Blob): Promise<Blob> {
  if (typeof window === "undefined") return blob;
  // Skip tiny JPEGs already under 350 KB
  if (blob.type === "image/jpeg" && blob.size <= 350 * 1024) {
    return blob;
  }
  try {
    const objectUrl = URL.createObjectURL(blob);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error("decode_failed"));
        el.src = objectUrl;
      });
      const longest = Math.max(img.naturalWidth, img.naturalHeight);
      const scale =
        longest > MAX_UPLOAD_DIMENSION ? MAX_UPLOAD_DIMENSION / longest : 1;
      const targetW = Math.max(1, Math.round(img.naturalWidth * scale));
      const targetH = Math.max(1, Math.round(img.naturalHeight * scale));

      const canvas = document.createElement("canvas");
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext("2d");
      if (!ctx) return blob;
      ctx.drawImage(img, 0, 0, targetW, targetH);

      const compressed = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/jpeg", UPLOAD_JPEG_QUALITY),
      );
      return compressed && compressed.size > 0 ? compressed : blob;
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch {
    return blob;
  }
}

export function ChatCameraModal({
  open,
  onClose,
  shareWithConsultant = false,
  onPhotosUploaded,
}: ChatCameraModalProps) {
  const { pushToast } = useToast();
  const voice = useVoiceGuidance("en");

  const [mode, setMode] = useState<CameraMode>("guided");
  const [stepIdx, setStepIdx] = useState(0);
  // Always open on front camera ("user") by default; user can flip if needed
  const [facing, setFacing] = useState<"user" | "environment">("user");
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
  const [uploadProgress, setUploadProgress] = useState<string | null>(null);
  const [uploadErrors, setUploadErrors] = useState<string[]>([]);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const streamGenRef = useRef(0);
  const analyzeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const prevLumaRef = useRef<Uint8Array | null>(null);
  const readySinceRef = useRef<number | null>(null);
  const lastVibrateAtRef = useRef<number>(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const faceDetectorRef = useRef<NativeFaceDetector | null | undefined>(
    undefined,
  );
  const nativeFaceOkRef = useRef<boolean | null>(null);
  const faceDetectBusyRef = useRef(false);
  const uploadingRef = useRef(false);
  uploadingRef.current = uploading;

  const currentStep =
    mode === "guided" ? DENTAL_CAPTURE_STEPS[stepIdx]! : null;
  const activeAngle: DentalAngle = currentStep ? currentStep.angle : "GENERAL";

  // Read each guided dental capture step's instruction aloud when entering the step
  useEffect(() => {
    if (!open || reviewShot || mode !== "guided" || !currentStep) {
      if (!open) voice.stop();
      return;
    }
    voice.speak(`${currentStep.shortLabel}. ${currentStep.instruction}`);
  }, [open, reviewShot, mode, currentStep, voice]);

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

  // Persistent camera stream lifecycle: acquire ONCE per session (or explicit flip),
  // keep alive across all 6 steps and photo reviews, stop ONLY on exit / tab hide.
  useEffect(() => {
    if (!open) {
      stopStream();
      return;
    }

    void startStream(facing);

    const onVisibility = () => {
      if (document.hidden) {
        stopStream();
      }
    };
    const onPageHide = () => {
      stopStream();
    };

    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onPageHide);

    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
      stopStream();
    };
  }, [open, facing, startStream, stopStream]);

  // Separate Escape-key handler so uploading state never restarts the camera stream
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !uploadingRef.current) {
        stopStream();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, stopStream, onClose]);

  // Ensure live video resumes cleanly when returning from photo review (no getUserMedia re-prompt)
  useEffect(() => {
    if (!open || reviewShot) return;
    const video = videoRef.current;
    const stream = streamRef.current;
    if (video && stream) {
      if (video.srcObject !== stream) {
        video.srcObject = stream;
      }
      if (video.paused) {
        void video.play().catch(() => {});
      }
    }
  }, [open, reviewShot]);

  // Lightweight 160x120 @ ~8 FPS on-device analyzer + optional native FaceDetector + haptic vibration
  useEffect(() => {
    if (!open || cameraState !== "live" || reviewShot) return;

    if (!analyzeCanvasRef.current) {
      const c = document.createElement("canvas");
      c.width = 160;
      c.height = 120;
      analyzeCanvasRef.current = c;
    }
    if (faceDetectorRef.current === undefined) {
      faceDetectorRef.current = createNativeFaceDetector();
    }
    const canvas = analyzeCanvasRef.current;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return;

    // Reset previous luma & face status cleanly on step switch
    prevLumaRef.current = null;
    readySinceRef.current = null;
    nativeFaceOkRef.current = null;

    const timer = window.setInterval(() => {
      const video = videoRef.current;
      if (!video || video.readyState < 2 || video.videoWidth === 0) return;

      ctx.drawImage(video, 0, 0, 160, 120);

      // Run native FaceDetector asynchronously on Front Smile when supported by the browser
      const detector = faceDetectorRef.current;
      if (
        detector &&
        (!currentStep || currentStep.angle === "FRONT_SMILE") &&
        !faceDetectBusyRef.current
      ) {
        faceDetectBusyRef.current = true;
        void detector
          .detect(canvas)
          .then((faces) => {
            const aligned = faces.some((f) => {
              const b = f.boundingBox;
              const cx = (b.x + b.width / 2) / 160;
              const cy = (b.y + b.height / 2) / 120;
              return (
                b.width >= 26 &&
                b.height >= 26 &&
                cx >= 0.22 &&
                cx <= 0.78 &&
                cy >= 0.18 &&
                cy <= 0.82
              );
            });
            nativeFaceOkRef.current = aligned;
          })
          .catch(() => {
            nativeFaceOkRef.current = null;
          })
          .finally(() => {
            faceDetectBusyRef.current = false;
          });
      }

      const { result, currentLuma } = analyzeDentalFrame(
        ctx,
        160,
        120,
        currentStep,
        prevLumaRef.current,
        nativeFaceOkRef.current,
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
    }, 120); // ~8 FPS for responsive alignment lock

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
    voice.stop();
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
    const longest = Math.max(video.videoWidth, video.videoHeight);
    const scale =
      longest > MAX_UPLOAD_DIMENSION ? MAX_UPLOAD_DIMENSION / longest : 1;
    captureCanvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    captureCanvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const ctx = captureCanvas.getContext("2d");
    if (!ctx) return;

    // Capture true un-mirrored clinical orientation at bounded resolution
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
      UPLOAD_JPEG_QUALITY,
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

  async function uploadSingleShotWithRetry(
    shot: QueuedPhoto,
  ): Promise<UploadedChatPhoto> {
    const optimizedBlob = await compressPhotoBlob(shot.blob);
    let lastErr: unknown = null;

    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const form = new FormData();
        const filename = `syc-${shot.angle.toLowerCase()}-${Date.now()}.jpg`;
        form.append("file", optimizedBlob, filename);

        const res = await apiRequest<{ id: string; dentalAngle: DentalAngle }>(
          `/api/v1/patients/me/medical-files?dentalAngle=${encodeURIComponent(
            shot.angle,
          )}&shareWithConsultant=${shareWithConsultant ? "true" : "false"}`,
          {
            method: "POST",
            body: form,
          },
        );
        return {
          fileId: res.id,
          angle: res.dentalAngle,
          previewUrl: shot.previewUrl,
        };
      } catch (err) {
        lastErr = err;
        // Only retry on transient network or 5xx errors
        const isTransient =
          !(err instanceof ApiError) || err.status >= 500 || err.status === 429;
        if (!isTransient || attempt === 1) {
          throw err;
        }
        await new Promise((r) => setTimeout(r, 450));
      }
    }

    throw lastErr;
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
    setUploadErrors([]);

    const uploaded: UploadedChatPhoto[] = [];
    const failedShots: QueuedPhoto[] = [];
    const errors: string[] = [];

    try {
      for (let i = 0; i < allShots.length; i++) {
        const shot = allShots[i]!;
        const label = getDentalAngleLabel(shot.angle);
        setUploadProgress(`Uploading ${i + 1} of ${allShots.length} (${label})…`);
        try {
          const result = await uploadSingleShotWithRetry(shot);
          uploaded.push(result);
        } catch (err) {
          failedShots.push(shot);
          const reason =
            err instanceof ApiError
              ? err.status === 413 || err.code === "FILE_TOO_LARGE"
                ? "File is too large (max 10 MB)"
                : err.status === 429
                  ? "Too many uploads in a moment — please tap Send again"
                  : err.status >= 500
                    ? "Server busy — tap Send to retry this photo"
                    : err.detail
              : "Network error — tap Send to retry";
          errors.push(`${label}: ${reason}`);
        }
      }

      if (uploaded.length > 0) {
        setUploadProgress("Attaching photos to chat…");
        await onPhotosUploaded(uploaded);
      }

      if (failedShots.length === 0) {
        stopStream();
        setQueuedShots([]);
        setReviewShot(null);
        setStepIdx(0);
        setUploadErrors([]);
        onClose();
      } else {
        // Keep only the failed shots in queue so retrying never duplicates already-sent photos
        setQueuedShots(failedShots);
        setReviewShot(null);
        setUploadErrors(errors);
        pushToast(
          uploaded.length > 0
            ? `${uploaded.length} photo(s) sent; ${failedShots.length} failed — tap Send to retry.`
            : errors[0] ?? "Could not upload photo. Please try again.",
          "error",
        );
      }
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.detail
          : "Unable to attach photos to chat right now.";
      setUploadErrors([msg]);
      pushToast(msg, "error");
    } finally {
      setUploadProgress(null);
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

      {/* Full-bleed Viewfinder (stays mounted so stream stays alive across all 6 steps) */}
      <div className="relative flex-1 w-full h-full overflow-hidden">
        {cameraState === "denied" || cameraState === "unsupported" ? (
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
                reviewShot ? "invisible" : "",
              ].join(" ")}
            />
            {!reviewShot && mode === "guided" && currentStep && (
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

        {reviewShot && (
          <img
            src={reviewShot.previewUrl}
            alt={getDentalAngleLabel(reviewShot.angle)}
            className="absolute inset-0 z-10 h-full w-full object-contain bg-[#0D1A14]"
          />
        )}

        {/* Top Floating Controls: Minimal 6-segment bar + [X] / 1-line instruction / [Speaker, Torch, Flip] */}
        <div className="absolute inset-x-0 top-0 z-20 safe-top-pad bg-gradient-to-b from-[#0D1A14]/85 via-[#0D1A14]/45 to-transparent px-4 pt-3 pb-6 space-y-2.5">
          {mode === "guided" && (
            <div
              className="grid grid-cols-6 gap-1.5"
              role="tablist"
              aria-label="Dental photo steps"
            >
              {DENTAL_CAPTURE_STEPS.map((s, idx) => {
                const captured = queuedShots.some((q) => q.angle === s.angle);
                const active = idx === stepIdx;
                return (
                  <button
                    key={s.angle}
                    type="button"
                    aria-label={`Step ${s.stepNumber}: ${s.shortLabel}`}
                    data-testid={`camera-step-${s.angle}`}
                    onClick={() => {
                      if (!reviewShot) {
                        setStepIdx(idx);
                        setIsReady(false);
                      }
                    }}
                    className="py-1 cursor-pointer group"
                  >
                    <span
                      className={[
                        "block h-1 w-full rounded-full transition-colors duration-[250ms]",
                        active
                          ? "bg-[#F3ECE1]"
                          : captured
                            ? "bg-[#2E7D5B]"
                            : "bg-[#F3ECE1]/25 group-hover:bg-[#F3ECE1]/45",
                      ].join(" ")}
                    />
                  </button>
                );
              })}
            </div>
          )}

          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={handleCloseClean}
              aria-label="Close camera"
              data-testid="chat-camera-close"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#0D1A14]/55 text-[#F3ECE1] hover:bg-[#1D3B2F] transition cursor-pointer"
            >
              <X className="h-5 w-5" />
            </button>

            <p className="flex-1 min-w-0 text-center text-[13px] font-medium text-[#F3ECE1] leading-snug px-1 line-clamp-2">
              {mode === "guided" && currentStep ? (
                <>
                  <span className="font-semibold text-[#E89A73]">
                    {currentStep.stepNumber}/6 {currentStep.shortLabel}
                  </span>{" "}
                  · {currentStep.instruction}
                </>
              ) : (
                "Free photo"
              )}
            </p>

            <div className="flex items-center gap-1.5 shrink-0">
              {voice.supported && (
                <button
                  type="button"
                  onClick={() =>
                    voice.toggle(
                      mode === "guided" && currentStep
                        ? `${currentStep.shortLabel}. ${currentStep.instruction}`
                        : "Voice guidance enabled.",
                    )
                  }
                  aria-label={
                    voice.enabled
                      ? "Mute voice guidance"
                      : "Enable voice guidance"
                  }
                  title={
                    voice.enabled ? "Voice guidance on" : "Voice guidance off"
                  }
                  data-testid="chat-camera-voice-toggle"
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-[#0D1A14]/55 text-[#F3ECE1] hover:bg-[#1D3B2F] transition cursor-pointer"
                >
                  {voice.enabled ? (
                    <Volume2 className="h-4 w-4 text-[#E89A73]" />
                  ) : (
                    <VolumeX className="h-4 w-4 text-[#F3ECE1]/70" />
                  )}
                </button>
              )}
              {torchSupported && !reviewShot && (
                <button
                  type="button"
                  onClick={() => void toggleTorch()}
                  aria-label={torchOn ? "Turn off flash" : "Turn on flash"}
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-[#0D1A14]/55 text-[#F3ECE1] hover:bg-[#1D3B2F] transition cursor-pointer"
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
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-[#0D1A14]/55 text-[#F3ECE1] hover:bg-[#1D3B2F] transition cursor-pointer"
                >
                  <SwitchCamera className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Bottom Floating Controls (safe-bottom-pad) */}
        <div className="absolute inset-x-0 bottom-0 z-20 safe-bottom-pad bg-gradient-to-t from-[#0D1A14]/92 via-[#0D1A14]/65 to-transparent px-5 pt-8 pb-6 space-y-3.5">
          {uploadErrors.length > 0 && (
            <div
              role="alert"
              className="mx-auto max-w-md rounded-2xl border border-[#F5DDD1]/30 bg-[#8C2D19]/90 px-3.5 py-2.5 text-[12.5px] text-[#FFFDF8] space-y-1"
            >
              {uploadErrors.map((msg, idx) => (
                <p key={idx}>{msg}</p>
              ))}
            </div>
          )}

          {uploadProgress && (
            <div className="flex justify-center">
              <span className="inline-flex items-center gap-2 rounded-full bg-[#1D3B2F] px-3.5 py-1.5 text-[13px] font-semibold text-[#F3ECE1] border border-[#F3ECE1]/20">
                {uploadProgress}
              </span>
            </div>
          )}

          {/* Subtle Status Indicator + Guided/Free Text Switch above shutter */}
          {!reviewShot && cameraState === "live" && (
            <div className="flex flex-col items-center gap-2">
              <span
                data-testid="camera-status-pill"
                className={[
                  "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12.5px] font-semibold transition-colors duration-[250ms]",
                  isReady
                    ? "bg-[#2E7D5B] text-[#F3ECE1]"
                    : "bg-[#0D1A14]/65 text-[#F3ECE1]/90",
                ].join(" ")}
              >
                <span
                  className={[
                    "h-1.5 w-1.5 rounded-full transition-colors duration-[250ms]",
                    isReady ? "bg-[#F3ECE1]" : "bg-[#C4693F]",
                  ].join(" ")}
                />
                {hint}
              </span>

              <div className="inline-flex items-center gap-4 text-[12px] font-semibold tracking-wide uppercase">
                <button
                  type="button"
                  onClick={() => {
                    setMode("guided");
                    setIsReady(false);
                  }}
                  data-testid="camera-mode-guided"
                  className={[
                    "transition-colors cursor-pointer",
                    mode === "guided"
                      ? "text-[#E89A73]"
                      : "text-[#F3ECE1]/55 hover:text-[#F3ECE1]/85",
                  ].join(" ")}
                >
                  Guided
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode("free");
                    setIsReady(false);
                  }}
                  data-testid="camera-mode-free"
                  className={[
                    "transition-colors cursor-pointer",
                    mode === "free"
                      ? "text-[#E89A73]"
                      : "text-[#F3ECE1]/55 hover:text-[#F3ECE1]/85",
                  ].join(" ")}
                >
                  Free
                </button>
              </div>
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
                  ? (uploadProgress ?? "Sending securely…")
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
                  "relative flex h-[72px] w-[72px] items-center justify-center rounded-full border-4 transition-all duration-[250ms] active:scale-95 cursor-pointer disabled:opacity-40",
                  isReady
                    ? "border-[#2E7D5B] shadow-[0_0_0_6px_rgba(46,125,91,0.28)]"
                    : "border-[#F3ECE1]",
                ].join(" ")}
              >
                <span
                  className={[
                    "h-[56px] w-[56px] rounded-full transition-colors duration-[250ms]",
                    isReady ? "bg-[#2E7D5B]" : "bg-[#F3ECE1]",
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
