import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowUp,
  AudioLines,
  FileCode2,
  Globe,
  Image as ImageIcon,
  Layers,
  Mic,
  MicOff,
  Paperclip,
  Plus,
  Square,
  X,
  Zap,
} from 'lucide-react';
import {
  ASPECT_RATIO_OPTIONS,
  MODE_LABELS,
  type AspectRatio,
  type AssistantMode,
  type PendingAttachment,
} from '../../shared/types.ts';
import { fileToResizedImageDataUrl } from '../lib/imageCrop.ts';
import { makeSafeId } from '../lib/firebase.ts';

interface ComposerProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onStop: () => void;
  isGenerating: boolean;
  mode: AssistantMode;
  onModeChange: (mode: AssistantMode) => void;
  aspectRatio: AspectRatio;
  onAspectRatioChange: (ratio: AspectRatio) => void;
  attachments: PendingAttachment[];
  onAddAttachment: (att: PendingAttachment) => void;
  onRemoveAttachment: (id: string) => void;
  ambientVoice: boolean;
  onToggleAmbientVoice: () => void;
  onTranscriptReady: (text: string) => void;
  autoFocus?: boolean;
  centered?: boolean;
}

const TEXT_EXTENSIONS =
  /\.(txt|md|markdown|html|htm|css|scss|js|jsx|mjs|cjs|ts|tsx|json|xml|svg|py|sql|yaml|yml|toml|csv|sh|env|mmd|mermaid)$/i;

