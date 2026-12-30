import React, { useEffect, useState } from 'react';
import { Download, RotateCw, Image as ImageIcon } from 'lucide-react';
import type { GeneratedImageMeta } from '../../shared/types.ts';
import { getAssetFromIDB } from '../lib/indexedDb.ts';

interface GeneratedImageCardProps {
  meta: GeneratedImageMeta;
  onRetry: (meta: GeneratedImageMeta) => void;
  disabled?: boolean;
}

export const GeneratedImageCard: React.FC<GeneratedImageCardProps> = React.memo(
  function GeneratedImageCard({ meta, onRetry, disabled = false }) {
    const [dataUrl, setDataUrl] = useState<string | null>(null);
    const [missing, setMissing] = useState(false);

    useEffect(() => {
      let active = true;
      setMissing(false);
      void getAssetFromIDB(meta.assetId).then((asset) => {
        if (!active) return;
        if (asset?.dataUrl) {
          setDataUrl(asset.dataUrl);
        } else {
          setMissing(true);
        }
      });
      return () => {
        active = false;
      };
    }, [meta.assetId]);

    const handleDownload = () => {
      if (!dataUrl) return;
      const slug = meta.prompt
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 40) || 'image';
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = `anticode-${slug}.png`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    };

    return (
      <div className="my-2 w-full max-w-md overflow-hidden rounded-2xl border border-[#C9CEB2] bg-[#F4F5E8]">
        <div className="relative flex min-h-[180px] items-center justify-center bg-[#E5E8CE]/60">
          {dataUrl ? (
            <img
              src={dataUrl}
              alt={meta.prompt}
              referrerPolicy="no-referrer"
              className="block h-auto w-full object-cover"
            />
          ) : (
            <div className="flex flex-col items-center gap-2 p-8 text-center text-xs text-[#526058]">
              <ImageIcon className="h-6 w-6 text-[#789575]" />
              <span>{missing ? 'Cached locally on another browser session' : 'Loading image…'}</span>
            </div>
          )}
        </div>

        <div className="flex flex-col gap-2.5 px-4 py-3">
          <p className="text-xs leading-relaxed text-[#172033]">{meta.prompt}</p>
          <div className="flex items-center justify-between gap-2 text-xs text-[#526058]">
            <span className="tabular-nums font-medium">{meta.aspectRatio}</span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={disabled}
                onClick={() => onRetry(meta)}
                className="inline-flex items-center gap-1 rounded-lg border border-[#C9CEB2] bg-white px-2.5 py-1.5 text-xs font-medium text-[#172033] transition-colors hover:bg-[#E5E8CE] disabled:opacity-50 cursor-pointer"
              >
                <RotateCw className="h-3 w-3" />
                Retry
              </button>
              <button
                type="button"
                disabled={!dataUrl}
                onClick={handleDownload}
                className="inline-flex items-center gap-1 rounded-lg bg-[#789575] px-2.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#5E785B] disabled:opacity-50 cursor-pointer"
              >
                <Download className="h-3 w-3" />
                Save
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }
);
