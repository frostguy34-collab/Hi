import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  Code2,
  Copy,
  Eye,
  Images,
  Maximize2,
  Minimize2,
  Monitor,
  RotateCw,
  Smartphone,
  Tablet,
  Terminal,
  Wrench,
  X,
} from 'lucide-react';
import type {
  ArtifactFile,
  AstInspectionResult,
  AstRefactorAction,
  AstRefactorResult,
  ConsoleEntry,
  StoredAsset,
} from '../../shared/types.ts';
import { buildSandboxedPreviewHtml } from '../lib/artifacts.ts';
import { MarkdownRenderer } from './MarkdownRenderer.tsx';
import { MermaidDiagram } from './MermaidDiagram.tsx';
import { SyntaxCodeBlock } from './SyntaxCodeBlock.tsx';

interface ArtifactPanelProps {
  open: boolean;
  onClose: () => void;
  files: ArtifactFile[];
  activeFileId: string | null;
  onSelectFile: (id: string) => void;
  onUpdateFileContent: (id: string, content: string) => void;
  assets: StoredAsset[];
  onAskAiToFix: (errorSummary: string, file: ArtifactFile) => void;
}

type PanelTab = 'preview' | 'code' | 'assets' | 'ast';
type ViewportSize = 'desktop' | 'tablet' | 'mobile';

const VIEWPORT_WIDTH: Record<ViewportSize, string> = {
  desktop: '100%',
  tablet: '768px',
  mobile: '390px',
};

const JS_TS_LANGS = new Set(['js', 'javascript', 'ts', 'typescript', 'jsx', 'tsx']);

