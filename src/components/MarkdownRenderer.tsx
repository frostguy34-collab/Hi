import React, { useMemo } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { CodeBlock } from './CodeBlock.tsx';
import { MermaidDiagram } from './MermaidDiagram.tsx';

interface MarkdownRendererProps {
  content: string;
  onOpenInPanel?: (filename: string, language: string, code: string) => void;
}

function isSafeUrl(url?: string): boolean {
  if (!url) return false;
  try {
    const u = new URL(url, window.location.origin);
    return u.protocol === 'https:' || u.protocol === 'http:' || u.protocol === 'mailto:';
  } catch {
    return false;
  }
}

export const MarkdownRenderer: React.FC<MarkdownRendererProps> = React.memo(
  function MarkdownRenderer({ content, onOpenInPanel }) {
    const components = useMemo<Components>(
      () => ({
        h1: ({ children }) => (
          <h1 className="mt-5 mb-2.5 text-xl font-semibold tracking-tight text-[#172033]">
            {children}
          </h1>
        ),
        h2: ({ children }) => (
          <h2 className="mt-4 mb-2 text-lg font-semibold tracking-tight text-[#172033]">
            {children}
          </h2>
        ),
        h3: ({ children }) => (
          <h3 className="mt-3.5 mb-1.5 text-base font-semibold text-[#172033]">
            {children}
          </h3>
        ),
        p: ({ children }) => (
          <p className="mb-3 last:mb-0 leading-[1.68] text-[#172033]">
            {children}
          </p>
        ),
        ul: ({ children }) => (
          <ul className="mb-3 list-disc space-y-1.5 pl-5 text-[#172033]">
            {children}
          </ul>
        ),
        ol: ({ children }) => (
          <ol className="mb-3 list-decimal space-y-1.5 pl-5 text-[#172033]">
            {children}
          </ol>
        ),
        li: ({ children }) => <li className="leading-relaxed">{children}</li>,
        blockquote: ({ children }) => (
          <blockquote className="my-3 rounded-xl border border-[#C9CEB2] bg-[#F4F5E8]/80 px-4 py-3 text-sm text-[#526058]">
            {children}
          </blockquote>
        ),
        a: ({ href, children }) =>
          isSafeUrl(href) ? (
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-[#4E6B4B] underline decoration-[#789575]/50 underline-offset-2 hover:text-[#172033]"
            >
              {children}
            </a>
          ) : (
            <span>{children}</span>
          ),
        table: ({ children }) => (
          <div className="my-3 overflow-x-auto rounded-xl border border-[#C9CEB2]">
            <table className="w-full border-collapse text-left text-sm">{children}</table>
          </div>
        ),
        thead: ({ children }) => <thead className="bg-[#F4F5E8] text-[#172033]">{children}</thead>,
        th: ({ children }) => (
          <th className="border-b border-[#C9CEB2] px-3 py-2 font-semibold">{children}</th>
        ),
        td: ({ children }) => (
          <td className="border-b border-[#C9CEB2]/60 px-3 py-2 text-[#172033]">{children}</td>
        ),
        code: ({ className, children, node }) => {
          const match = /language-([a-zA-Z0-9_\-+]+)/.exec(className || '');
          const rawCode = String(children).replace(/\n$/, '');
          const isBlock = Boolean(match) || rawCode.includes('\n');

          if (!isBlock) {
            return (
              <code className="rounded bg-[#E5E8CE]/85 px-1.5 py-0.5 font-mono text-[0.86em] text-[#2F482D]">
                {children}
              </code>
            );
          }

          const language = (match?.[1] || '').toLowerCase();
          const meta =
            (node as { data?: { meta?: string } } | undefined)?.data?.meta || '';
          const filenameMatch = /(?:filename|file|title)=["']([^"']+)["']/i.exec(meta);
          const filename = filenameMatch?.[1];

          if (language === 'mermaid' || language === 'mmd') {
            return <MermaidDiagram chart={rawCode} />;
          }

          return (
            <CodeBlock
              code={rawCode}
              language={language}
              filename={filename}
              onOpenInPanel={onOpenInPanel}
            />
          );
        },
        pre: ({ children }) => <>{children}</>,
      }),
      [onOpenInPanel]
    );

    return (
      <div className="prose-sage text-[15px] break-words">
        <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
          {content}
        </ReactMarkdown>
      </div>
    );
  }
);
