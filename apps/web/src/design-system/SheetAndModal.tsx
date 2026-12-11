"use client";

import React, { useEffect } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { X } from "lucide-react";

interface DialogBaseProps {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
}

export function BottomSheet({
  open,
  onClose,
  title,
  children,
}: DialogBaseProps) {
  const prefersReduced = useReducedMotion();

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center md:hidden"
          role="dialog"
          aria-modal="true"
          aria-label={title}
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 bg-[#10231B]/55"
          />
          <motion.div
            initial={{ y: prefersReduced ? 0 : "100%" }}
            animate={{ y: 0 }}
            exit={{ y: prefersReduced ? 0 : "100%" }}
            transition={{ type: "spring", stiffness: 360, damping: 34 }}
            drag="y"
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={{ top: 0, bottom: 0.45 }}
            onDragEnd={(_e, info) => {
              if (info.offset.y > 90 || info.velocity.y > 500) {
                onClose();
              }
            }}
            className="relative z-10 w-full max-h-[88dvh] overflow-y-auto rounded-t-3xl bg-[#FFFDF8] border-t border-[#1D3B2F]/15 px-5 pt-3 pb-8 safe-bottom-pad"
          >
            <div className="mx-auto mb-3 h-1.5 w-12 rounded-full bg-[#1D3B2F]/20" />
            <div className="flex items-center justify-between gap-4 pb-3 border-b border-[#1D3B2F]/10">
              <h2 className="text-[20px] font-semibold text-[#1D3B2F]">
                {title}
              </h2>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close panel"
                className="flex h-10 w-10 items-center justify-center rounded-full hover:bg-[#1D3B2F]/10 text-[#1D3B2F] cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="pt-4">{children}</div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}

export function Modal({ open, onClose, title, children }: DialogBaseProps) {
  const prefersReduced = useReducedMotion();

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={title}
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 bg-[#10231B]/55"
          />
          <motion.div
            initial={{
              scale: prefersReduced ? 1 : 0.97,
              y: prefersReduced ? 0 : 8,
            }}
            animate={{ scale: 1, y: 0 }}
            exit={{
              opacity: 0,
              scale: prefersReduced ? 1 : 0.97,
              y: prefersReduced ? 0 : 8,
            }}
            transition={{ duration: 0.14 }}
            className="relative z-10 w-full max-w-lg max-h-[88dvh] overflow-y-auto rounded-3xl bg-[#FFFDF8] border border-[#1D3B2F]/18 p-6 shadow-2xl"
          >
            <div className="flex items-center justify-between gap-4 pb-3 border-b border-[#1D3B2F]/10">
              <h2 className="text-[22px] font-semibold text-[#1D3B2F]">
                {title}
              </h2>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close modal"
                className="flex h-10 w-10 items-center justify-center rounded-full hover:bg-[#1D3B2F]/10 text-[#1D3B2F] cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="pt-4">{children}</div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
