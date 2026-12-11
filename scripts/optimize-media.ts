import { execFile } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import sharp from "sharp";
import { getEnv } from "../apps/api/src/config/env.js";
import { S3CompatibleStorageProvider } from "../apps/api/src/storage/storage-provider.js";

const execFileAsync = promisify(execFile);

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, "..");
const SOURCE_DIR = resolve(REPO_ROOT, "SYC-Essentials/04 Videos");
const OUT_DIR = resolve(REPO_ROOT, "infra/media-dist");
const LOGOS_OUT_DIR = resolve(OUT_DIR, "clinic-logos");

export type LogoSurfaceTone = "LIGHT" | "DARK";

function resolveFfmpegBin(): string {
  const candidates = ["/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg", "ffmpeg"];
  for (const bin of candidates) {
    if (bin === "ffmpeg" || existsSync(bin)) {
      return bin;
    }
  }
  return "ffmpeg";
}

interface VideoJob {
  id: string;
  inputFile: string;
  scaleFilter: string;
  posterTime: string;
}

const VIDEO_JOBS: VideoJob[] = [
  {
    id: "logo-animation",
    inputFile: "Logo Animation.mp4",
    scaleFilter: "scale=720:720:flags=lanczos",
    posterTime: "00:00:00.200",
  },
  {
    id: "marketing-video",
    inputFile: "Marketing Video.mp4",
    scaleFilter: "scale=540:960:flags=lanczos",
    posterTime: "00:00:02.500",
  },
];

interface SpriteLogoSpec {
  slug: string;
  clinicName: string;
  row: number;
  col: number;
  expectedTone: LogoSurfaceTone;
}

// 12 complete, unclipped clinic partner logos inspected from ~/Desktop/clinic logos.jpeg
// (Tile row=1,col=4 "Tgro..." is visibly truncated inside the original screenshot and excluded.)
const SPRITE_LOGO_SPECS: SpriteLogoSpec[] = [
  { slug: "dentakay", clinicName: "Dentakay", row: 0, col: 0, expectedTone: "DARK" },
  { slug: "natural-clinic", clinicName: "Natural Clinic", row: 0, col: 1, expectedTone: "LIGHT" },
  { slug: "international-plus", clinicName: "International Plus", row: 0, col: 2, expectedTone: "DARK" },
  { slug: "dentspa", clinicName: "DentSpa", row: 0, col: 3, expectedTone: "DARK" },
  { slug: "hospitadent", clinicName: "Hospitadent Dental Group", row: 0, col: 4, expectedTone: "LIGHT" },
  { slug: "dentistanbul", clinicName: "DentIstanbul", row: 0, col: 5, expectedTone: "LIGHT" },
  { slug: "dentaneva", clinicName: "Dentaneva Clinic", row: 0, col: 6, expectedTone: "DARK" },
  { slug: "dentavita", clinicName: "Dentavita Clinic", row: 0, col: 7, expectedTone: "DARK" },
  { slug: "dentica-international", clinicName: "Dentica International", row: 1, col: 3, expectedTone: "LIGHT" },
  { slug: "estetik-international", clinicName: "Estetik International", row: 1, col: 5, expectedTone: "DARK" },
  { slug: "acibadem", clinicName: "Acibadem Dental", row: 1, col: 6, expectedTone: "LIGHT" },
  { slug: "kristal-clinic", clinicName: "Kristal Clinic", row: 1, col: 7, expectedTone: "DARK" },
];

const SPRITE_COL_LEFTS = [163, 289, 416, 542, 668, 794, 921, 1047];
const SPRITE_ROW_TOPS = [109, 236];

/**
 * Computes whether a logo requires a DARK or LIGHT backing container
 * using relative ITU-R BT.709 luminance of opaque border/foreground pixels.
 */
async function detectLogoSurfaceTone(buffer: Buffer): Promise<LogoSurfaceTone> {
  const { data, info } = await sharp(buffer)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  let opaqueCount = 0;
  let lumSum = 0;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i]!;
    const g = data[i + 1]!;
    const b = data[i + 2]!;
    const a = data[i + 3]!;
    if (a < 32) continue;
    opaqueCount++;
    lumSum += 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }

  if (opaqueCount === 0) return "LIGHT";
  const avgLum = lumSum / opaqueCount;
  // Tiles with saturated dark backgrounds have low average luminance (< 155) -> DARK surface;
  // cutouts with dark text on white/transparent have bright luminance -> LIGHT surface.
  return avgLum < 155 ? "DARK" : "LIGHT";
}

