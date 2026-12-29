// src/components/SkyTraceEmblem.tsx
import React from 'react';

export const SkyTraceEmblem: React.FC<{ size?: number; className?: string }> = ({
  size = 38,
  className = '',
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 64 64"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    <defs>
      <linearGradient id="st-ring" x1="8" y1="16" x2="56" y2="48" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#38BDF8" />
        <stop offset="52%" stopColor="#818CF8" />
        <stop offset="100%" stopColor="#A855F7" />
      </linearGradient>
      <radialGradient id="st-core" cx="38%" cy="35%" r="65%">
        <stop offset="0%" stopColor="#93C5FD" />
        <stop offset="55%" stopColor="#3B82F6" />
        <stop offset="100%" stopColor="#1E1B4B" />
      </radialGradient>
    </defs>
    <circle cx="32" cy="32" r="26" stroke="url(#st-ring)" strokeOpacity="0.28" strokeWidth="1.2" strokeDasharray="3 3" />
    <ellipse
      cx="32"
      cy="32"
      rx="26"
      ry="9"
      transform="rotate(-24 32 32)"
      stroke="url(#st-ring)"
      strokeWidth="2.4"
    />
    <circle cx="32" cy="32" r="11" fill="url(#st-core)" />
    <circle cx="51" cy="22" r="2.3" fill="#38BDF8" />
    <circle cx="15" cy="41" r="1.6" fill="#C084FC" />
  </svg>
);
