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
    subjectConfidence: number;
  };
}

/**
 * Lightweight 100% on-device ROI analyzer (160x120px @ ~8 FPS, zero server calls).
 * Evaluates lighting, stability, sharpness, and real facial/oral anatomical presence
 * (YCbCr skin/oral chromaticity + enamel contrast + luminance variance) so blank walls
 * or flat objects do not trigger false-positive green alignment.
 */
export function analyzeDentalFrame(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  step: DentalShotStep | null,
  previousLuma: Uint8Array | null,
  nativeFaceDetected: boolean | null = null,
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
  let lumaSqSum = 0;
  let clippedCount = 0;
  let skinOrOralCount = 0;
  let brightEnamelCount = 0;
  let darkCavityCount = 0;

  for (let i = 0; i < count; i++) {
    const idx = i * 4;
    const r = img[idx]!;
    const g = img[idx + 1]!;
    const b = img[idx + 2]!;

    const y = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
    luma[i] = y;
    lumaSum += y;
    lumaSqSum += y * y;
    if (y >= 250) clippedCount += 1;

    // YCbCr chromaticity for human skin (all tones) and warm oral/lip tissue
    const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
    const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
    const isSkinTone =
      cb >= 77 && cb <= 127 && cr >= 133 && cr <= 176 && r > b + 6;
    const isOralTissue = cr >= 138 && r > g + 14 && r > b + 12;

    if (isSkinTone || isOralTissue) {
      skinOrOralCount += 1;
    }

    // Bright tooth/enamel pixels (near-neutral high luminance) vs oral shadow
    const chromaSpread = Math.max(r, g, b) - Math.min(r, g, b);
    if (y >= 135 && y <= 248 && chromaSpread <= 58) {
      brightEnamelCount += 1;
    } else if (y <= 85) {
      darkCavityCount += 1;
    }
  }

  const meanLuma = lumaSum / count;
  const lumaVariance = Math.max(0, lumaSqSum / count - meanLuma * meanLuma);
  const lumaStdDev = Math.sqrt(lumaVariance);
  const clippedRatio = clippedCount / count;
  const skinOrOralRatio = skinOrOralCount / count;
  const brightEnamelRatio = brightEnamelCount / count;
  const darkCavityRatio = darkCavityCount / count;

  // Laplacian variance (focus / edge sharpness)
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
    motionDelta = 6; // Settle quickly on first frame
  }

  const lightingOk = meanLuma >= 38 && meanLuma <= 240 && clippedRatio < 0.35;
  const sharpnessOk = sharpnessScore >= 14;
  const stabilityOk = motionDelta <= 12.0;

  // Subject / face & dental alignment confidence (rejects blank walls & flat objects)
  const isFrontSmile = !step || step.angle === "FRONT_SMILE";
  const hasRealStructure = lumaStdDev >= 16;
  const hasSkinOrOral = skinOrOralRatio >= (isFrontSmile ? 0.14 : 0.12);
  const hasDentalContrast =
    brightEnamelRatio >= 0.04 && (darkCavityRatio >= 0.04 || lumaStdDev >= 22);

  // If native FaceDetector ran on Front Smile, trust its positive/negative verdict
  const subjectDetected = isFrontSmile
    ? nativeFaceDetected !== null
      ? nativeFaceDetected && hasRealStructure
      : hasSkinOrOral && hasRealStructure && hasDentalContrast
    : hasSkinOrOral && hasRealStructure && hasDentalContrast;

  // Confidence score 0..1 for telemetry/debugging
  const subjectConfidence = Math.min(
    1,
    (hasSkinOrOral ? 0.4 : 0) +
      (hasRealStructure ? 0.3 : 0) +
      (hasDentalContrast ? 0.3 : 0),
  );

  const allPassed = lightingOk && sharpnessOk && stabilityOk && subjectDetected;

  let hint = "Perfect — tap to capture";
  if (meanLuma < 38) {
    hint = "Move toward soft, even light";
  } else if (meanLuma > 240 || clippedRatio >= 0.35) {
    hint = "Reduce direct glare";
  } else if (!subjectDetected) {
    hint = step ? step.framingHint : "Center your face and teeth in the guide";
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
      framingOk: subjectDetected,
      allPassed,
      hint,
      metrics: {
        meanLuma,
        clippedRatio,
        sharpnessScore,
        motionDelta,
        subjectConfidence,
      },
    },
  };
}