/**
 * Snaps near-white JPEG compression artifacts on light logos to pure #FFFFFF
 * so they sit seamlessly inside LIGHT ClinicLogo containers without fringes.
 */
async function normalizeLightBackdrop(buffer: Buffer): Promise<Buffer> {
  const { data, info } = await sharp(buffer)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  for (let i = 0; i < data.length; i += 4) {
    const r = data[i]!;
    const g = data[i + 1]!;
    const b = data[i + 2]!;
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    if (r >= 242 && g >= 242 && b >= 242 && maxC - minC <= 12) {
      data[i] = 255;
      data[i + 1] = 255;
      data[i + 2] = 255;
      data[i + 3] = 255;
    }
  }

  return sharp(data, {
    raw: { width: info.width, height: info.height, channels: 4 },
  })
    .png()
    .toBuffer();
}

/**
 * Strict SVG sanitizer removing any script execution vectors before saving/uploading.
 */
export function sanitizeSvgMarkup(rawSvg: string): string {
  return rawSvg
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, "")
    .replace(/<foreignObject[\s\S]*?>[\s\S]*?<\/foreignObject>/gi, "")
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/(?:href|xlink:href)\s*=\s*(?:"(?:javascript:|https?:|\/\/)[^"]*"|'(?:javascript:|https?:|\/\/)[^']*')/gi, "");
}

async function runFfmpeg(bin: string, args: string[]) {
  await execFileAsync(bin, ["-y", ...args], { maxBuffer: 10 * 1024 * 1024 });
}

