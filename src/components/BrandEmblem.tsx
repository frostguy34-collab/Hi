import React from 'react';

interface BrandEmblemProps {
  size?: number;
  className?: string;
}

export const BrandEmblem: React.FC<BrandEmblemProps> = React.memo(function BrandEmblem({
  size = 64,
  className = '',
}) {
  return (
    <div
      className={`relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-[#E6DAC0] bg-[#FCF4DE] shadow-[0_12px_30px_-14px_rgba(217,78,0,0.38)] ${className}`}
      style={{ width: size, height: size }}
    >
      <img
        src="/assets/aistudio/pwa-192x192_0a23de99.png"
        alt="Anti Code logo"
        width={size}
        height={size}
        decoding="async"
        className="h-full w-full object-cover select-none"
        draggable={false}
      />
    </div>
  );
});
