"use client";

import React, { useEffect, useRef, useState } from "react";

export interface VideoPlayerProps {
  mp4Src: string;
  webmSrc: string;
  posterSrc: string;
  ariaLabel: string;
  loop?: boolean;
  autoPlay?: boolean;
  className?: string;
}

/**
 * Optimized video player per Phase 5 spec:
 * - MP4 H.264 faststart as FIRST <source> (hardware-decoded & smallest)
 * - WebM VP9 as second <source>
 * - WebP poster, playsInline, muted, preload="metadata"
 * - IntersectionObserver auto-pauses when scrolled out of viewport
 * - Respects prefers-reduced-motion by showing the static poster
 */
export function VideoPlayer({
  mp4Src,
  webmSrc,
  posterSrc,
  ariaLabel,
  loop = true,
  autoPlay = true,
  className = "",
}: VideoPlayerProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReducedMotion(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    const el = videoRef.current;
    if (!el || reducedMotion || !autoPlay) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        if (entry.isIntersecting) {
          void el.play().catch(() => undefined);
        } else {
          el.pause();
        }
      },
      { threshold: 0.25 },
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [reducedMotion, autoPlay]);

  if (reducedMotion) {
    return (
      <img
        src={posterSrc}
        alt={ariaLabel}
        className={`w-full h-full object-cover ${className}`}
      />
    );
  }

  return (
    <video
      ref={videoRef}
      poster={posterSrc}
      autoPlay={autoPlay}
      loop={loop}
      muted
      playsInline
      preload="metadata"
      aria-label={ariaLabel}
      className={`w-full h-full object-cover ${className}`}
    >
      <source src={mp4Src} type="video/mp4" />
      <source src={webmSrc} type="video/webm" />
    </video>
  );
}
