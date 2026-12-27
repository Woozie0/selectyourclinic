import React from "react";

export type LogoSurfaceTone = "LIGHT" | "DARK";

export interface ClinicLogoProps {
  logoUrl: string | null | undefined;
  logoSurfaceTone: LogoSurfaceTone;
  clinicName: string;
  size?: "sm" | "md" | "lg";
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<ClinicLogoProps["size"]>, string> = {
  sm: "h-11 w-28 px-3 py-2 rounded-xl",
  md: "h-12 w-32 px-3 py-2 rounded-xl",
  lg: "h-14 w-36 px-3.5 py-2.5 rounded-2xl",
};

/**
 * Displays a verified partner clinic logo exclusively via <img> (never inline SVG DOM injection),
 * automatically choosing a harmonious LIGHT (#FFFFFF) or DARK (#1D3B2F) surface backdrop
 * and strictly preserving natural proportions (`object-contain`).
 */
export function ClinicLogo({
  logoUrl,
  logoSurfaceTone,
  clinicName,
  size = "md",
  className = "",
}: ClinicLogoProps) {
  const isDark = logoSurfaceTone === "DARK";
  const surfaceClass = isDark
    ? "bg-[#1D3B2F] border border-[#1D3B2F] text-[#F3ECE1]"
    : "bg-white border border-[#1D3B2F]/12 text-[#1D3B2F]";

  const initials = clinicName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");

  return (
    <div
      className={[
        "inline-flex items-center justify-center shrink-0 overflow-hidden select-none",
        SIZE_CLASSES[size],
        surfaceClass,
        className,
      ].join(" ")}
    >
      {logoUrl ? (
        <img
          src={
            logoUrl.startsWith("/public-media/") && !logoUrl.includes("?")
              ? `${logoUrl}?v=2`
              : logoUrl
          }
          alt={`${clinicName} logo`}
          loading="eager"
          decoding="async"
          className="max-h-full max-w-full w-auto h-auto object-contain"
        />
      ) : (
        <span className="text-[13px] font-bold tracking-wide">{initials}</span>
      )}
    </div>
  );
}
