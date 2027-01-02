import React from "react";

export type LogoSurfaceTone = "LIGHT" | "DARK";

export interface ClinicLogoProps {
  logoUrl: string | null | undefined;
  logoSurfaceTone: LogoSurfaceTone;
  clinicName: string;
  size?: "sm" | "md" | "lg";
  variant?: "boxed" | "bare";
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<ClinicLogoProps["size"]>, string> = {
  sm: "h-10 w-24 px-2.5 py-1.5 rounded-xl",
  md: "h-11 w-28 px-3 py-2 rounded-xl",
  lg: "h-14 w-36 px-3.5 py-2.5 rounded-2xl",
};

/**
 * Displays a verified partner clinic logo exclusively via <img> (never inline SVG DOM injection),
 * preserving natural proportions (`object-contain`).
 */
export function ClinicLogo({
  logoUrl,
  logoSurfaceTone,
  clinicName,
  size = "md",
  variant = "boxed",
  className = "",
}: ClinicLogoProps) {
  const isDark = logoSurfaceTone === "DARK";
  const initials = clinicName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");

  const resolvedSrc = logoUrl
    ? logoUrl.startsWith("/public-media/") && !logoUrl.includes("?")
      ? `${logoUrl}?v=2`
      : logoUrl
    : null;

  if (variant === "bare") {
    return (
      <div
        className={[
          "inline-flex items-center justify-center shrink-0 select-none h-8",
          isDark ? "rounded-md bg-[#1D3B2F]/90 px-2.5 py-1" : "px-1",
          className,
        ].join(" ")}
      >
        {resolvedSrc ? (
          <img
            src={resolvedSrc}
            alt={`${clinicName} logo`}
            loading="eager"
            decoding="async"
            className="h-6 sm:h-7 max-w-[120px] w-auto object-contain opacity-85 hover:opacity-100 transition-opacity"
          />
        ) : (
          <span className="text-[13px] font-semibold tracking-wide text-[#1D3B2F]">
            {initials}
          </span>
        )}
      </div>
    );
  }

  const surfaceClass = isDark
    ? "bg-[#1D3B2F] border border-[#1D3B2F] text-[#F3ECE1]"
    : "bg-white border border-[#1D3B2F]/10 text-[#1D3B2F]";

  return (
    <div
      className={[
        "inline-flex items-center justify-center shrink-0 overflow-hidden select-none",
        SIZE_CLASSES[size],
        surfaceClass,
        className,
      ].join(" ")}
    >
      {resolvedSrc ? (
        <img
          src={resolvedSrc}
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
