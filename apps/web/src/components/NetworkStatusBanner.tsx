"use client";

import React, { useEffect, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Wifi, WifiOff } from "lucide-react";

export function NetworkStatusBanner() {
  const reduced = useReducedMotion();
  const [isOffline, setIsOffline] = useState(false);
  const [backOnline, setBackOnline] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    setIsOffline(!window.navigator.onLine);

    let timer: ReturnType<typeof setTimeout> | null = null;

    const handleOffline = () => {
      if (timer) clearTimeout(timer);
      setBackOnline(false);
      setIsOffline(true);
    };

    const handleOnline = () => {
      setIsOffline(false);
      setBackOnline(true);
      timer = setTimeout(() => setBackOnline(false), 3200);
    };

    window.addEventListener("offline", handleOffline);
    window.addEventListener("online", handleOnline);
    return () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("online", handleOnline);
    };
  }, []);

  return (
    <AnimatePresence>
      {(isOffline || backOnline) && (
        <motion.div
          role="status"
          aria-live="polite"
          initial={reduced ? false : { opacity: 0, y: -12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={reduced ? { opacity: 0 } : { opacity: 0, y: -12 }}
          transition={{ duration: 0.22 }}
          className={[
            "w-full px-4 py-2 text-center text-[13px] font-semibold flex items-center justify-center gap-2 z-50",
            isOffline
              ? "bg-[#8C2D19] text-[#FFFDF8]"
              : "bg-[#1D3B2F] text-[#F3ECE1]",
          ].join(" ")}
        >
          {isOffline ? (
            <>
              <WifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>
                You&apos;re offline — messages and uploads will resume as soon as
                your connection returns.
              </span>
            </>
          ) : (
            <>
              <Wifi className="h-3.5 w-3.5 text-[#E89A73] shrink-0" aria-hidden="true" />
              <span>Back online — your encrypted space is synced.</span>
            </>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