async function processClinicLogos(storage: S3CompatibleStorageProvider | null) {
  mkdirSync(LOGOS_OUT_DIR, { recursive: true });

  const desktopDir = resolve(homedir(), "Desktop");
  const folderCandidate = resolve(desktopDir, "clinic logos");
  const spriteCandidate = resolve(desktopDir, "clinic logos.jpeg");

  const inputs: Array<{
    slug: string;
    clinicName: string;
    expectedTone?: LogoSurfaceTone;
    sourceKind: "sprite" | "raster" | "svg";
    buffer?: Buffer;
    svgText?: string;
    sourceLabel: string;
  }> = [];

  if (existsSync(folderCandidate) && statSync(folderCandidate).isDirectory()) {
    const entries = readdirSync(folderCandidate).sort();
    for (const fileName of entries) {
      const fullPath = resolve(folderCandidate, fileName);
      const ext = extname(fileName).toLowerCase();
      const slug = basename(fileName, ext)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");
      if (!slug) continue;

      if (ext === ".svg") {
        inputs.push({
          slug,
          clinicName: slug.replace(/-/g, " "),
          sourceKind: "svg",
          svgText: sanitizeSvgMarkup(readFileSync(fullPath, "utf8")),
          sourceLabel: fileName,
        });
      } else if ([".png", ".jpg", ".jpeg", ".webp"].includes(ext)) {
        inputs.push({
          slug,
          clinicName: slug.replace(/-/g, " "),
          sourceKind: "raster",
          buffer: readFileSync(fullPath),
          sourceLabel: fileName,
        });
      }
    }
  } else if (existsSync(spriteCandidate)) {
    const srcBuf = readFileSync(spriteCandidate);
    for (const spec of SPRITE_LOGO_SPECS) {
      const left = SPRITE_COL_LEFTS[spec.col]! + 5;
      const top = SPRITE_ROW_TOPS[spec.row]! + 5;
      const extracted = await sharp(srcBuf)
        .extract({ left, top, width: 105, height: 104 })
        .png()
        .toBuffer();

      inputs.push({
        slug: spec.slug,
        clinicName: spec.clinicName,
        expectedTone: spec.expectedTone,
        sourceKind: "sprite",
        buffer: extracted,
        sourceLabel: `clinic logos.jpeg [${spec.row},${spec.col}]`,
      });
    }
  }

  const logoManifestEntries: Array<Record<string, unknown>> = [];

  for (const item of inputs) {
    if (item.sourceKind === "svg" && item.svgText) {
      const svgOut = resolve(LOGOS_OUT_DIR, `${item.slug}.svg`);
      writeFileSync(svgOut, item.svgText, "utf8");
      const uploadedKeys: string[] = [];
      if (storage && process.env.MEDIA_SKIP_UPLOAD !== "true") {
        const key = `clinics/logos/${item.slug}.svg`;
        await storage.putObject({
          bucketKind: "public",
          objectKey: key,
          body: Buffer.from(item.svgText, "utf8"),
          contentType: "image/svg+xml",
        });
        uploadedKeys.push(key);
      }
      logoManifestEntries.push({
        slug: item.slug,
        clinicName: item.clinicName,
        source: item.sourceLabel,
        logoSurfaceTone: item.expectedTone ?? "LIGHT",
        svg: { file: `clinic-logos/${item.slug}.svg`, bytes: Buffer.byteLength(item.svgText, "utf8") },
        publicBucketKeys: uploadedKeys,
      });
      continue;
    }

    if (!item.buffer) continue;

    // Detect luminance/tone prior to optional knockout
    const computedTone = item.expectedTone ?? (await detectLogoSurfaceTone(item.buffer));

    let working = item.buffer;
    if (computedTone === "LIGHT") {
      const trimmed = await sharp(working)
        .trim({ threshold: 18 })
        .png()
        .toBuffer();
      working = await normalizeLightBackdrop(trimmed);
    }

    // Proportional resize within 512px bounds (keep clean scale without blurry over-enlargement)
    const metaBefore = await sharp(working).metadata();
    const targetScale =
      item.sourceKind === "sprite"
        ? Math.min(256, Math.max((metaBefore.width ?? 105) * 2, (metaBefore.height ?? 104) * 2))
        : 512;

    const resizedPipeline = sharp(working).resize({
      width: targetScale,
      height: targetScale,
      fit: "inside",
      kernel: sharp.kernel.lanczos3,
      withoutEnlargement: item.sourceKind !== "sprite",
    });

    const webpOut = resolve(LOGOS_OUT_DIR, `${item.slug}.webp`);
    const pngOut = resolve(LOGOS_OUT_DIR, `${item.slug}.png`);

    await resizedPipeline.clone().webp({ quality: 92, alphaQuality: 100 }).toFile(webpOut);
    await resizedPipeline.clone().png({ compressionLevel: 9 }).toFile(pngOut);

    const webpBytes = statSync(webpOut).size;
    const pngBytes = statSync(pngOut).size;
    const finalMeta = await sharp(webpOut).metadata();

    const uploadedKeys: string[] = [];
    if (storage && process.env.MEDIA_SKIP_UPLOAD !== "true") {
      try {
        const webpKey = `clinics/logos/${item.slug}.webp`;
        const pngKey = `clinics/logos/${item.slug}.png`;
        await storage.putObject({
          bucketKind: "public",
          objectKey: webpKey,
          body: readFileSync(webpOut),
          contentType: "image/webp",
        });
        await storage.putObject({
          bucketKind: "public",
          objectKey: pngKey,
          body: readFileSync(pngOut),
          contentType: "image/png",
        });
        uploadedKeys.push(webpKey, pngKey);
      } catch (err) {
        console.warn(
          `[media:optimize] Optional MinIO upload skipped for logo ${item.slug}:`,
          err instanceof Error ? err.message : err,
        );
      }
    }

    logoManifestEntries.push({
      slug: item.slug,
      clinicName: item.clinicName,
      source: item.sourceLabel,
      logoSurfaceTone: computedTone,
      width: finalMeta.width ?? null,
      height: finalMeta.height ?? null,
      webp: { file: `clinic-logos/${item.slug}.webp`, bytes: webpBytes },
      png: { file: `clinic-logos/${item.slug}.png`, bytes: pngBytes },
      publicBucketKeys: uploadedKeys,
    });
  }

  return logoManifestEntries;
}

