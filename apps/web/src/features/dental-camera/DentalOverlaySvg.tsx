"use client";

import React from "react";
import type { GuidedDentalAngle } from "./protocol";

interface DentalOverlaySvgProps {
  angle: GuidedDentalAngle;
  ready: boolean;
}

export function DentalOverlaySvg({ angle, ready }: DentalOverlaySvgProps) {
  const strokeColor = ready ? "#34D399" : "#F3ECE1";
  const accentColor = ready ? "#34D399" : "#C4693F";
  const dashArray = ready ? undefined : "8 6";

  return (
    <svg
      viewBox="0 0 400 300"
      preserveAspectRatio="xMidYMid meet"
      aria-hidden="true"
      data-testid={`dental-overlay-${angle}`}
      className="pointer-events-none absolute inset-0 h-full w-full transition-all duration-300"
    >
      {/* Subtle darkened framing vignette outside clinical zone */}
      <defs>
        <radialGradient id="syc-cam-vignette" cx="50%" cy="50%" r="65%">
          <stop offset="55%" stopColor="#1D3B2F" stopOpacity="0" />
          <stop offset="100%" stopColor="#0E2019" stopOpacity="0.48" />
        </radialGradient>
      </defs>
      <rect width="400" height="300" fill="url(#syc-cam-vignette)" />

      {/* Corner registration brackets */}
      <g stroke={strokeColor} strokeWidth="2.2" strokeLinecap="round" fill="none" opacity={ready ? 0.95 : 0.72}>
        <path d="M 32 54 L 32 32 L 54 32" />
        <path d="M 346 32 L 368 32 L 368 54" />
        <path d="M 32 246 L 32 268 L 54 268" />
        <path d="M 346 268 L 368 268 L 368 246" />
      </g>

      {angle === "FRONT_SMILE" && (
        <g fill="none" strokeLinecap="round" strokeLinejoin="round">
          {/* Portrait oval */}
          <ellipse
            cx="200"
            cy="145"
            rx="92"
            ry="116"
            stroke={strokeColor}
            strokeWidth={ready ? "2.8" : "2.2"}
            strokeDasharray={dashArray}
          />
          {/* Eye-level horizontal reference */}
          <line x1="126" y1="118" x2="152" y2="118" stroke={accentColor} strokeWidth="1.8" opacity="0.85" />
          <line x1="248" y1="118" x2="274" y2="118" stroke={accentColor} strokeWidth="1.8" opacity="0.85" />
          {/* Smile arch alignment guide */}
          <path
            d="M 152 178 Q 200 206 248 178"
            stroke={accentColor}
            strokeWidth="2.6"
          />
          <path
            d="M 160 176 Q 200 186 240 176"
            stroke={strokeColor}
            strokeWidth="1.4"
            opacity="0.7"
          />
          {/* Midline tick */}
          <line x1="200" y1="166" x2="200" y2="202" stroke={accentColor} strokeWidth="1.5" strokeDasharray="3 3" />
        </g>
      )}

      {angle === "FRONT_BITE" && (
        <g fill="none" strokeLinecap="round" strokeLinejoin="round">
          {/* Horizontal retracted-lip intraoral oval */}
          <path
            d="M 78 150 C 78 102, 134 86, 200 86 C 266 86, 322 102, 322 150 C 322 198, 266 214, 200 214 C 134 214, 78 198, 78 150 Z"
            stroke={strokeColor}
            strokeWidth={ready ? "2.8" : "2.2"}
            strokeDasharray={dashArray}
          />
          {/* Occlusal bite plane */}
          <line x1="94" y1="150" x2="306" y2="150" stroke={accentColor} strokeWidth="2" />
          {/* Central incisor midline */}
          <line x1="200" y1="96" x2="200" y2="204" stroke={accentColor} strokeWidth="1.8" strokeDasharray="4 4" />
          {/* Subtle tooth spacing ticks */}
          <line x1="165" y1="142" x2="165" y2="158" stroke={strokeColor} strokeWidth="1.4" opacity="0.75" />
          <line x1="235" y1="142" x2="235" y2="158" stroke={strokeColor} strokeWidth="1.4" opacity="0.75" />
        </g>
      )}

      {angle === "UPPER_ARCH" && (
        <g fill="none" strokeLinecap="round" strokeLinejoin="round">
          {/* Curved U-shaped upper palatal arch */}
          <path
            d="M 102 228 C 98 136, 128 66, 200 66 C 272 66, 302 136, 298 228"
            stroke={strokeColor}
            strokeWidth={ready ? "3" : "2.4"}
            strokeDasharray={dashArray}
          />
          {/* Inner palatal arch guide */}
          <path
            d="M 134 222 C 132 152, 152 102, 200 102 C 248 102, 268 152, 266 222"
            stroke={accentColor}
            strokeWidth="1.8"
            opacity="0.88"
          />
          {/* Palatal midline */}
          <line x1="200" y1="58" x2="200" y2="112" stroke={accentColor} strokeWidth="1.6" strokeDasharray="3 3" />
        </g>
      )}

      {angle === "LOWER_ARCH" && (
        <g fill="none" strokeLinecap="round" strokeLinejoin="round">
          {/* Inverted U-shaped lower mandibular arch */}
          <path
            d="M 102 72 C 98 164, 128 234, 200 234 C 272 234, 302 164, 298 72"
            stroke={strokeColor}
            strokeWidth={ready ? "3" : "2.4"}
            strokeDasharray={dashArray}
          />
          {/* Inner lingual arch guide */}
          <path
            d="M 134 78 C 132 148, 152 198, 200 198 C 248 198, 268 148, 266 78"
            stroke={accentColor}
            strokeWidth="1.8"
            opacity="0.88"
          />
          {/* Mandibular midline */}
          <line x1="200" y1="188" x2="200" y2="242" stroke={accentColor} strokeWidth="1.6" strokeDasharray="3 3" />
        </g>
      )}

      {angle === "LEFT_SIDE" && (
        <g fill="none" strokeLinecap="round" strokeLinejoin="round">
          {/* Left buccal cheek-retracted side-bite silhouette */}
          <path
            d="M 88 150 C 88 104, 146 92, 232 96 C 284 98, 314 118, 314 150 C 314 182, 284 202, 232 204 C 146 208, 88 196, 88 150 Z"
            stroke={strokeColor}
            strokeWidth={ready ? "2.8" : "2.2"}
            strokeDasharray={dashArray}
          />
          {/* Posterior-to-anterior occlusal line */}
          <path d="M 104 148 Q 204 156 298 146" stroke={accentColor} strokeWidth="2.1" />
          {/* Direction cue: Left cheek retracted */}
          <path d="M 122 126 L 106 150 L 122 174" stroke={accentColor} strokeWidth="1.8" opacity="0.85" />
        </g>
      )}

      {angle === "RIGHT_SIDE" && (
        <g fill="none" strokeLinecap="round" strokeLinejoin="round">
          {/* Right buccal cheek-retracted side-bite silhouette */}
          <path
            d="M 312 150 C 312 104, 254 92, 168 96 C 116 98, 86 118, 86 150 C 86 182, 116 202, 168 204 C 254 208, 312 196, 312 150 Z"
            stroke={strokeColor}
            strokeWidth={ready ? "2.8" : "2.2"}
            strokeDasharray={dashArray}
          />
          {/* Posterior-to-anterior occlusal line */}
          <path d="M 102 146 Q 196 156 296 148" stroke={accentColor} strokeWidth="2.1" />
          {/* Direction cue: Right cheek retracted */}
          <path d="M 278 126 L 294 150 L 278 174" stroke={accentColor} strokeWidth="1.8" opacity="0.85" />
        </g>
      )}
    </svg>
  );
}
