/**
 * Resolves a public bucket objectKey (`syc-public-media`) into a same-origin URL
 * proxied by Next.js (`/public-media/*` -> MinIO / S3 public bucket).
 */
export function resolvePublicMediaUrl(
  objectKey: string | null | undefined,
): string | null {
  if (!objectKey) return null;
  const normalized = objectKey.replace(/^\/+/, "");
  return normalized ? `/public-media/${normalized}` : null;
}
