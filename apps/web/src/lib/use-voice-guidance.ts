"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

const STORAGE_KEY = "syc_voice_guidance_enabled";
const SYNC_EVENT = "syc:voice-guidance-change";

// Module-level flag so unlocking in a click gesture on /onboarding stays active inside ChatCameraModal
let gestureUnlocked = false;

export type VoiceLang = "en" | "fr" | "de" | "tr";

const LANG_PREFIX: Record<VoiceLang, string> = {
  en: "en",
  fr: "fr",
  de: "de",
  tr: "tr",
};

const FULL_BCP47: Record<VoiceLang, string> = {
  en: "en-US",
  fr: "fr-FR",
  de: "de-DE",
  tr: "tr-TR",
};

function isSpeechSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "speechSynthesis" in window &&
    typeof SpeechSynthesisUtterance !== "undefined"
  );
}

function pickNaturalVoice(
  voices: SpeechSynthesisVoice[],
  lang: VoiceLang,
): SpeechSynthesisVoice | null {
  if (voices.length === 0) return null;
  const prefix = LANG_PREFIX[lang];
  const matching = voices.filter((v) =>
    v.lang.toLowerCase().startsWith(prefix),
  );
  if (matching.length === 0) return null;

  // Prefer natural/enhanced/local voices over robotic defaults
  const preferred =
    matching.find((v) =>
      /natural|enhanced|premium|samantha|karen|daniel|thomas|amelie|google/i.test(
        v.name,
      ),
    ) ??
    matching.find((v) => v.localService) ??
    matching[0];

  return preferred ?? null;
}

function readStoredPreference(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function writeStoredPreference(enabled: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, enabled ? "1" : "0");
    window.dispatchEvent(
      new CustomEvent(SYNC_EVENT, { detail: { enabled } }),
    );
  } catch {
    // Ignore private-mode storage errors
  }
}

export function useVoiceGuidance(lang: VoiceLang = "en") {
  const [supported, setSupported] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const voicesRef = useRef<SpeechSynthesisVoice[]>([]);

  useEffect(() => {
    const ok = isSpeechSupported();
    setSupported(ok);
    setEnabled(readStoredPreference());

    if (!ok) return;

    const loadVoices = () => {
      try {
        voicesRef.current = window.speechSynthesis.getVoices();
      } catch {
        voicesRef.current = [];
      }
    };

    loadVoices();
    window.speechSynthesis.addEventListener?.("voiceschanged", loadVoices);

    const onSync = (e: Event) => {
      const detail = (e as CustomEvent<{ enabled?: boolean }>).detail;
      if (typeof detail?.enabled === "boolean") {
        setEnabled(detail.enabled);
        if (!detail.enabled) {
          try {
            window.speechSynthesis.cancel();
          } catch {
            // Ignore
          }
        }
      }
    };
    window.addEventListener(SYNC_EVENT, onSync);

    return () => {
      window.speechSynthesis.removeEventListener?.("voiceschanged", loadVoices);
      window.removeEventListener(SYNC_EVENT, onSync);
    };
  }, []);

  const stop = useCallback(() => {
    if (!isSpeechSupported()) return;
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore
    }
  }, []);

  /**
   * Call inside any click/tap handler (Start, Continue, Capture, Toggle)
   * so iOS Safari and Android Chrome permit subsequent speechSynthesis prompts.
   */
  const unlock = useCallback(() => {
    gestureUnlocked = true;
    if (!isSpeechSupported()) return;
    try {
      // Warm voice list on first user gesture
      if (voicesRef.current.length === 0) {
        voicesRef.current = window.speechSynthesis.getVoices();
      }
    } catch {
      // Ignore
    }
  }, []);

  const speak = useCallback(
    (text: string, options?: { force?: boolean; langOverride?: VoiceLang }) => {
      if (!isSpeechSupported()) return;
      const shouldSpeak = options?.force
        ? true
        : enabled && gestureUnlocked;
      if (!shouldSpeak) return;

      const clean = text.trim();
      if (!clean) return;

      try {
        // Always cancel ongoing speech so prompts never overlap
        window.speechSynthesis.cancel();

        const targetLang = options?.langOverride ?? lang;
        const utterance = new SpeechSynthesisUtterance(clean);
        utterance.lang = FULL_BCP47[targetLang];
        utterance.rate = 0.98;
        utterance.pitch = 1.0;

        const voices =
          voicesRef.current.length > 0
            ? voicesRef.current
            : window.speechSynthesis.getVoices();
        const selected = pickNaturalVoice(voices, targetLang);
        if (selected) {
          utterance.voice = selected;
          utterance.lang = selected.lang;
        }

        window.speechSynthesis.speak(utterance);
      } catch {
        // Graceful fallback if speech synthesis fails on a device
      }
    },
    [enabled, lang],
  );

  const toggle = useCallback(
    (previewText?: string) => {
      unlock();
      const next = !enabled;
      setEnabled(next);
      writeStoredPreference(next);
      if (!next) {
        stop();
      } else if (previewText) {
        speak(previewText, { force: true });
      }
    },
    [enabled, unlock, stop, speak],
  );

  // Cleanly stop speech on unmount
  useEffect(() => {
    return () => {
      stop();
    };
  }, [stop]);

  return useMemo(
    () => ({
      supported,
      enabled,
      unlock,
      speak,
      stop,
      toggle,
    }),
    [supported, enabled, unlock, speak, stop, toggle],
  );
}
