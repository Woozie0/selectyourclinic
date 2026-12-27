"use client";

import React, { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { RotateCcw, X, ZoomIn, ZoomOut } from "lucide-react";

interface ZoomablePhotoViewerProps {
  open: boolean;
  src: string | null;
  alt: string;
  caption?: string;
  onClose: () => void;
}

export function ZoomablePhotoViewer({
  open,
  src,
  alt,
  caption,
  onClose,
}: ZoomablePhotoViewerProps) {
  const reduced = useReducedMotion();
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  }>({ active: false, startX: 0, startY: 0, origX: 0, origY: 0 });
  const pinchRef = useRef<{ initialDist: number; initialScale: number } | null>(
    null,
  );

  useEffect(() => {
    if (!open) {
      setScale(1);
      setOffset({ x: 0, y: 0 });
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "+" || e.key === "=") setScale((s) => Math.min(4, +(s + 0.5).toFixed(2)));
      if (e.key === "-") {
        setScale((s) => {
          const next = Math.max(1, +(s - 0.5).toFixed(2));
          if (next === 1) setOffset({ x: 0, y: 0 });
          return next;
        });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  function resetView() {
    setScale(1);
    setOffset({ x: 0, y: 0 });
  }

  function zoomIn() {
    setScale((s) => Math.min(4, +(s + 0.6).toFixed(2)));
  }

  function zoomOut() {
    setScale((s) => {
      const next = Math.max(1, +(s - 0.6).toFixed(2));
      if (next === 1) setOffset({ x: 0, y: 0 });
      return next;
    });
  }

  function handleDoubleClick() {
    if (scale > 1.2) {
      resetView();
    } else {
      setScale(2.4);
    }
  }

  function handlePointerDown(e: React.PointerEvent) {
    if (scale <= 1) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      origX: offset.x,
      origY: offset.y,
    };
  }

  function handlePointerMove(e: React.PointerEvent) {
    if (!dragRef.current.active || scale <= 1) return;
    setOffset({
      x: dragRef.current.origX + (e.clientX - dragRef.current.startX),
      y: dragRef.current.origY + (e.clientY - dragRef.current.startY),
    });
  }

  function handlePointerUp() {
    dragRef.current.active = false;
  }

  function handleTouchStart(e: React.TouchEvent) {
    if (e.touches.length === 2) {
      const [t1, t2] = [e.touches[0]!, e.touches[1]!];
      const dist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
      pinchRef.current = { initialDist: dist, initialScale: scale };
    }
  }

  function handleTouchMove(e: React.TouchEvent) {
    if (e.touches.length === 2 && pinchRef.current) {
      const [t1, t2] = [e.touches[0]!, e.touches[1]!];
      const dist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
      const ratio = dist / Math.max(1, pinchRef.current.initialDist);
      const next = Math.min(4, Math.max(1, +(pinchRef.current.initialScale * ratio).toFixed(2)));
      setScale(next);
      if (next <= 1.02) setOffset({ x: 0, y: 0 });
    }
  }

  function handleTouchEnd() {
    pinchRef.current = null;
  }

  return (
    <AnimatePresence>
      {open && src && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label={alt}
          initial={reduced ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          className="fixed inset-0 z-50 flex flex-col bg-[#0F211A]/95 backdrop-blur-md text-[#F3ECE1] select-none"
        >
          {/* Top Bar */}
          <div className="flex items-center justify-between gap-3 px-4 py-3.5 safe-top-pad border-b border-[#F3ECE1]/12">
            <div className="min-w-0">
              <p className="text-[14px] font-semibold truncate">{alt}</p>
              {caption && (
                <p className="text-[12px] text-[#F3ECE1]/70 truncate">
                  {caption}
                </p>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={zoomOut}
                disabled={scale <= 1}
                aria-label="Zoom out"
                className="flex h-9 w-9 items-center justify-center rounded-full bg-[#F3ECE1]/12 hover:bg-[#F3ECE1]/20 disabled:opacity-40 cursor-pointer"
              >
                <ZoomOut className="h-4 w-4" aria-hidden="true" />
              </button>
              <span className="text-[12px] font-semibold w-11 text-center tabular-price">
                {Math.round(scale * 100)}%
              </span>
              <button
                type="button"
                onClick={zoomIn}
                disabled={scale >= 4}
                aria-label="Zoom in"
                className="flex h-9 w-9 items-center justify-center rounded-full bg-[#F3ECE1]/12 hover:bg-[#F3ECE1]/20 disabled:opacity-40 cursor-pointer"
              >
                <ZoomIn className="h-4 w-4" aria-hidden="true" />
              </button>
              {scale > 1 && (
                <button
                  type="button"
                  onClick={resetView}
                  aria-label="Reset zoom"
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-[#F3ECE1]/12 hover:bg-[#F3ECE1]/20 cursor-pointer"
                >
                  <RotateCcw className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="Close photo viewer"
                className="ml-1 flex h-9 w-9 items-center justify-center rounded-full bg-[#C4693F] text-[#FFFDF8] hover:bg-[#A4522C] cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Interactive Zoom Canvas */}
          <div
            className="flex-1 flex items-center justify-center overflow-hidden touch-none p-4"
            onDoubleClick={handleDoubleClick}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onTouchStart={handleTouchStart}
            onTouchMove={handleTouchMove}
            onTouchEnd={handleTouchEnd}
          >
            <img
              src={src}
              alt={alt}
              draggable={false}
              style={{
                transform: `translate3d(${offset.x}px, ${offset.y}px, 0) scale(${scale})`,
                transition: dragRef.current.active
                  ? "none"
                  : "transform 160ms cubic-bezier(0.22, 1, 0.36, 1)",
              }}
              className="max-h-full max-w-full rounded-xl object-contain shadow-2xl"
            />
          </div>

          {/* Subtle Bottom Hint */}
          <div className="px-4 py-3 text-center text-[12px] text-[#F3ECE1]/65 safe-bottom-pad">
            Pinch or double-tap to inspect dental details · Drag to pan when
            zoomed
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