export const ArtifactPanel: React.FC<ArtifactPanelProps> = ({
  open,
  onClose,
  files,
  activeFileId,
  onSelectFile,
  onUpdateFileContent,
  assets,
  onAskAiToFix,
}) => {
  const [tab, setTab] = useState<PanelTab>('preview');
  const [viewport, setViewport] = useState<ViewportSize>('desktop');
  const [fullscreen, setFullscreen] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [copied, setCopied] = useState(false);
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [consoleLogs, setConsoleLogs] = useState<ConsoleEntry[]>([]);
  const [copiedAssetToken, setCopiedAssetToken] = useState<string | null>(null);

  const [astResult, setAstResult] = useState<AstInspectionResult | null>(null);
  const [astLoading, setAstLoading] = useState(false);
  const [refactorSummary, setRefactorSummary] = useState<string[]>([]);

  const activeFile = useMemo(
    () => files.find((f) => f.id === activeFileId) || files[0] || null,
    [files, activeFileId]
  );

  const isJsTs = Boolean(activeFile && JS_TS_LANGS.has(activeFile.language.toLowerCase()));
  const isMarkdown = Boolean(activeFile && ['md', 'markdown'].includes(activeFile.language.toLowerCase()));
  const isMermaid = Boolean(activeFile && ['mermaid', 'mmd'].includes(activeFile.language.toLowerCase()));

  const previewHtml = useMemo(
    () => buildSandboxedPreviewHtml(files, activeFile, assets),
    [files, activeFile, assets]
  );

  // Capture sandboxed iframe console logs and runtime errors
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      const data = e.data;
      if (!data || data.__anticode_console !== true) return;
      const level = (['log', 'warn', 'error', 'info'].includes(data.level)
        ? data.level
        : 'log') as ConsoleEntry['level'];
      const entry: ConsoleEntry = {
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        level,
        message: String(data.message || '').slice(0, 1000),
        timestampMs: Date.now(),
      };
      setConsoleLogs((prev) => [...prev.slice(-49), entry]);
      if (level === 'error') {
        setConsoleOpen(true);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const handleRefresh = useCallback(() => {
    setConsoleLogs([]);
    setRefreshKey((k) => k + 1);
  }, []);

  // Reset console whenever previewed file changes
  useEffect(() => {
    setConsoleLogs([]);
    setRefactorSummary([]);
    setAstResult(null);
  }, [activeFile?.id]);

  const handleCopy = useCallback(() => {
    if (!activeFile) return;
    void navigator.clipboard.writeText(activeFile.content).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    });
  }, [activeFile]);

  const runAstInspect = useCallback(async () => {
    if (!activeFile) return;
    setAstLoading(true);
    setRefactorSummary([]);
    try {
      const res = await fetch('/api/ast/inspect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: activeFile.content }),
      });
      const data = (await res.json()) as AstInspectionResult;
      setAstResult(data);
    } catch {
      setAstResult({
        valid: false,
        error: 'Could not reach AST inspector.',
        stats: {
          lines: 0,
          functions: 0,
          classes: 0,
          imports: 0,
          exports: 0,
          jsxElements: 0,
          consoleLogs: 0,
          varDeclarations: 0,
          complexityEstimate: 0,
        },
        symbols: [],
        suggestions: [],
      });
    } finally {
      setAstLoading(false);
    }
  }, [activeFile]);

  const runAstRefactor = useCallback(
    async (action: AstRefactorAction) => {
      if (!activeFile) return;
      setAstLoading(true);
      try {
        const res = await fetch('/api/ast/refactor', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: activeFile.content, action }),
        });
        const data = (await res.json()) as AstRefactorResult;
        if (data.error) {
          setRefactorSummary([`Error: ${data.error}`]);
        } else {
          setRefactorSummary(data.summary);
          if (data.changed) {
            onUpdateFileContent(activeFile.id, data.code);
            // Refresh inspection after refactor
            const inspectRes = await fetch('/api/ast/inspect', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ code: data.code }),
            });
            setAstResult((await inspectRes.json()) as AstInspectionResult);
          }
        }
      } catch {
        setRefactorSummary(['Unable to apply refactor right now.']);
      } finally {
        setAstLoading(false);
      }
    },
    [activeFile, onUpdateFileContent]
  );

  useEffect(() => {
    if (tab === 'ast' && isJsTs && activeFile && !astResult) {
      void runAstInspect();
    }
  }, [tab, isJsTs, activeFile, astResult, runAstInspect]);

  if (!open) return null;

  const errorLogs = consoleLogs.filter((l) => l.level === 'error');

  return (
    <section
      style={{ contain: 'layout style' }}
      className={
        fullscreen
          ? 'fixed inset-0 z-50 flex flex-col bg-[#F4F5E8]'
          : 'relative z-10 flex h-full w-full flex-col border-l border-[#C9CEB2] bg-[#F4F5E8] lg:w-[48%] lg:min-w-[420px] xl:w-[50%]'
      }
    >
      {/* Top toolbar */}
      <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-[#C9CEB2] px-3">
        {/* Tabs */}
        <div className="flex items-center gap-1 rounded-lg bg-[#E5E8CE]/75 p-0.5">
          <button
            type="button"
            onClick={() => setTab('preview')}
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
              tab === 'preview' ? 'bg-white text-[#172033] shadow-xs' : 'text-[#526058] hover:text-[#172033]'
            }`}
          >
            <Eye className="h-3.5 w-3.5" />
            Preview
          </button>
          <button
            type="button"
            onClick={() => setTab('code')}
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
              tab === 'code' ? 'bg-white text-[#172033] shadow-xs' : 'text-[#526058] hover:text-[#172033]'
            }`}
          >
            <Code2 className="h-3.5 w-3.5" />
            Code
          </button>
          {isJsTs && (
            <button
              type="button"
              onClick={() => setTab('ast')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                tab === 'ast' ? 'bg-white text-[#172033] shadow-xs' : 'text-[#526058] hover:text-[#172033]'
              }`}
            >
              <Wrench className="h-3.5 w-3.5" />
              AST
            </button>
          )}
          <button
            type="button"
            onClick={() => setTab('assets')}
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
              tab === 'assets' ? 'bg-white text-[#172033] shadow-xs' : 'text-[#526058] hover:text-[#172033]'
            }`}
          >
            <Images className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Assets</span>
          </button>
        </div>

        {/* Viewport & utility buttons */}
        <div className="flex items-center gap-1 shrink-0">
          {tab === 'preview' && (
            <div className="hidden sm:flex items-center gap-0.5 rounded-lg bg-[#E5E8CE]/60 p-0.5 mr-1">
              {(
                [
                  { id: 'desktop', icon: Monitor, label: 'Desktop' },
                  { id: 'tablet', icon: Tablet, label: 'Tablet' },
                  { id: 'mobile', icon: Smartphone, label: 'Mobile' },
                ] as Array<{ id: ViewportSize; icon: React.ComponentType<{ className?: string }>; label: string }>
              ).map(({ id, icon: Icon, label }) => (
                <button
                  key={id}
                  type="button"
                  title={label}
                  aria-label={label}
                  onClick={() => setViewport(id)}
                  className={`rounded-md p-1.5 transition-colors cursor-pointer ${
                    viewport === id ? 'bg-white text-[#172033] shadow-xs' : 'text-[#526058] hover:text-[#172033]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                </button>
              ))}
            </div>
          )}

          {tab === 'preview' && (
            <button
              type="button"
              title="Refresh preview"
              aria-label="Refresh preview"
              onClick={handleRefresh}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#526058] hover:bg-[#E5E8CE] hover:text-[#172033] cursor-pointer"
            >
              <RotateCw className="h-3.5 w-3.5" />
            </button>
          )}

          {activeFile && (
            <button
              type="button"
              title="Copy code"
              aria-label="Copy code"
              onClick={handleCopy}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#526058] hover:bg-[#E5E8CE] hover:text-[#172033] cursor-pointer"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-[#5E785B]" /> : <Copy className="h-3.5 w-3.5" />}
            </button>
          )}

          <button
            type="button"
            title={fullscreen ? 'Exit fullscreen' : 'Fullscreen'}
            aria-label={fullscreen ? 'Exit fullscreen' : 'Fullscreen'}
            onClick={() => setFullscreen((v) => !v)}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#526058] hover:bg-[#E5E8CE] hover:text-[#172033] cursor-pointer"
          >
            {fullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
          </button>

          <button
            type="button"
            title="Close panel"
            aria-label="Close panel"
            onClick={() => {
              setFullscreen(false);
              onClose();
            }}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#526058] hover:bg-[#E5E8CE] hover:text-[#172033] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* File switcher */}
      {files.length > 0 && tab !== 'assets' && (
        <div className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-[#C9CEB2]/80 bg-[#E5E8CE]/40 px-3 py-1.5">
          {files.map((f) => {
            const active = activeFile?.id === f.id;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => onSelectFile(f.id)}
                className={`rounded-md px-2.5 py-1 font-mono text-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-white font-medium text-[#172033] border border-[#C9CEB2]'
                    : 'text-[#526058] hover:bg-white/60 hover:text-[#172033]'
                }`}
              >
                {f.name}
              </button>
            );
          })}
        </div>
      )}

      {/* Body */}
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        {tab === 'preview' && (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex flex-1 justify-center overflow-auto bg-[#E5E8CE]/45 p-2 sm:p-3">
              {!activeFile ? (
                <div className="flex h-full items-center justify-center text-sm text-[#526058]">
                  Generated apps, diagrams, and Markdown documents appear here.
                </div>
              ) : isMarkdown ? (
                <div className="w-full max-w-3xl overflow-y-auto rounded-xl border border-[#C9CEB2] bg-white p-6">
                  <MarkdownRenderer content={activeFile.content} />
                </div>
              ) : isMermaid ? (
                <div className="w-full max-w-3xl overflow-y-auto rounded-xl border border-[#C9CEB2] bg-white p-6">
                  <MermaidDiagram chart={activeFile.content} />
                </div>
              ) : (
                <div
                  className="h-full overflow-hidden rounded-xl border border-[#C9CEB2] bg-white shadow-xs transition-[width] duration-200"
                  style={{ width: VIEWPORT_WIDTH[viewport], maxWidth: '100%' }}
                >
                  <iframe
                    key={`${activeFile.id}-${refreshKey}`}
                    title={`Live preview: ${activeFile.name}`}
                    sandbox="allow-scripts"
                    srcDoc={previewHtml}
                    className="h-full w-full border-0 bg-white"
                  />
                </div>
              )}
            </div>

            {/* Sandboxed console drawer */}
            {!isMarkdown && !isMermaid && activeFile && (
              <div className="shrink-0 border-t border-[#C9CEB2] bg-[#FAFBF3]">
                <div className="flex items-center justify-between px-3 py-1.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setConsoleOpen((v) => !v)}
                    className="inline-flex items-center gap-1.5 font-medium text-[#172033] cursor-pointer"
                  >
                    <Terminal className="h-3.5 w-3.5 text-[#5E785B]" />
                    <span>Console</span>
                    {consoleLogs.length > 0 && (
                      <span className="tabular-nums text-[#526058]">({consoleLogs.length})</span>
                    )}
                    {errorLogs.length > 0 && (
                      <span className="font-semibold text-[#A13B32]">
                        · {errorLogs.length} error{errorLogs.length === 1 ? '' : 's'}
                      </span>
                    )}
                  </button>

                  <div className="flex items-center gap-2">
                    {errorLogs.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          const summary = errorLogs.map((e) => e.message).slice(0, 5).join('\n');
                          onAskAiToFix(summary, activeFile);
                        }}
                        className="rounded-md bg-[#789575] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#5E785B] cursor-pointer"
                      >
                        Ask AI to fix
                      </button>
                    )}
                    {consoleLogs.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setConsoleLogs([])}
                        className="text-[11px] text-[#526058] hover:text-[#172033] cursor-pointer"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>

                {consoleOpen && (
                  <div className="max-h-36 overflow-y-auto border-t border-[#C9CEB2]/70 px-3 py-2 font-mono text-[11px]">
                    {consoleLogs.length === 0 ? (
                      <div className="text-[#526058]">No console messages yet.</div>
                    ) : (
                      consoleLogs.map((entry) => (
                        <div
                          key={entry.id}
                          className={`border-b border-[#C9CEB2]/40 py-1 last:border-b-0 ${
                            entry.level === 'error'
                              ? 'text-[#A13B32]'
                              : entry.level === 'warn'
                              ? 'text-[#8A5A1A]'
                              : 'text-[#172033]'
                          }`}
                        >
                          <span className="mr-2 uppercase text-[10px] opacity-70">{entry.level}</span>
                          <span className="break-all">{entry.message}</span>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {tab === 'code' && (
          <div className="min-h-0 flex-1 overflow-auto bg-[#FAFBF3]">
            {activeFile ? (
              <SyntaxCodeBlock code={activeFile.content} language={activeFile.language} />
            ) : (
              <div className="p-6 text-sm text-[#526058]">No file selected yet.</div>
            )}
          </div>
        )}

        {tab === 'ast' && activeFile && (
          <div className="min-h-0 flex-1 overflow-y-auto p-4 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#C9CEB2]">
              <div>
                <h3 className="font-semibold text-[#172033]">AST Inspector & Refactor</h3>
                <p className="text-xs text-[#526058]">{activeFile.name}</p>
              </div>
              <button
                type="button"
                disabled={astLoading}
                onClick={() => void runAstInspect()}
                className="rounded-lg bg-[#789575] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#5E785B] disabled:opacity-50 cursor-pointer"
              >
                {astLoading ? 'Inspecting…' : 'Inspect'}
              </button>
            </div>

            {/* Refactor actions */}
            <div className="mt-4">
              <div className="text-xs font-medium text-[#526058] mb-2">Quick refactors</div>
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    { id: 'var-to-const-let', label: 'var → const/let' },
                    { id: 'strip-console-logs', label: 'Remove console.log' },
                    { id: 'add-jsdoc', label: 'Add JSDoc' },
                    { id: 'arrow-functions', label: 'Arrow functions' },
                    { id: 'cleanup-unused', label: 'Remove unused vars' },
                  ] as Array<{ id: AstRefactorAction; label: string }>
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    disabled={astLoading}
                    onClick={() => void runAstRefactor(item.id)}
                    className="rounded-lg border border-[#C9CEB2] bg-white px-2.5 py-1.5 text-xs font-medium text-[#172033] hover:bg-[#E5E8CE] disabled:opacity-50 cursor-pointer"
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            {refactorSummary.length > 0 && (
              <div className="mt-3 rounded-xl border border-[#C9CEB2] bg-white px-3.5 py-2.5 text-xs text-[#172033]">
                {refactorSummary.map((line, i) => (
                  <div key={i}>{line}</div>
                ))}
              </div>
            )}

            {astResult && (
              <div className="mt-4 space-y-4">
                {!astResult.valid ? (
                  <div className="rounded-xl border border-[#D8A7A2] bg-[#FCF3F2] p-3 text-xs text-[#A13B32]">
                    {astResult.error}
                    {astResult.errorLine ? ` (line ${astResult.errorLine})` : ''}
                  </div>
                ) : (
                  <>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                      {[
                        ['Lines', astResult.stats.lines],
                        ['Functions', astResult.stats.functions],
                        ['Imports', astResult.stats.imports],
                        ['Complexity', astResult.stats.complexityEstimate],
                      ].map(([label, val]) => (
                        <div key={String(label)} className="rounded-xl border border-[#C9CEB2] bg-white p-3">
                          <div className="text-[11px] text-[#526058]">{label}</div>
                          <div className="mt-0.5 font-mono text-lg font-semibold text-[#172033] tabular-nums">
                            {val}
                          </div>
                        </div>
                      ))}
                    </div>

                    {astResult.suggestions.length > 0 && (
                      <div className="rounded-xl border border-[#C9CEB2] bg-white p-3.5">
                        <div className="text-xs font-semibold text-[#172033] mb-1.5">Suggestions</div>
                        <ul className="space-y-1 text-xs text-[#526058] list-disc list-inside">
                          {astResult.suggestions.map((s, idx) => (
                            <li key={idx}>{s}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    <div className="rounded-xl border border-[#C9CEB2] bg-white overflow-hidden">
                      <div className="border-b border-[#C9CEB2] bg-[#F4F5E8] px-3.5 py-2 text-xs font-semibold text-[#172033]">
                        Symbols ({astResult.symbols.length})
                      </div>
                      <div className="divide-y divide-[#C9CEB2]/60 max-h-64 overflow-y-auto">
                        {astResult.symbols.map((sym, idx) => (
                          <div
                            key={`${sym.name}-${sym.line}-${idx}`}
                            className="flex items-center justify-between gap-2 px-3.5 py-2 text-xs"
                          >
                            <span className="truncate font-mono text-[#172033]">{sym.name}</span>
                            <span className="shrink-0 text-[#526058] tabular-nums">
                              {sym.kind} · L{sym.line}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        )}

        {tab === 'assets' && (
          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            <h3 className="text-sm font-semibold text-[#172033]">Workspace Assets</h3>
            <p className="mt-1 text-xs text-[#526058]">
              Copy a token to embed local images inside your live HTML preview.
            </p>
            {assets.length === 0 ? (
              <div className="mt-6 rounded-xl border border-dashed border-[#C9CEB2] bg-white/60 p-6 text-center text-xs text-[#526058]">
                Uploaded pictures and generated images for this chat appear here.
              </div>
            ) : (
              <div className="mt-4 grid grid-cols-2 gap-3">
                {assets.map((asset) => {
                  const group = assets.filter((a) => a.kind === asset.kind);
                  const idx = group.indexOf(asset) + 1;
                  const token = `asset://${asset.kind}-${idx}`;
                  return (
                    <div
                      key={asset.id}
                      className="overflow-hidden rounded-xl border border-[#C9CEB2] bg-white"
                    >
                      <img
                        src={asset.dataUrl}
                        alt={asset.name}
                        referrerPolicy="no-referrer"
                        className="h-28 w-full object-cover bg-[#E5E8CE]"
                      />
                      <div className="p-2.5">
                        <div className="truncate text-xs font-medium text-[#172033]">
                          {asset.name}
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard.writeText(token).then(() => {
                              setCopiedAssetToken(asset.id);
                              window.setTimeout(() => setCopiedAssetToken(null), 1400);
                            });
                          }}
                          className="mt-1.5 inline-flex w-full items-center justify-center gap-1 rounded-md bg-[#F4F5E8] px-2 py-1 font-mono text-[11px] text-[#5E785B] hover:bg-[#E5E8CE] cursor-pointer"
                        >
                          {copiedAssetToken === asset.id ? (
                            <>
                              <Check className="h-3 w-3" />
                              Copied
                            </>
                          ) : (
                            <>
                              <Copy className="h-3 w-3" />
                              {token}
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
};
