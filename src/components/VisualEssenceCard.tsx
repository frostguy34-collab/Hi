import React, { useState } from 'react';
import { Check, Palette } from 'lucide-react';
import type { VisualEssence } from '../../shared/types.ts';

interface VisualEssenceCardProps {
  essence: VisualEssence;
}

export const VisualEssenceCard: React.FC<VisualEssenceCardProps> = React.memo(
  function VisualEssenceCard({ essence }) {
    const [copiedHex, setCopiedHex] = useState<string | null>(null);

    const copyHex = (hex: string) => {
      void navigator.clipboard.writeText(hex).then(() => {
        setCopiedHex(hex);
        window.setTimeout(() => setCopiedHex(null), 1200);
      });
    };

    return (
      <div className="mb-3 rounded-xl border border-[#C9CEB2] bg-[#F4F5E8] p-3.5 text-xs text-[#172033]">
        <div className="flex items-center gap-2 font-medium text-[#172033]">
          <Palette className="h-3.5 w-3.5 text-[#789575]" />
          <span>Visual Essence</span>
          {essence.mood && (
            <>
              <span aria-hidden="true" className="text-[#9BA68A]">·</span>
              <span className="font-normal text-[#526058] truncate">{essence.mood}</span>
            </>
          )}
        </div>

        {essence.palette && essence.palette.length > 0 && (
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {essence.palette.map((color, idx) => (
              <button
                key={`${color}-${idx}`}
                type="button"
                onClick={() => copyHex(color)}
                title={`Copy ${color}`}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#C9CEB2] bg-white px-2 py-1 font-mono text-[11px] text-[#172033] transition-colors hover:bg-[#E5E8CE] cursor-pointer"
              >
                <span
                  className="h-3 w-3 rounded border border-black/10 shrink-0"
                  style={{ backgroundColor: color }}
                />
                <span>{color}</span>
                {copiedHex === color && <Check className="h-2.5 w-2.5 text-[#5E785B]" />}
              </button>
            ))}
          </div>
        )}

        <div className="mt-2.5 space-y-1 text-[12px] text-[#526058]">
          {essence.typography && (
            <div>
              <span className="font-medium text-[#172033]">Typography:</span> {essence.typography}
            </div>
          )}
          {essence.sections && essence.sections.length > 0 && (
            <div>
              <span className="font-medium text-[#172033]">Sections:</span>{' '}
              {essence.sections.join(' · ')}
            </div>
          )}
          {essence.summary && <p className="pt-0.5 leading-relaxed">{essence.summary}</p>}
        </div>
      </div>
    );
  }
);
