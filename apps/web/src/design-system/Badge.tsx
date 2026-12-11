import React from "react";
import { Award, CheckCircle2, Lock, ShieldCheck } from "lucide-react";

export type BadgeTone =
  | "verified"
  | "featured"
  | "aftercare"
  | "encrypted"
  | "neutral";

export function Badge({
  tone = "neutral",
  children,
  className = "",
}: {
  tone?: BadgeTone;
  children: React.ReactNode;
  className?: string;
}) {
  const styles: Record<BadgeTone, string> = {
    verified: "bg-[#DDE6DB] text-[#1D3B2F] border border-[#1D3B2F]/15",
    featured:
      "bg-[#FFFDF8] text-[#A4522C] border border-[#C4693F]/45",
    aftercare: "bg-[#DDE6DB]/75 text-[#1D3B2F] border border-[#1D3B2F]/12",
    encrypted: "bg-[#1D3B2F] text-[#F3ECE1] border border-transparent",
    neutral: "bg-[#F3ECE1] text-[#3F594E] border border-[#1D3B2F]/15",
  };

  const Icon =
    tone === "verified"
      ? ShieldCheck
      : tone === "featured"
        ? Award
        : tone === "aftercare"
          ? CheckCircle2
          : tone === "encrypted"
            ? Lock
            : null;

  return (
    <span
      className={[
        "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[13px] font-semibold leading-tight",
        styles[tone],
        className,
      ].join(" ")}
    >
      {Icon && <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
      <span>{children}</span>
    </span>
  );
}
