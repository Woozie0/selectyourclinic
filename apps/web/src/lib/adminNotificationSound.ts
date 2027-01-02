"use client";

const SOUND_PREF_KEY = "syc_admin_sound_enabled";
const AUDIO_SRC = "/sounds/notif-syc.mp3";
const DEBOUNCE_MS = 1000;

let sharedAudio: HTMLAudioElement | null = null;
let lastPlayedAt = 0;
let unlocked = false;

function getAudio(): HTMLAudioElement | null {
  if (typeof window === "undefined") return null;
  if (!sharedAudio) {
    const el = new Audio(AUDIO_SRC);
    el.preload = "auto";
    el.volume = 0.7;
    sharedAudio = el;
  }
  return sharedAudio;
}

export function isAdminSoundEnabled(): boolean {
  if (typeof window === "undefined") return true;
  try {
    const raw = window.localStorage.getItem(SOUND_PREF_KEY);
    return raw === null ? true : raw === "true";
  } catch {
    return true;
  }
}

export function setAdminSoundEnabled(enabled: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SOUND_PREF_KEY, enabled ? "true" : "false");
  } catch {
    // Ignore storage quota / private mode errors
  }
}

/**
 * Silently unlocks HTMLAudioElement playback on the user's first gesture in
 * the Admin Console so subsequent live SSE chimes play cleanly in Chrome/Safari/Brave.
 */
export function registerAdminAudioUnlock(): () => void {
  if (typeof window === "undefined" || unlocked) return () => {};

  const tryUnlock = () => {
    if (unlocked) return;
    const audio = getAudio();
    if (!audio) return;

    const prevMuted = audio.muted;
    audio.muted = true;
    const p = audio.play();
    if (p && typeof p.then === "function") {
      p.then(() => {
        audio.pause();
        audio.currentTime = 0;
        audio.muted = prevMuted;
        unlocked = true;
        cleanup();
      }).catch(() => {
        audio.muted = prevMuted;
      });
    } else {
      audio.muted = prevMuted;
    }
  };

  const cleanup = () => {
    window.removeEventListener("pointerdown", tryUnlock);
    window.removeEventListener("keydown", tryUnlock);
  };

  window.addEventListener("pointerdown", tryUnlock, { passive: true });
  window.addEventListener("keydown", tryUnlock, { passive: true });
  return cleanup;
}

/**
 * Plays the custom SelectYourClinic notification chime strictly for live
 * incoming SSE notifications (never on page load). Debounced by 1 second.
 */
export function playAdminNotificationChime(): void {
  if (!isAdminSoundEnabled()) return;
  const now = Date.now();
  if (now - lastPlayedAt < DEBOUNCE_MS) return;

  const audio = getAudio();
  if (!audio) return;

  lastPlayedAt = now;
  try {
    audio.currentTime = 0;
    const promise = audio.play();
    if (promise && typeof promise.catch === "function") {
      promise.catch(() => {
        // Gracefully ignore NotAllowedError / autoplay blocks without console spam
      });
    }
  } catch {
    // Graceful no-op
  }
}
