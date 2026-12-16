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
  };
}

/**
 * Lightweight 100% on-device ROI analyzer (160x120px @ ~6 FPS, zero server calls).
 * Calibrated for real indoor lighting: evaluates 3 realistic criteria
 * (luminosity, stability, sharpness) without ever blocking manual shutter capture.
 */
export function analyzeDentalFrame(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  step: DentalShotStep | null,
  previousLuma: Uint8Array | null,
): { result: FrameQualityResult; currentLuma: Uint8Array } {
  const [rx, ry, rw, rh] = step ? step.roi : [0.15, 0.15, 0.7, 0.7];
  const x0 = Math.max(0, Math.floor(rx * width));
  const y0 = Math.max(0, Math.floor(ry * height));
  const w = Math.max(16, Math.min(width - x0, Math.floor(rw * width)));
  const h = Math.max(16, Math.min(height - y0, Math.floor(rh * height)));

  const img = ctx.getImageData(x0, y0, w, h).data;
  const count = w * h;
  const luma = new Uint8Array(count);

  let lumaSum = 0;
  let clippedCount = 0;

  for (let i = 0; i < count; i++) {
    const idx = i * 4;
    const r = img[idx]!;
    const g = img[idx + 1]!;
    const b = img[idx + 2]!;
    const y = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
    luma[i] = y;
    lumaSum += y;
    if (y >= 250) clippedCount += 1;
  }

  const meanLuma = lumaSum / count;
  const clippedRatio = clippedCount / count;

  // Laplacian variance (focus / contrast sharpness)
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
    motionDelta = 12; // Wait at least one settled frame
  }

  const lightingOk = meanLuma >= 40 && meanLuma <= 240 && clippedRatio < 0.35;
  const sharpnessOk = sharpnessScore >= 12;
  const stabilityOk = motionDelta <= 10.0;
  const allPassed = lightingOk && sharpnessOk && stabilityOk;

  let hint = "Perfect — tap to capture";
  if (meanLuma < 40) {
    hint = "Move toward soft, even light";
  } else if (meanLuma > 240 || clippedRatio >= 0.35) {
    hint = "Reduce direct glare";
  } else if (!stabilityOk) {
    hint = "Hold your phone steady";
  } else if (!sharpnessOk) {
    hint = "Keep the frame in focus";
  }

  return {
    currentLuma: luma,
    result: {
      lightingOk,
      sharpnessOk,
      stabilityOk,
      framingOk: allPassed,
      allPassed,
      hint,
      metrics: {
        meanLuma,
        clippedRatio,
        sharpnessScore,
        motionDelta,
      },
    },
  };
}
