import type { DentalShotStep } from "./protocol";

export interface FrameQualityResult {
  lightingOk: boolean;
  sharpnessOk: boolean;
  stabilityOk: boolean;
  framingOk: boolean;
  allPassed: boolean;
  hint: string;
  metrics: {
    meanLuma: number;
    clippedRatio: number;
    sharpnessScore: number;
    motionDelta: number;
    enamelContrast: number;
  };
}

/**
 * 100% on-device client-side ROI analyzer (~8 FPS, zero server calls).
 * Evaluates lighting, Laplacian focus/sharpness, frame-to-frame stability,
 * and dental contrast framing inside the active clinical guide ROI.
 */
export function analyzeDentalFrame(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  step: DentalShotStep,
  previousLuma: Uint8Array | null,
): { result: FrameQualityResult; currentLuma: Uint8Array } {
  const [rx, ry, rw, rh] = step.roi;
  const x0 = Math.max(0, Math.floor(rx * width));
  const y0 = Math.max(0, Math.floor(ry * height));
  const w = Math.max(16, Math.floor(rw * width));
  const h = Math.max(16, Math.floor(rh * height));

  const img = ctx.getImageData(x0, y0, w, h).data;
  const count = w * h;
  const luma = new Uint8Array(count);

  let lumaSum = 0;
  let clippedCount = 0;
  let brightEnamelCount = 0;
  let warmTissueCount = 0;

  for (let i = 0; i < count; i++) {
    const idx = i * 4;
    const r = img[idx]!;
    const g = img[idx + 1]!;
    const b = img[idx + 2]!;
    const y = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
    luma[i] = y;
    lumaSum += y;
    if (y >= 248) clippedCount += 1;

    // Bright neutral-warm enamel band (teeth) vs warm tissue/skin
    if (y >= 135 && Math.abs(r - g) < 38 && Math.abs(g - b) < 48) {
      brightEnamelCount += 1;
    } else if (r > g + 12 && r > b + 16 && y >= 55) {
      warmTissueCount += 1;
    }
  }

  const meanLuma = lumaSum / count;
  const clippedRatio = clippedCount / count;

  // Laplacian edge variance (focus / sharpness)
  let lapSum = 0;
  let lapSqSum = 0;
  let lapCount = 0;
  for (let y = 1; y < h - 1; y += 2) {
    const row = y * w;
    for (let x = 1; x < w - 1; x += 2) {
      const c = luma[row + x]!;
      const lap =
        luma[row - w + x]! +
        luma[row + w + x]! +
        luma[row + x - 1]! +
        luma[row + x + 1]! -
        4 * c;
      lapSum += lap;
      lapSqSum += lap * lap;
      lapCount += 1;
    }
  }
  const lapMean = lapCount > 0 ? lapSum / lapCount : 0;
  const sharpnessScore =
    lapCount > 0 ? Math.max(0, lapSqSum / lapCount - lapMean * lapMean) : 0;

  // Frame-to-frame motion delta
  let motionDelta = 0;
  if (previousLuma && previousLuma.length === count) {
    let diffSum = 0;
    for (let i = 0; i < count; i += 4) {
      diffSum += Math.abs(luma[i]! - previousLuma[i]!);
    }
    motionDelta = diffSum / (count / 4);
  } else {
    motionDelta = 12; // First frame not yet stable
  }

  const enamelRatio = brightEnamelCount / count;
  const tissueRatio = warmTissueCount / count;
  const enamelContrast = enamelRatio + tissueRatio * 0.5;

  const lightingOk = meanLuma >= 68 && meanLuma <= 228 && clippedRatio < 0.28;
  const sharpnessOk = sharpnessScore >= 42;
  const stabilityOk = motionDelta <= 7.5;
  const framingOk = enamelRatio >= 0.08 && enamelContrast >= 0.16;

  let hint = "Ready — tap to capture";
  if (meanLuma < 68) {
    hint = "Move toward even light";
  } else if (meanLuma > 228 || clippedRatio >= 0.28) {
    hint = "Reduce harsh glare";
  } else if (!framingOk) {
    hint = step.framingHint;
  } else if (!sharpnessOk) {
    hint = "Hold still to focus";
  } else if (!stabilityOk) {
    hint = "Hold steady";
  }

  return {
    currentLuma: luma,
    result: {
      lightingOk,
      sharpnessOk,
      stabilityOk,
      framingOk,
      allPassed: lightingOk && sharpnessOk && stabilityOk && framingOk,
      hint,
      metrics: {
        meanLuma,
        clippedRatio,
        sharpnessScore,
        motionDelta,
        enamelContrast,
      },
    },
  };
}