export const Composer: React.FC<ComposerProps> = React.memo(function Composer({
  value,
  onChange,
  onSubmit,
  onStop,
  isGenerating,
  mode,
  onModeChange,
  aspectRatio,
  onAspectRatioChange,
  attachments,
  onAddAttachment,
  onRemoveAttachment,
  ambientVoice,
  onToggleAmbientVoice,
  onTranscriptReady,
  autoFocus = false,
  centered = false,
}) {
  const [plusOpen, setPlusOpen] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const plusRef = useRef<HTMLDivElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const speechRecRef = useRef<{ stop: () => void } | null>(null);

  const imageModeActive = mode === 'image';
  const researchModeActive = mode === 'research';

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (plusRef.current && !plusRef.current.contains(e.target as Node)) {
        setPlusOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  // Auto-grow textarea height smoothly up to 180px without forced thrashing
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    if (!value) {
      if (el.style.height !== '52px') el.style.height = '52px';
      return;
    }
    const id = requestAnimationFrame(() => {
      el.style.height = 'auto';
      el.style.height = `${Math.min(180, Math.max(52, el.scrollHeight))}px`;
    });
    return () => cancelAnimationFrame(id);
  }, [value]);

  const ingestFiles = useCallback(
    async (fileList: FileList | File[]) => {
      const files = Array.from(fileList).slice(0, 6);
      for (const file of files) {
        if (file.type.startsWith('image/')) {
          try {
            const dataUrl = await fileToResizedImageDataUrl(file);
            onAddAttachment({
              id: makeSafeId('att'),
              name: file.name || 'image.png',
              mimeType: file.type,
              kind: 'image',
              size: file.size,
              dataUrl,
            });
          } catch {
            setVoiceError('Could not read that image.');
          }
        } else if (
          file.type.startsWith('text/') ||
          file.type === 'application/json' ||
          TEXT_EXTENSIONS.test(file.name)
        ) {
          try {
            const textContent = (await file.text()).slice(0, 60_000);
            onAddAttachment({
              id: makeSafeId('att'),
              name: file.name || 'file.txt',
              mimeType: file.type || 'text/plain',
              kind: 'file',
              size: file.size,
              textContent,
            });
          } catch {
            setVoiceError('Could not read that file.');
          }
        }
      }
    },
    [onAddAttachment]
  );

  const handlePaste = useCallback(
    (e: React.ClipboardEvent) => {
      const items = e.clipboardData?.files;
      if (items && items.length > 0) {
        void ingestFiles(items);
      }
    },
    [ingestFiles]
  );

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setIsDragging(false);
      if (e.dataTransfer?.files?.length) {
        void ingestFiles(e.dataTransfer.files);
      }
    },
    [ingestFiles]
  );

  const stopListening = useCallback(() => {
    speechRecRef.current?.stop();
    speechRecRef.current = null;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    setIsListening(false);
  }, []);

  const startServerTranscribeFallback = useCallback(async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setVoiceError('Voice input is not supported in this browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : MediaRecorder.isTypeSupported('audio/mp4')
        ? 'audio/mp4'
        : '';
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      audioChunksRef.current = [];

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(audioChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        if (blob.size < 200) return;
        setIsTranscribing(true);
        try {
          const reader = new FileReader();
          const base64: string = await new Promise((resolve, reject) => {
            reader.onload = () => {
              const str = String(reader.result || '');
              const idx = str.indexOf(',');
              resolve(idx >= 0 ? str.slice(idx + 1) : str);
            };
            reader.onerror = () => reject(new Error('Read error'));
            reader.readAsDataURL(blob);
          });

          const res = await fetch('/api/voice/transcribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              audioBase64: base64,
              mimeType: recorder.mimeType || 'audio/webm',
            }),
          });
          const data = (await res.json()) as { text?: string; error?: string };
          if (res.ok && data.text) {
            onTranscriptReady(data.text);
          } else {
            setVoiceError(data.error || 'Could not transcribe audio.');
          }
        } catch {
          setVoiceError('Voice transcription failed.');
        } finally {
          setIsTranscribing(false);
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsListening(true);
      setVoiceError(null);
    } catch {
      setVoiceError('Microphone access was denied.');
    }
  }, [onTranscriptReady]);

  const toggleDictation = useCallback(() => {
    setVoiceError(null);
    if (isListening) {
      stopListening();
      return;
    }

    const w = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        continuous: boolean;
        onresult: ((e: { results: ArrayLike<{ 0: { transcript: string } }> }) => void) | null;
        onerror: (() => void) | null;
        onend: (() => void) | null;
        start: () => void;
        stop: () => void;
      };
      webkitSpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        continuous: boolean;
        onresult: ((e: { results: ArrayLike<{ 0: { transcript: string } }> }) => void) | null;
        onerror: (() => void) | null;
        onend: (() => void) | null;
        start: () => void;
        stop: () => void;
      };
    };

    const SpeechRec = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SpeechRec) {
      void startServerTranscribeFallback();
      return;
    }

    try {
      const rec = new SpeechRec();
      rec.lang = 'en-US';
      rec.interimResults = false;
      rec.continuous = false;
      rec.onresult = (e) => {
        let transcript = '';
        for (let i = 0; i < e.results.length; i++) {
          transcript += e.results[i][0]?.transcript || '';
        }
        if (transcript.trim()) {
          onTranscriptReady(transcript.trim());
        }
      };
      rec.onerror = () => {
        setIsListening(false);
        speechRecRef.current = null;
        // Fallback to server-side transcription if browser speech engine errors
        void startServerTranscribeFallback();
      };
      rec.onend = () => {
        setIsListening(false);
        speechRecRef.current = null;
      };
      speechRecRef.current = rec;
      rec.start();
      setIsListening(true);
    } catch {
      void startServerTranscribeFallback();
    }
  }, [isListening, onTranscriptReady, startServerTranscribeFallback, stopListening]);

  // Clear stale voice errors quietly
  useEffect(() => {
    if (!voiceError) return;
    const t = window.setTimeout(() => setVoiceError(null), 4000);
    return () => window.clearTimeout(t);
  }, [voiceError]);

  const canSend = value.trim().length > 0 || attachments.length > 0;

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={handleDrop}
      className={`relative mx-auto w-full rounded-2xl border bg-white/95 shadow-[0_14px_38px_-22px_rgba(23,32,51,0.22)] transition-colors ${
        centered ? 'max-w-[720px]' : 'max-w-[820px]'
      } ${isDragging ? 'border-[#789575] ring-2 ring-[#789575]/30' : 'border-[#C9CEB2]'}`}
    >
      {/* Hidden pickers */}
      <input
        ref={imageInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files) void ingestFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".txt,.md,.html,.htm,.css,.js,.jsx,.ts,.tsx,.json,.svg,.py,.sql,.csv,.yaml,.yml,.mmd,.mermaid"
        className="hidden"
        onChange={(e) => {
          if (e.target.files) void ingestFiles(e.target.files);
          e.target.value = '';
        }}
      />

      {/* Uploaded pending attachment chips (never auto-generated images) */}
      {attachments.length > 0 && (
        <div className="flex flex-wrap gap-2 px-4 pt-3.5">
          {attachments.map((att) => (
            <div
              key={att.id}
              className="flex items-center gap-2 rounded-xl border border-[#C9CEB2] bg-[#F4F5E8] px-2.5 py-1.5 text-xs text-[#172033]"
            >
              {att.kind === 'image' && att.dataUrl ? (
                <img
                  src={att.dataUrl}
                  alt={att.name}
                  className="h-7 w-7 rounded-md object-cover"
                />
              ) : (
                <FileCode2 className="h-4 w-4 text-[#5E785B]" />
              )}
              <span className="max-w-[140px] truncate font-medium">{att.name}</span>
              <button
                type="button"
                aria-label={`Remove ${att.name}`}
                onClick={() => onRemoveAttachment(att.id)}
                className="rounded p-0.5 text-[#526058] hover:bg-[#E5E8CE] hover:text-[#172033] cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Textarea */}
      <textarea
        ref={textareaRef}
        rows={1}
        autoFocus={autoFocus}
        value={value}
        onPaste={handlePaste}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            if (!isGenerating && canSend) {
              onSubmit();
            }
          }
        }}
        placeholder={
          imageModeActive
            ? 'Describe the image you want to create…'
            : researchModeActive
            ? 'Ask anything to search and synthesize from the web…'
            : 'Message Anti Code, paste code, or drop an image…'
        }
        className="block max-h-[180px] min-h-[52px] w-full resize-none bg-transparent px-4 pt-3.5 pb-2 text-[15px] leading-relaxed text-[#172033] placeholder-[#6B766E] outline-none"
      />

      {/* Compact aspect ratio row when Image mode toggle is active */}
      {imageModeActive && (
        <div className="flex flex-wrap items-center gap-1.5 px-4 pb-2">
          <span className="mr-1 text-[11px] font-medium text-[#526058]">Aspect ratio</span>
          {ASPECT_RATIO_OPTIONS.map((ratio) => (
            <button
              key={ratio}
              type="button"
              onClick={() => onAspectRatioChange(ratio)}
              className={`rounded-lg px-2.5 py-1 text-xs font-medium tabular-nums transition-colors cursor-pointer ${
                aspectRatio === ratio
                  ? 'bg-[#789575] text-white'
                  : 'bg-[#F4F5E8] text-[#172033] hover:bg-[#E5E8CE]'
              }`}
            >
              {ratio}
            </button>
          ))}
        </div>
      )}

      {/* Toolbar inside composer */}
      <div className="flex items-center justify-between gap-2 px-3 pb-3 pt-1">
        <div className="flex flex-wrap items-center gap-1">
          {/* "+" menu */}
          <div ref={plusRef} className="relative">
            <button
              type="button"
              onClick={() => setPlusOpen((v) => !v)}
              aria-label="Open composer menu"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#172033] transition-colors hover:bg-[#E5E8CE] cursor-pointer"
            >
              <Plus className="h-4.5 w-4.5" />
            </button>

            {plusOpen && (
              <div className="absolute bottom-full left-0 z-30 mb-2 w-60 rounded-xl border border-[#C9CEB2] bg-[#F4F5E8] p-1.5 shadow-xl">
                <button
                  type="button"
                  onClick={() => {
                    setPlusOpen(false);
                    imageInputRef.current?.click();
                  }}
                  className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-[#172033] hover:bg-[#E5E8CE] cursor-pointer"
                >
                  <ImageIcon className="h-4 w-4 text-[#5E785B]" />
                  <span>Add picture</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPlusOpen(false);
                    fileInputRef.current?.click();
                  }}
                  className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-[#172033] hover:bg-[#E5E8CE] cursor-pointer"
                >
                  <Paperclip className="h-4 w-4 text-[#5E785B]" />
                  <span>Add file</span>
                </button>

                <div className="my-1.5 border-t border-[#C9CEB2]/80" />
                <div className="px-2.5 pb-1 text-[11px] font-medium text-[#526058]">Mode</div>
                {(
                  [
                    { id: 'standard', icon: Zap },
                    { id: 'architecture', icon: Layers },
                    { id: 'research', icon: Globe },
                    { id: 'image', icon: ImageIcon },
                  ] as Array<{ id: AssistantMode; icon: React.ComponentType<{ className?: string }> }>
                ).map(({ id, icon: Icon }) => {
                  const selected = mode === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => {
                        onModeChange(id);
                        setPlusOpen(false);
                      }}
                      className={`flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors cursor-pointer ${
                        selected ? 'bg-[#E5E8CE] text-[#172033]' : 'text-[#172033] hover:bg-[#E5E8CE]/60'
                      }`}
                    >
                      <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#5E785B]" />
                      <div className="min-w-0">
                        <div className="text-xs font-medium">{MODE_LABELS[id].title}</div>
                        <div className="truncate text-[11px] text-[#526058]">
                          {MODE_LABELS[id].subtitle}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Direct attach picture button */}
          <button
            type="button"
            title="Attach picture"
            aria-label="Attach picture"
            onClick={() => imageInputRef.current?.click()}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#526058] transition-colors hover:bg-[#E5E8CE] hover:text-[#172033] cursor-pointer"
          >
            <ImageIcon className="h-4 w-4" />
          </button>

          {/* Direct attach file button */}
          <button
            type="button"
            title="Attach code or text file"
            aria-label="Attach file"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#526058] transition-colors hover:bg-[#E5E8CE] hover:text-[#172033] cursor-pointer"
          >
            <Paperclip className="h-4 w-4" />
          </button>

          {/* Research toggle button */}
          <button
            type="button"
            onClick={() => onModeChange(researchModeActive ? 'standard' : 'research')}
            className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              researchModeActive
                ? 'bg-[#789575] text-white'
                : 'text-[#526058] hover:bg-[#E5E8CE] hover:text-[#172033]'
            }`}
          >
            <Globe className="h-3.5 w-3.5" />
            <span>Research</span>
          </button>

          {/* Image toggle button */}
          <button
            type="button"
            onClick={() => onModeChange(imageModeActive ? 'standard' : 'image')}
            className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              imageModeActive
                ? 'bg-[#789575] text-white'
                : 'text-[#526058] hover:bg-[#E5E8CE] hover:text-[#172033]'
            }`}
          >
            <ImageIcon className="h-3.5 w-3.5" />
            <span>Image</span>
          </button>
        </div>

        {/* Right voice & send buttons */}
        <div className="flex shrink-0 items-center gap-1.5">
          {/* Hands-free ambient voice mode */}
          <button
            type="button"
            title={ambientVoice ? 'Ambient voice mode on' : 'Enable hands-free ambient voice mode'}
            aria-label="Toggle ambient voice mode"
            onClick={onToggleAmbientVoice}
            className={`inline-flex h-8 w-8 items-center justify-center rounded-lg transition-colors cursor-pointer ${
              ambientVoice
                ? 'bg-[#789575] text-white'
                : 'text-[#526058] hover:bg-[#E5E8CE] hover:text-[#172033]'
            }`}
          >
            <AudioLines className="h-4 w-4" />
          </button>

          {/* Dictation mic button */}
          <button
            type="button"
            title={isListening ? 'Stop dictation' : isTranscribing ? 'Transcribing…' : 'Voice dictation'}
            aria-label="Voice dictation"
            disabled={isTranscribing}
            onClick={toggleDictation}
            className={`inline-flex h-8 w-8 items-center justify-center rounded-lg transition-colors cursor-pointer disabled:opacity-50 ${
              isListening
                ? 'bg-[#172033] text-white'
                : 'text-[#526058] hover:bg-[#E5E8CE] hover:text-[#172033]'
            }`}
          >
            {isListening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
          </button>

          {/* Round sage Send / Stop button */}
          {isGenerating ? (
            <button
              type="button"
              onClick={onStop}
              aria-label="Stop generating"
              className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-[#172033] text-white transition-colors hover:bg-[#2a3650] cursor-pointer"
            >
              <Square className="h-3.5 w-3.5 fill-current" />
            </button>
          ) : (
            <button
              type="button"
              disabled={!canSend}
              onClick={onSubmit}
              aria-label="Send message"
              className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-[#789575] text-white transition-colors hover:bg-[#5E785B] disabled:opacity-40 cursor-pointer"
            >
              <ArrowUp className="h-4.5 w-4.5" />
            </button>
          )}
        </div>
      </div>

      {voiceError && (
        <div className="border-t border-[#C9CEB2]/60 px-4 py-1.5 text-[11px] text-[#526058]">
          {voiceError}
        </div>
      )}
    </div>
  );
});
