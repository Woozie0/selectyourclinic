import React from "react";

export interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  surface?: "warm-white" | "soft-sage" | "evergreen" | "ivory";
  interactive?: boolean;
  selected?: boolean;
  bestFitBadge?: boolean;
}

const SURFACE_CLASSES: Record<NonNullable<CardProps["surface"]>, string> = {
  "warm-white": "bg-[#FFFDF8] text-[#1D3B2F]",
  "soft-sage": "bg-[#DDE6DB] text-[#1D3B2F]",
  evergreen: "bg-[#1D3B2F] text-[#F3ECE1]",
  ivory: "bg-[#F3ECE1] text-[#1D3B2F]",
};

export function Card({
  surface = "warm-white",
  interactive = false,
  selected = false,
  bestFitBadge = false,
  className = "",
  children,
  ...rest
}: CardProps) {
  return (
    <div
      className={[
        "relative rounded-2xl transition-colors duration-150",
        SURFACE_CLASSES[surface],
        selected
          ? "border-2 border-[#1D3B2F]"
          : surface === "evergreen"
            ? "border border-[#F3ECE1]/15"
            : "border border-[#1D3B2F]/14",
        interactive ? "hover:border-[#1D3B2F]/45" : "",
        className,
      ].join(" ")}
      {...rest}
    >
      {bestFitBadge && (
        <span
          className="absolute -top-2 -right-2 h-4 w-4 rounded-full bg-[#C4693F] ring-4 ring-[#F3ECE1]"
          aria-hidden="true"
        />
      )}
      {children}
    </div>
  );
}
