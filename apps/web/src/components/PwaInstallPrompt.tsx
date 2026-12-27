"use client";

import React, { useEffect, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Download, Share, X } from "lucide-react";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

const DISMISS_KEY = "syc_pwa_prompt_dismissed_v1";

export function PwaInstallPrompt() {
  const reduced = useReducedMotion();
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [showIosHint, setShowIosHint] = useState(false);
  const [dismissed, setDismissed] = useState(true);

  useEffect(() => {
    if (typeof window === "undefined") return;

    // Register security-first service worker
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {
        // Non-blocking
      });
    }

    // Never show install prompt if already running as installed standalone app
    const isStandalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      // @ts-expect-error Safari standalone flag
      Boolean(window.navigator.standalone);
    if (isStandalone) return;

    if (window.sessionStorage.getItem(DISMISS_KEY) === "1") return;

    const ua = window.navigator.userAgent;
    const isIos = /iPhone|iPad|iPod/i.test(ua);
    const isSafari = /Safari/i.test(ua) && !/CriOS|FxiOS|EdgiOS/i.test(ua);

    if (isIos && isSafari) {
      const timer = setTimeout(() => {
        setShowIosHint(true);
        setDismissed(false);
      }, 6500);
      return () => clearTimeout(timer);
    }

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
      setDismissed(false);
    };

    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
    };
  }, []);

  function handleDismiss() {
    setDismissed(true);
    setDeferredPrompt(null);
    setShowIosHint(false);
    try {
      window.sessionStorage.setItem(DISMISS_KEY, "1");
    } catch {
      // Ignore storage restrictions
    }
  }

  async function handleInstall() {
    if (!deferredPrompt) return;
    try {
      await deferredPrompt.prompt();
      await deferredPrompt.userChoice;
    } finally {
      handleDismiss();
    }
  }

  const shouldRender = !dismissed && (Boolean(deferredPrompt) || showIosHint);

  return (
    <AnimatePresence>
      {shouldRender && (
        <motion.div
          role="region"
          aria-label="Install SelectYourClinic app"
          initial={reduced ? false : { opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          exit={reduced ? { opacity: 0 } : { opacity: 0, y: 14 }}
          transition={
            reduced
              ? { duration: 0 }
              : { type: "spring", stiffness: 320, damping: 28 }
          }
          className="fixed top-4 left-4 right-4 sm:left-auto sm:right-5 sm:max-w-[360px] z-40 safe-top-pad"
        >
          <div className="rounded-2xl border border-[#1D3B2F]/16 bg-[#FFFDF8]/96 backdrop-blur-md px-4 py-3 shadow-[0_14px_34px_-12px_rgba(29,59,47,0.28)] flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <img
                src="/icon-192.png"
                alt="SelectYourClinic app icon"
                className="h-9 w-9 rounded-xl border border-[#1D3B2F]/10 shrink-0"
              />
              <div className="min-w-0">
                <p className="text-[13.5px] font-semibold text-[#1D3B2F] truncate">
                  Install SelectYourClinic
                </p>
                {showIosHint ? (
                  <p className="text-[12px] text-[#3F594E] flex items-center gap-1">
                    <span>Tap</span>
                    <Share className="h-3 w-3 inline text-[#A4522C]" aria-hidden="true" />
                    <span>then &ldquo;Add to Home Screen&rdquo;</span>
                  </p>
                ) : (
                  <p className="text-[12px] text-[#3F594E] truncate">
                    Keep your matches &amp; chat on your phone
                  </p>
                )}
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {deferredPrompt && (
                <button
                  type="button"
                  onClick={() => void handleInstall()}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#1D3B2F] px-3 py-1.5 text-[12px] font-semibold text-[#F3ECE1] hover:bg-[#152D23] cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Install</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleDismiss}
                aria-label="Dismiss install prompt"
                className="flex h-7 w-7 items-center justify-center rounded-full text-[#3F594E] hover:bg-[#1D3B2F]/10 cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
