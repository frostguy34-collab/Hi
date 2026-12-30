import React, { useEffect, useState } from 'react';
import { AmbientBackdrop } from './AmbientBackdrop.tsx';
import { BrandEmblem } from './BrandEmblem.tsx';

interface MaintenanceScreenProps {
  reopenAt: string | null;
  message: string;
  onReopen: () => void;
}

function formatCountdown(remainingMs: number): string {
  const totalSec = Math.max(0, Math.floor(remainingMs / 1000));
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(days)}:${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
}

export const MaintenanceScreen: React.FC<MaintenanceScreenProps> = React.memo(
  function MaintenanceScreen({ reopenAt, message, onReopen }) {
    const [remainingMs, setRemainingMs] = useState<number>(() => {
      if (!reopenAt) return -1;
      const target = Date.parse(reopenAt);
      return Number.isNaN(target) ? -1 : Math.max(0, target - Date.now());
    });

    useEffect(() => {
      if (!reopenAt) return;
      const target = Date.parse(reopenAt);
      if (Number.isNaN(target)) return;

      const tick = () => {
        const diff = target - Date.now();
        if (diff <= 0) {
          setRemainingMs(0);
          onReopen();
          return;
        }
        setRemainingMs(diff);
      };

      tick();
      const id = window.setInterval(tick, 1000);
      return () => window.clearInterval(id);
    }, [reopenAt, onReopen]);

    return (
      <div className="relative flex min-h-screen items-center justify-center p-6 text-[#172033]">
        <AmbientBackdrop />
        <div className="relative z-10 w-full max-w-md rounded-2xl border border-[#C9CEB2] bg-[#F4F5E8]/92 p-8 text-center shadow-[0_20px_50px_-24px_rgba(23,32,51,0.18)] backdrop-blur-md">
          <div className="mb-5 flex justify-center">
            <BrandEmblem size={60} />
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#172033]">
            Temporarily offline
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-[#526058]">
            {message}
          </p>

          {remainingMs >= 0 && (
            <div className="mt-6 rounded-xl border border-[#C9CEB2] bg-[#E5E8CE]/60 px-5 py-4">
              <div className="text-xs font-medium text-[#526058]">
                Estimated return (DD:HH:MM:SS)
              </div>
              <div className="mt-1 font-mono text-3xl font-semibold tracking-wider text-[#172033] tabular-nums">
                {formatCountdown(remainingMs)}
              </div>
            </div>
          )}

          <p className="mt-6 text-xs text-[#526058]">Anti Code by PS Devs</p>
        </div>
      </div>
    );
  }
);
