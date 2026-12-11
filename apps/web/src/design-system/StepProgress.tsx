"use client";

import React from "react";
import { motion, useReducedMotion } from "framer-motion";

export interface StepProgressProps {
  currentStep: number; // 1-indexed
  totalSteps?: number;
  label?: string;
}

/**
 * Brand signature 4-dot progress bar ("The Dot at Work", Brand Guidelines p. 16):
 * Completed = Evergreen (#1D3B2F), Active = Terracotta (#C4693F), Upcoming = Outlined Evergreen.
 */
export function StepProgress({
  currentStep,
  totalSteps = 4,
  label,
}: StepProgressProps) {
  const prefersReduced = useReducedMotion();

  return (
    <div
      className="flex items-center gap-3"
      role="progressbar"
      aria-valuenow={currentStep}
      aria-valuemin={1}
      aria-valuemax={totalSteps}
      aria-label={label ?? `Step ${currentStep} of ${totalSteps}`}
    >
      <div className="flex items-center gap-2">
        {Array.from({ length: totalSteps }, (_, idx) => {
          const stepNumber = idx + 1;
          const isCompleted = stepNumber < currentStep;
          const isActive = stepNumber === currentStep;

          return (
            <motion.span
              key={stepNumber}
              initial={false}
              animate={{
                scale: isActive && !prefersReduced ? 1.2 : 1,
              }}
              transition={{ type: "spring", stiffness: 420, damping: 28 }}
              className={[
                "inline-block h-3 w-3 rounded-full transition-colors duration-200",
                isActive
                  ? "bg-[#C4693F]"
                  : isCompleted
                    ? "bg-[#1D3B2F]"
                    : "border-[1.5px] border-[#1D3B2F] bg-transparent",
              ].join(" ")}
            />
          );
        })}
      </div>
      <span className="text-[14px] font-medium text-[#3F594E]">
        {label ?? `Step ${currentStep} of ${totalSteps}`}
      </span>
    </div>
  );
}
