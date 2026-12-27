"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";

interface CookieConsentState {
  essential: true;
  preferences: boolean;
  version: string;
  updatedAt: string;
}

const COOKIE_NAME = "syc_cookie_consent";
const CONSENT_VERSION = "2026-01";

function readConsentCookie(): CookieConsentState | null {
  if (typeof document === "undefined") return null;
  const match = document.cookie
    .split("; ")
    .find((row) => row.startsWith(`${COOKIE_NAME}=`));
  if (!match) return null;
  try {
    const raw = decodeURIComponent(match.slice(COOKIE_NAME.length + 1));
    const parsed = JSON.parse(raw) as CookieConsentState;
    if (parsed && parsed.essential === true) return parsed;
    return null;
  } catch {
    return null;
  }
}

function writeConsentCookie(preferences: boolean) {
  const payload: CookieConsentState = {
    essential: true,
    preferences,
    version: CONSENT_VERSION,
    updatedAt: new Date().toISOString(),
  };
  const isHttps =
    typeof window !== "undefined" && window.location.protocol === "https:";
  const secureFlag = isHttps ? "; Secure" : "";
  document.cookie = `${COOKIE_NAME}=${encodeURIComponent(
    JSON.stringify(payload),
  )}; Path=/; Max-Age=${180 * 24 * 3600}; SameSite=Lax${secureFlag}`;
}

export function CookieConsentBanner() {
  const reduced = useReducedMotion();
  const [visible, setVisible] = useState(false);
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [prefEnabled, setPrefEnabled] = useState(true);

  useEffect(() => {
    const existing = readConsentCookie();
    if (!existing) {
      setVisible(true);
    }
  }, []);

  function saveChoice(allowPreferences: boolean) {
    writeConsentCookie(allowPreferences);
    setVisible(false);
  }

  return (
    <AnimatePresence>
      {visible && (
        <motion.aside
          role="dialog"
          aria-label="Cookie preferences"
          initial={reduced ? false : { opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          exit={reduced ? { opacity: 0 } : { opacity: 0, y: 16 }}
          transition={
            reduced
              ? { duration: 0 }
              : { type: "spring", stiffness: 320, damping: 28 }
          }
          className="fixed bottom-4 left-4 right-4 md:left-6 md:right-auto md:max-w-[440px] z-50 safe-bottom-pad"
        >
          <div className="rounded-3xl border border-[#1D3B2F]/16 bg-[#FFFDF8]/96 backdrop-blur-md p-5 shadow-[0_22px_54px_-16px_rgba(29,59,47,0.32)] space-y-4">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2">
                <span
                  className="h-2 w-2 rounded-full bg-[#C4693F]"
                  aria-hidden="true"
                />
                <p className="text-[13px] font-bold uppercase tracking-wider text-[#1D3B2F]">
                  Navigation &amp; Cookie Settings
                </p>
              </div>
              <p className="text-[13.5px] leading-relaxed text-[#3F594E]">
                We use strictly necessary security cookies to keep your session
                encrypted, plus optional preference cookies for smoother
                navigation — never third-party ad trackers. Read our{" "}
                <Link
                  href="/cookies"
                  className="font-semibold text-[#A4522C] underline underline-offset-4"
                >
                  Cookie Policy
                </Link>{" "}
                and{" "}
                <Link
                  href="/privacy"
                  className="font-semibold text-[#A4522C] underline underline-offset-4"
                >
                  Privacy Policy
                </Link>
                .
              </p>
            </div>

            {customizeOpen && (
              <div className="rounded-2xl border border-[#1D3B2F]/12 bg-[#F3ECE1]/60 p-3.5 space-y-2.5 text-[13px]">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="font-semibold text-[#1D3B2F]">
                      Strictly necessary security cookies
                    </p>
                    <p className="text-[#3F594E] text-[12px]">
                      Encrypted session &amp; CSRF protection (always active).
                    </p>
                  </div>
                  <span className="text-[11px] font-bold uppercase text-[#1D3B2F] bg-[#DDE6DB] px-2 py-0.5 rounded-full">
                    Always on
                  </span>
                </div>

                <label className="flex items-center justify-between gap-3 pt-2 border-t border-[#1D3B2F]/10 cursor-pointer">
                  <div>
                    <p className="font-semibold text-[#1D3B2F]">
                      Navigation preferences
                    </p>
                    <p className="text-[#3F594E] text-[12px]">
                      Remembers your preferred language and country code.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={prefEnabled}
                    onChange={(e) => setPrefEnabled(e.target.checked)}
                    className="h-4 w-4 accent-[#1D3B2F] shrink-0"
                  />
                </label>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  saveChoice(customizeOpen ? prefEnabled : true)
                }
                className="flex-1 min-h-[42px] rounded-full bg-[#1D3B2F] px-4 py-2 text-[13.5px] font-semibold text-[#F3ECE1] hover:bg-[#152D23] transition-colors cursor-pointer"
              >
                {customizeOpen ? "Save preferences" : "Accept all"}
              </button>
              <button
                type="button"
                onClick={() => saveChoice(false)}
                className="min-h-[42px] rounded-full border border-[#1D3B2F]/22 bg-[#FFFDF8] px-4 py-2 text-[13.5px] font-semibold text-[#1D3B2F] hover:bg-[#F3ECE1] transition-colors cursor-pointer"
              >
                Essential only
              </button>
              {!customizeOpen && (
                <button
                  type="button"
                  onClick={() => setCustomizeOpen(true)}
                  className="w-full text-center text-[12.5px] font-semibold text-[#3F594E] hover:text-[#1D3B2F] py-1 cursor-pointer"
                >
                  Customize cookie settings
                </button>
              )}
            </div>
          </div>
        </motion.aside>
      )}
    </AnimatePresence>
  );
}
