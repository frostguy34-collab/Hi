import React, { useMemo } from 'react';
import hljs from 'highlight.js/lib/core';
import javascript from 'highlight.js/lib/languages/javascript';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import css from 'highlight.js/lib/languages/css';
import json from 'highlight.js/lib/languages/json';
import python from 'highlight.js/lib/languages/python';
import bash from 'highlight.js/lib/languages/bash';
import sql from 'highlight.js/lib/languages/sql';
import markdown from 'highlight.js/lib/languages/markdown';

hljs.registerLanguage('javascript', javascript);
hljs.registerLanguage('js', javascript);
hljs.registerLanguage('jsx', javascript);
hljs.registerLanguage('typescript', typescript);
hljs.registerLanguage('ts', typescript);
hljs.registerLanguage('tsx', typescript);
hljs.registerLanguage('html', xml);
hljs.registerLanguage('htm', xml);
hljs.registerLanguage('xml', xml);
hljs.registerLanguage('svg', xml);
hljs.registerLanguage('css', css);
hljs.registerLanguage('json', json);
hljs.registerLanguage('python', python);
hljs.registerLanguage('py', python);
hljs.registerLanguage('bash', bash);
hljs.registerLanguage('sh', bash);
hljs.registerLanguage('sql', sql);
hljs.registerLanguage('markdown', markdown);
hljs.registerLanguage('md', markdown);

interface TokenNode {
  className?: string;
  text: string;
}

const ENTITY_MAP: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#x27;': "'",
  '&#39;': "'",
};

function decodeEntities(str: string): string {
  return str.indexOf('&') === -1
    ? str
    : str.replace(/&(?:amp|lt|gt|quot|#x27|#39);/g, (m) => ENTITY_MAP[m] || m);
}

/**
 * Fast, zero-DOMParser tokenizer converting highlight.js span markup into React tokens.
 * Avoids DOM allocation overhead and never uses dangerouslySetInnerHTML.
 */
function fastParseHljs(html: string): TokenNode[] {
  const tokens: TokenNode[] = [];
  const stack: string[] = [];
  const tagRe = /<span class="([^"]+)">|<\/span>/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tagRe.exec(html)) !== null) {
    if (match.index > lastIndex) {
      const text = decodeEntities(html.slice(lastIndex, match.index));
      if (text) {
        tokens.push({
          className: stack.length > 0 ? stack[stack.length - 1] : undefined,
          text,
        });
      }
    }
    if (match[1] !== undefined) {
      stack.push(match[1]);
    } else if (stack.length > 0) {
      stack.pop();
    }
    lastIndex = tagRe.lastIndex;
  }

  if (lastIndex < html.length) {
    const text = decodeEntities(html.slice(lastIndex));
    if (text) {
      tokens.push({
        className: stack.length > 0 ? stack[stack.length - 1] : undefined,
        text,
      });
    }
  }
  return tokens;
}

interface SyntaxCodeBlockProps {
  code: string;
  language?: string;
  className?: string;
}

export const SyntaxCodeBlock: React.FC<SyntaxCodeBlockProps> = React.memo(
  function SyntaxCodeBlock({ code, language = '', className = '' }) {
    const tokens = useMemo<TokenNode[]>(() => {
      // Skip expensive highlighting on very massive raw payloads (>40k chars) to keep 60fps
      if (code.length > 40_000) {
        return [{ text: code }];
      }
      const lang = language.trim().toLowerCase();
      try {
        if (lang && hljs.getLanguage(lang)) {
          const result = hljs.highlight(code, { language: lang, ignoreIllegals: true });
          return fastParseHljs(result.value);
        }
        return [{ text: code }];
      } catch {
        return [{ text: code }];
      }
    }, [code, language]);

    return (
      <pre
        className={`overflow-x-auto p-4 font-mono text-[13px] leading-relaxed text-[#1E293B] ${className}`}
      >
        <code className="hljs">
          {tokens.map((tok, i) =>
            tok.className ? (
              <span key={i} className={tok.className}>
                {tok.text}
              </span>
            ) : (
              tok.text
            )
          )}
        </code>
      </pre>
    );
  }
);
