import React from 'react';

/**
 * Lightweight, zero-jank static ambient backdrop rendered in a single GPU-cached layer.
 * Uses pure CSS radial highlights and static curved SVG arcs with zero continuous repaints.
 */
export const AmbientBackdrop: React.FC = React.memo(function AmbientBackdrop() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden bg-[#E5E8CE]"
      style={{ contain: 'strict', transform: 'translateZ(0)' }}
    >
      {/* Warm ivory upper-left highlight */}
      <div
        className="absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse 680px 520px at 8% 4%, rgba(250, 251, 240, 0.85) 0%, rgba(229, 232, 206, 0) 70%), radial-gradient(ellipse 560px 480px at 92% 96%, rgba(120, 149, 117, 0.16) 0%, rgba(229, 232, 206, 0) 70%)',
        }}
      />

      {/* Curved forest sage arc - upper right (static for 60fps scroll) */}
      <svg
        viewBox="0 0 600 600"
        className="absolute -top-44 -right-40 h-[580px] w-[580px]"
      >
        <path
          d="M40,260 C110,60 330,-20 510,90 C610,150 610,330 500,440 C390,550 180,520 90,390 Z"
          fill="#789575"
          fillOpacity="0.13"
        />
        <path
          d="M110,275 C165,120 335,65 470,150 C545,198 545,330 465,412 C382,496 218,472 150,375 Z"
          fill="none"
          stroke="#789575"
          strokeOpacity="0.17"
          strokeWidth="1.5"
        />
      </svg>

      {/* Curved sage arc - lower left (static for 60fps scroll) */}
      <svg
        viewBox="0 0 600 600"
        className="absolute -bottom-52 -left-48 h-[640px] w-[640px]"
      >
        <path
          d="M60,330 C30,180 175,55 345,80 C505,104 585,260 530,410 C475,560 285,595 160,505 C100,460 76,408 60,330 Z"
          fill="#789575"
          fillOpacity="0.11"
        />
        <path
          d="M140,340 C120,235 220,150 335,168 C448,186 502,292 465,392 C428,492 296,518 208,452 Z"
          fill="#F4F5E8"
          fillOpacity="0.30"
        />
      </svg>
    </div>
  );
});
