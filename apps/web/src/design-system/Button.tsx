"use client";

import React from "react";
import { Loader2 } from "lucide-react";

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "ghost" | "danger" | "terracotta";
  size?: "md" | "lg";
  loading?: boolean;
  fullWidth?: boolean;
}

const VARIANT_CLASSES: Record<NonNullable<ButtonProps["variant"]>, string> = {
  primary:
    "bg-[#1D3B2F] text-[#F3ECE1] hover:bg-[#152D23] active:scale-[0.99] border border-transparent",
  secondary:
    "bg-[#FFFDF8] text-[#1D3B2F] border border-[#1D3B2F]/35 hover:border-[#1D3B2F] hover:bg-[#DDE6DB]/35 active:scale-[0.99]",
  ghost:
    "bg-transparent text-[#1D3B2F] hover:bg-[#1D3B2F]/8 border border-transparent",
  terracotta:
    "bg-[#A4522C] text-[#FFFDF8] hover:bg-[#8E4423] active:scale-[0.99] border border-transparent",
  danger:
    "bg-[#8C2D19] text-[#FFFDF8] hover:bg-[#732312] active:scale-[0.99] border border-transparent",
};

const SIZE_CLASSES: Record<NonNullable<ButtonProps["size"]>, string> = {
  md: "min-h-[46px] px-5 py-2.5 text-[16px]",
  lg: "min-h-[58px] px-7 py-3.5 text-[18px]",
};

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  function Button(
    {
      variant = "primary",
      size = "lg",
      loading = false,
      fullWidth = false,
      disabled,
      className = "",
      children,
      type = "button",
      ...rest
    },
    ref,
  ) {
    const isDisabled = Boolean(disabled || loading);
    return (
      <button
        ref={ref}
        type={type}
        disabled={isDisabled}
        className={[
          "inline-flex items-center justify-center gap-2.5 rounded-full font-bold tracking-[-0.01em] transition-colors transition-transform duration-150 select-none cursor-pointer",
          "disabled:opacity-50 disabled:cursor-not-allowed disabled:active:scale-100",
          VARIANT_CLASSES[variant],
          SIZE_CLASSES[size],
          fullWidth ? "w-full" : "",
          className,
        ].join(" ")}
        {...rest}
      >
        {loading && <Loader2 className="h-4 w-4 animate-spin shrink-0" aria-hidden="true" />}
        <span>{children}</span>
      </button>
    );
  },
);