async function optimizeAll() {
  mkdirSync(OUT_DIR, { recursive: true });
  const ffmpegBin = resolveFfmpegBin();

  let storage: S3CompatibleStorageProvider | null = null;
  try {
    const env = getEnv();
    storage = new S3CompatibleStorageProvider(env);
  } catch {
    storage = null;
  }

  const manifestEntries: Array<Record<string, unknown>> = [];

  for (const job of VIDEO_JOBS) {
    const inputPath = resolve(SOURCE_DIR, job.inputFile);
    if (!existsSync(inputPath)) {
      throw new Error(`Missing source video: ${inputPath}`);
    }

    const originalBytes = statSync(inputPath).size;
    const mp4Out = resolve(OUT_DIR, `${job.id}.mp4`);
    const webmOut = resolve(OUT_DIR, `${job.id}.webm`);
    const posterOut = resolve(OUT_DIR, `${job.id}.poster.webp`);

    console.log(`[media:optimize] Processing ${job.inputFile} (${originalBytes} B)...`);

    await runFfmpeg(ffmpegBin, [
      "-i",
      inputPath,
      "-vf",
      job.scaleFilter,
      "-c:v",
      "libx264",
      "-profile:v",
      "main",
      "-pix_fmt",
      "yuv420p",
      "-crf",
      "28",
      "-preset",
      "slow",
      "-movflags",
      "+faststart",
      "-an",
      mp4Out,
    ]);

    await runFfmpeg(ffmpegBin, [
      "-i",
      inputPath,
      "-vf",
      job.scaleFilter,
      "-c:v",
      "libvpx-vp9",
      "-pix_fmt",
      "yuv420p",
      "-crf",
      "38",
      "-b:v",
      "0",
      "-deadline",
      "good",
      "-cpu-used",
      "4",
      "-row-mt",
      "1",
      "-an",
      webmOut,
    ]);

    const tmpPosterPng = resolve(OUT_DIR, `${job.id}.poster.tmp.png`);
    await runFfmpeg(ffmpegBin, [
      "-ss",
      job.posterTime,
      "-i",
      inputPath,
      "-vf",
      job.scaleFilter,
      "-frames:v",
      "1",
      tmpPosterPng,
    ]);
    await sharp(tmpPosterPng).webp({ quality: 80 }).toFile(posterOut);
    unlinkSync(tmpPosterPng);

    const mp4Bytes = statSync(mp4Out).size;
    const webmBytes = statSync(webmOut).size;
    const posterBytes = statSync(posterOut).size;

    const uploadedKeys: string[] = [];
    if (storage && process.env.MEDIA_SKIP_UPLOAD !== "true") {
      try {
        const uploads: Array<[string, string, string]> = [
          [`brand/${job.id}.mp4`, mp4Out, "video/mp4"],
          [`brand/${job.id}.webm`, webmOut, "video/webm"],
          [`brand/${job.id}.poster.webp`, posterOut, "image/webp"],
        ];
        for (const [objectKey, localPath, contentType] of uploads) {
          await storage.putObject({
            bucketKind: "public",
            objectKey,
            body: readFileSync(localPath),
            contentType,
          });
          uploadedKeys.push(objectKey);
        }
      } catch (err) {
        console.warn(
          `[media:optimize] Optional MinIO upload skipped for ${job.id}:`,
          err instanceof Error ? err.message : err,
        );
      }
    }

    manifestEntries.push({
      id: job.id,
      sourceFile: `SYC-Essentials/04 Videos/${job.inputFile}`,
      originalBytes,
      outputs: {
        mp4: {
          file: `${job.id}.mp4`,
          bytes: mp4Bytes,
          reductionPct: Number(
            (((originalBytes - mp4Bytes) / originalBytes) * 100).toFixed(1),
          ),
        },
        webm: {
          file: `${job.id}.webm`,
          bytes: webmBytes,
          reductionPct: Number(
            (((originalBytes - webmBytes) / originalBytes) * 100).toFixed(1),
          ),
        },
        posterWebp: {
          file: `${job.id}.poster.webp`,
          bytes: posterBytes,
        },
      },
      publicBucketKeys: uploadedKeys,
    });
  }

  console.log("[media:optimize] Processing verified partner clinic logos...");
  const clinicLogos = await processClinicLogos(storage);

  const manifestPath = resolve(OUT_DIR, "manifest.json");
  writeFileSync(
    manifestPath,
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        bucket: "syc-public-media",
        assets: manifestEntries,
        clinicLogos,
      },
      null,
      2,
    ),
  );

  console.log(`[media:optimize] Manifest written to ${manifestPath}`);
  console.log(
    JSON.stringify(
      { videos: manifestEntries.length, clinicLogos },
      null,
      2,
    ),
  );
}

optimizeAll().catch((err) => {
  console.error("[media:optimize] Failed:", err);
  process.exit(1);
});
