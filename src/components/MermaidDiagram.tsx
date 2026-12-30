import React, { useEffect, useId, useState } from 'react';
import { Loader2 } from 'lucide-react';

interface MermaidDiagramProps {
  chart: string;
}

let mermaidInitialized = false;

export const MermaidDiagram: React.FC<MermaidDiagramProps> = React.memo(
  function MermaidDiagram({ chart }) {
    const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
    const [svgDataUrl, setSvgDataUrl] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
      let cancelled = false;
      const trimmed = chart.trim();
      if (!trimmed) return;

      setError(null);
      setSvgDataUrl(null);

      (async () => {
        try {
          const mod = await import('mermaid');
          const mermaid = mod.default;
          if (!mermaidInitialized) {
            mermaid.initialize({
              startOnLoad: false,
              securityLevel: 'strict',
              theme: 'base',
              themeVariables: {
                primaryColor: '#E5E8CE',
                primaryTextColor: '#172033',
                primaryBorderColor: '#789575',
                lineColor: '#5E785B',
                secondaryColor: '#F4F5E8',
                tertiaryColor: '#DCE2C6',
                fontFamily: 'DM Sans, system-ui, sans-serif',
              },
            });
            mermaidInitialized = true;
          }
          const renderId = `ac_mmd_${uid}_${Date.now()}`;
          const { svg } = await mermaid.render(renderId, trimmed);
          if (cancelled) return;
          // Render as data URI inside <img> to guarantee zero script execution
          const encoded = btoa(unescape(encodeURIComponent(svg)));
          setSvgDataUrl(`data:image/svg+xml;base64,${encoded}`);
        } catch (err) {
          if (cancelled) return;
          setError(err instanceof Error ? err.message : 'Unable to render diagram.');
        }
      })();

      return () => {
        cancelled = true;
      };
    }, [chart, uid]);

    if (error) {
      return (
        <div className="my-3 rounded-xl border border-[#C9CEB2] bg-[#F4F5E8] p-4 text-xs text-[#526058]">
          <div className="font-medium text-[#172033]">Diagram preview unavailable</div>
          <pre className="mt-2 overflow-x-auto font-mono text-[11px] text-[#526058]">{chart}</pre>
        </div>
      );
    }

    if (!svgDataUrl) {
      return (
        <div className="my-3 flex items-center gap-2 rounded-xl border border-[#C9CEB2] bg-[#F4F5E8] px-4 py-5 text-xs text-[#526058]">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-[#789575]" />
          <span>Rendering diagram…</span>
        </div>
      );
    }

    return (
      <div className="my-3 overflow-x-auto rounded-xl border border-[#C9CEB2] bg-white/90 p-4">
        <img
          src={svgDataUrl}
          alt="Mermaid architecture diagram"
          referrerPolicy="no-referrer"
          className="mx-auto max-w-full h-auto"
        />
      </div>
    );
  }
);
