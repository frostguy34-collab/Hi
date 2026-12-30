import React from 'react';
import { Check, Copy, ExternalLink, Loader2, Volume2, VolumeX } from 'lucide-react';
import type { ChatMessage, GeneratedImageMeta } from '../../shared/types.ts';
import { BrandEmblem } from './BrandEmblem.tsx';
import { GeneratedImageCard } from './GeneratedImageCard.tsx';
import { MarkdownRenderer } from './MarkdownRenderer.tsx';
import { VisualEssenceCard } from './VisualEssenceCard.tsx';

interface ChatMessageItemProps {
  message: ChatMessage;
  isGenerating: boolean;
  isCopied: boolean;
  isSpeaking: boolean;
  onCopy: (id: string, text: string) => void;
  onSpeak: (text: string, id: string) => void;
  onRetryImage: (meta: GeneratedImageMeta) => void;
  onOpenInPanel: (filename: string, language: string, code: string) => void;
}

export const ChatMessageItem: React.FC<ChatMessageItemProps> = React.memo(
  function ChatMessageItem({
    message: msg,
    isGenerating,
    isCopied,
    isSpeaking,
    onCopy,
    onSpeak,
    onRetryImage,
    onOpenInPanel,
  }) {
    if (msg.role === 'user') {
      return (
        <div className="chat-row-opt flex justify-end">
          <div className="max-w-[85%] space-y-2 rounded-2xl border border-[#C9CEB2] bg-[#F4F5E8] px-4 py-3 text-[15px] leading-relaxed text-[#172033]">
            {msg.localAttachments && msg.localAttachments.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {msg.localAttachments.map((att) =>
                  att.kind === 'image' && att.dataUrl ? (
                    <img
                      key={att.id}
                      src={att.dataUrl}
                      alt={att.name}
                      className="h-24 w-24 rounded-lg border border-[#C9CEB2] object-cover"
                    />
                  ) : (
                    <span
                      key={att.id}
                      className="rounded-md bg-[#E5E8CE] px-2 py-1 text-xs font-mono text-[#172033]"
                    >
                      {att.name}
                    </span>
                  )
                )}
              </div>
            )}
            {!msg.localAttachments?.length && msg.attachmentNames && msg.attachmentNames.length > 0 && (
              <div className="flex flex-wrap gap-1.5 text-xs text-[#526058]">
                {msg.attachmentNames.map((n, i) => (
                  <span key={`${n}-${i}`}>{n}</span>
                ))}
              </div>
            )}
            <div className="whitespace-pre-wrap break-words">{msg.content}</div>
          </div>
        </div>
      );
    }

    const showCalmSpinner = msg.isStreaming && !msg.content && !msg.imageMeta;

    return (
      <article className="chat-row-opt flex items-start gap-3">
        <div className="mt-0.5 shrink-0">
          <BrandEmblem size={28} className="rounded-lg shadow-none" />
        </div>
        <div className="min-w-0 flex-1">
          {msg.visualEssence && <VisualEssenceCard essence={msg.visualEssence} />}

          {showCalmSpinner && (
            <div className="inline-flex items-center gap-2 py-1 text-sm text-[#526058]">
              <Loader2 className="h-4 w-4 animate-spin text-[#789575]" />
              <span>{msg.statusLabel || 'Thinking…'}</span>
            </div>
          )}

          {msg.imageMeta && (
            <GeneratedImageCard
              meta={msg.imageMeta}
              onRetry={onRetryImage}
              disabled={isGenerating}
            />
          )}

          {msg.content && (
            <MarkdownRenderer content={msg.content} onOpenInPanel={onOpenInPanel} />
          )}

          {msg.sources && msg.sources.length > 0 && (
            <div className="mt-3 border-t border-[#C9CEB2]/70 pt-2.5">
              <div className="mb-1.5 text-[11px] font-medium text-[#526058]">Sources</div>
              <div className="flex flex-wrap gap-2">
                {msg.sources.map((src, i) => {
                  let host = src.url;
                  try {
                    host = new URL(src.url).hostname.replace(/^www\./, '');
                  } catch {
                    // keep raw url
                  }
                  return (
                    <a
                      key={`${src.url}-${i}`}
                      href={src.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex max-w-[260px] items-center gap-1 rounded-lg border border-[#C9CEB2] bg-[#F4F5E8] px-2.5 py-1 text-xs text-[#172033] transition-colors hover:bg-[#E5E8CE]"
                    >
                      <span className="truncate">{src.title || host}</span>
                      <ExternalLink className="h-3 w-3 shrink-0 text-[#5E785B]" />
                    </a>
                  );
                })}
              </div>
            </div>
          )}

          {!msg.isStreaming && msg.content && (
            <div className="mt-2 flex items-center gap-1">
              <button
                type="button"
                onClick={() => onCopy(msg.id, msg.content)}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-[#526058] transition-colors hover:bg-[#E5E8CE] hover:text-[#172033] cursor-pointer"
              >
                {isCopied ? (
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
              <button
                type="button"
                onClick={() => onSpeak(msg.content, msg.id)}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-[#526058] transition-colors hover:bg-[#E5E8CE] hover:text-[#172033] cursor-pointer"
              >
                {isSpeaking ? (
                  <>
                    <VolumeX className="h-3 w-3 text-[#5E785B]" />
                    Stop
                  </>
                ) : (
                  <>
                    <Volume2 className="h-3 w-3" />
                    Speak
                  </>
                )}
              </button>
            </div>
          )}
        </div>
      </article>
    );
  }
);
