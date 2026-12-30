import React, { useCallback, useState } from 'react';
import { Check, Copy, ExternalLink } from 'lucide-react';
import { SyntaxCodeBlock } from './SyntaxCodeBlock.tsx';

interface CodeBlockProps {
  code: string;
  language?: string;
  filename?: string;
  onOpenInPanel?: (filename: string, language: string, code: string) => void;
}

export const CodeBlock: React.FC<CodeBlockProps> = React.memo(function CodeBlock({
  code,
  language = '',
  filename,
  onOpenInPanel,
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = useCallback(() => {
    void navigator.clipboard.writeText(code).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    });
  }, [code]);

  const displayLabel = filename || language || 'code';
  const canPreview = ['html', 'htm', 'css', 'js', 'javascript', 'ts', 'typescript', 'tsx', 'jsx', 'svg', 'md', 'markdown', 'mermaid', 'mmd'].includes(
    language.toLowerCase()
  );

  return (
    <div className="my-3 overflow-hidden rounded-xl border border-[#C9CEB2] bg-[#FAFBF3]">
      <div className="flex items-center justify-between gap-3 border-b border-[#C9CEB2]/80 bg-[#F4F5E8] px-3.5 py-2 text-xs text-[#526058]">
        <span className="truncate font-mono font-medium text-[#172033]">
          {displayLabel}
        </span>
        <div className="flex items-center gap-1.5 shrink-0">
          {canPreview && onOpenInPanel && (
            <button
              type="button"
              onClick={() => onOpenInPanel(filename || `artifact.${language || 'txt'}`, language || 'text', code)}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-[#5E785B] transition-colors hover:bg-[#E5E8CE] whitespace-nowrap cursor-pointer"
            >
              <ExternalLink className="h-3 w-3" />
              Preview
            </button>
          )}
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-[#526058] transition-colors hover:bg-[#E5E8CE] hover:text-[#172033] whitespace-nowrap cursor-pointer"
          >
            {copied ? (
              <>
                <Check className="h-3 w-3 text-[#5E785B]" />
                Copied
              </>
            ) : (
              <>
                <Copy className="h-3 w-3" />
                Copy
              </>
            )}
          </button>
        </div>
      </div>
      <SyntaxCodeBlock code={code} language={language} />
    </div>
  );
});
