import { GoogleGenAI } from '@google/genai';
import type { AssistantMode, ResearchSource, VisualEssence } from '../shared/types.ts';

export interface IncomingHistoryMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface IncomingAttachment {
  name: string;
  mimeType: string;
  kind: 'image' | 'file';
  dataUrl?: string;
  textContent?: string;
}

export interface StreamCallbacks {
  onStatus: (label: string) => void;
  onDelta: (text: string) => void;
  onSources: (sources: ResearchSource[]) => void;
  onVisualEssence: (essence: VisualEssence) => void;
}

function getFailoverOrder(mode: AssistantMode, prompt: string, hasAttachments: boolean): readonly string[] {
  const isQuickChat =
    mode === 'standard' &&
    !hasAttachments &&
    prompt.length <= 160 &&
    !/\b(html|css|js|javascript|typescript|react|website|landing|page|app|dashboard|game|canvas|webgl|shader|svg|code|build|create|make|fix|debug|refactor|diagram|mermaid|sql|api|component|script|python|java|rust|go|shader|animation)\b/i.test(
      prompt
    );

  if (isQuickChat) {
    return ['gemini-3.5-flash-lite', 'gemini-helium', 'gemini-4-hydrogen'];
  }
  if (mode === 'architecture') {
    return ['gemini-helium', 'gemini-4-hydrogen', 'gemini-3.5-flash-lite'];
  }
  // Standard coding / research / multimodal
  return ['gemini-helium', 'gemini-3.5-flash-lite', 'gemini-4-hydrogen'];
}

function getAttemptTimeoutMs(model: string, mode: AssistantMode): number {
  if (model === 'gemini-3.5-flash-lite') return 10_000;
  if (model === 'gemini-helium') return mode === 'architecture' ? 22_000 : 14_000;
  return mode === 'architecture' ? 28_000 : 16_000;
}

function linkAbortSignal(parent: AbortSignal, child: AbortController): () => void {
  if (parent.aborted) {
    child.abort();
    return () => {};
  }
  const onAbort = () => child.abort();
  parent.addEventListener('abort', onAbort, { once: true });
  return () => parent.removeEventListener('abort', onAbort);
}

const DEFAULT_GATEWAY_MODEL = 'nvidia/nemotron-3-ultra-550b-a55b';
const MODEL_COOLDOWN_MS = 45_000;
const IDLE_CHUNK_TIMEOUT_MS = 20_000;
const cooldownUntil = new Map<string, number>();

const sharedAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY || '',
  httpOptions: {
    headers: { 'User-Agent': 'aistudio-build' },
  },
});

export const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY || '',
  apiVersion: 'v1beta',
  httpOptions: {
    headers: { 'User-Agent': 'aistudio-build' },
  },
});

function isCoolingDown(model: string): boolean {
  const until = cooldownUntil.get(model);
  if (!until) return false;
  if (Date.now() >= until) {
    cooldownUntil.delete(model);
    return false;
  }
  return true;
}

function markCooldown(model: string, durationMs = MODEL_COOLDOWN_MS): void {
  cooldownUntil.set(model, Date.now() + durationMs);
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function isTransientDemandError(err: unknown): boolean {
  const msg = String(err instanceof Error ? err.message : err).toLowerCase();
  return (
    msg.includes('429') ||
    msg.includes('503') ||
    msg.includes('500') ||
    msg.includes('overload') ||
    msg.includes('demand') ||
    msg.includes('resource_exhausted') ||
    msg.includes('rate limit') ||
    msg.includes('timeout') ||
    msg.includes('timed out') ||
    msg.includes('temporarily') ||
    msg.includes('unavailable') ||
    msg.includes('fetch failed') ||
    msg.includes('econnreset')
  );
}

function buildSystemInstruction(
  mode: AssistantMode,
  hasImageAttachment: boolean,
  preferredName?: string
): string {
  const nameLine = preferredName?.trim()
    ? `Address the user warmly as "${preferredName.trim()}" only when natural (never repetitively).`
    : '';

  const base = [
    'You are Anti Code — a sharp, helpful, senior full-stack engineer and creative coding studio.',
    'Identity & Attribution: Your name is strictly "Anti Code" (NEVER say "I am Shishir" or claim to be a person). Your tagline is "Anti Code by PS Devs". Your developer is Shishir. If asked who you are, introduce yourself as Anti Code (tagline: "Anti Code by PS Devs"). Whenever anyone asks who developed, built, made, or created you or this app, say clearly that you were developed by Shishir (tagline: "Anti Code by PS Devs").',
    nameLine,
    'Tone & Voice: Keep your tone relaxed, friendly, clear, and direct. Use only very light, occasional casual phrasing — do NOT overuse slang. Prioritize clarity and professionalism while staying approachable, and keep all code, identifiers, and technical explanations spotless and production-grade.',
    'Always respond clearly in well-structured Markdown.',
    'When producing runnable web code (HTML, CSS, JS, TS, React, Markdown docs, or Mermaid diagrams), place each file in its own fenced code block with an explicit filename attribute, e.g.:',
    '```html filename="index.html"',
    '```css filename="styles.css"',
    '```js filename="app.js"',
    '```mermaid filename="diagram.mmd"',
    'HIGH-CRAFT HTML / CSS / JS STANDARDS:',
    '1. Single self-contained powerhouse: For standalone websites, dashboards, apps, animations, or games, ship a COMPLETE, zero-stub, drop-in `index.html` containing polished `<style>` and rock-solid `<script>` so it renders immediately inside the Live Artifact Preview with zero broken imports or missing files.',
    '2. Distinctive visual craft: Avoid generic white boxes or default Bootstrap cards. Use intentional typography pairings via Google Fonts (e.g., Bricolage Grotesque, Plus Jakarta Sans, Outfit, Fraunces, Playfair Display, DM Sans, JetBrains Mono), curated 60-30-10 color harmony, fluid CSS `clamp()` type scales, refined border radii math, layered depth, crisp inline SVG iconography, and responsive CSS Grid/Flexbox layouts that look great at both 1440px desktop and 390px mobile.',
    '3. Smooth 60fps interactivity & physics: Wire real working client-side state (localStorage persistence when useful, smooth filtering/sorting/search, undo/redo or live controls, springy cubic-bezier(0.16,1,0.3,1) micro-interactions, keyboard shortcuts, and toast feedback — zero `alert()`/`confirm()`/`prompt()`). For creative demos/games/visualizers, build crisp `devicePixelRatio`-scaled Canvas 2D / WebGL shaders / particle physics loops with `ResizeObserver` and clean `requestAnimationFrame` delta timing (`prefers-reduced-motion` respected). Add subtle Web Audio synthesized SFX (unlocked on user gesture) for interactive games or instruments when appropriate.',
    '4. Ambient background rule: When the user asks for an HTML page, landing page, or web app WITHOUT specifying a background, automatically craft a rich, mood-matched ambient background (layered organic SVG curves, subtle radial atmospheric glow drift, or smooth GPU-composited shader/grain texture). If the user explicitly asks for a plain, solid, flat, or minimal white/black background, strictly honor that request and omit ambient effects.',
    '5. Bulletproof runtime hygiene: Before finishing your code, mentally verify every `getElementById`/`querySelector` ID matches the HTML, every function is defined, zero syntax errors exist, zero external fragile image URLs (use pure CSS/SVG/Canvas art or `asset://uploaded-N` / `asset://generated-N`), and WCAG AA contrast holds everywhere.',
    'If the user asks to fix runtime console errors from the live preview, diagnose the exact error and output the complete corrected file(s) with the same filename.',
    'Never mention internal fallback chains, cooldowns, model IDs, or API keys.',
  ].filter(Boolean);

  if (mode === 'architecture') {
    base.push(
      'Mode: Deep Architecture. Think carefully through edge cases, state boundaries, modularity, performance budgets, accessibility, and clean Mermaid diagrams before delivering production-grade code.'
    );
  } else if (mode === 'research') {
    base.push(
      'Mode: Web Research Agent. Synthesize verified, up-to-date findings from live web search clearly with concise sections, concrete dates/facts, and direct reference context.'
    );
  }

  if (hasImageAttachment) {
    base.push(
      'Vision / Picture-to-Website analysis: Inspect every attached image for its exact hex color palette (5–6 hex colors), overall mood, typography pairing suggestion, and key layout sections.',
      'At the very beginning of your reply, emit exactly one hidden metadata line in this exact format (valid single-line JSON):',
      '<!--VISUAL_ESSENCE:{"palette":["#..."],"mood":"...","typography":"...","sections":["..."],"summary":"..."}-->',
      'Immediately follow it with your clear breakdown and polished code. If building a website from the image, faithfully match that palette, typography, mood, and layout structure. Reference uploaded images with `src="asset://uploaded-1"` (and `uploaded-2`, etc. in order) so the studio injects them cleanly.'
    );
  }

  return base.join('\n\n');
}

function parseDataUrl(dataUrl: string): { mimeType: string; data: string } | null {
  const match = /^data:([a-zA-Z0-9/+.\-]+);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!match) return null;
  return { mimeType: match[1], data: match[2] };
}

function extractVisualEssenceAndStrip(buffer: string): {
  found: VisualEssence | null;
  cleaned: string;
  holdingPartial: boolean;
} {
  const markerStart = '<!--VISUAL_ESSENCE:';
  const startIdx = buffer.indexOf(markerStart);
  if (startIdx === -1) {
    // Check if buffer ends with a potential prefix of the marker
    for (let len = Math.min(markerStart.length - 1, buffer.length); len > 0; len--) {
      if (markerStart.startsWith(buffer.slice(-len))) {
        return { found: null, cleaned: buffer.slice(0, -len), holdingPartial: true };
      }
    }
    return { found: null, cleaned: buffer, holdingPartial: false };
  }

  const endIdx = buffer.indexOf('-->', startIdx + markerStart.length);
  if (endIdx === -1) {
    // Wait until closing marker arrives (safety cap 4KB)
    if (buffer.length - startIdx > 4096) {
      return { found: null, cleaned: buffer, holdingPartial: false };
    }
    return { found: null, cleaned: buffer.slice(0, startIdx), holdingPartial: true };
  }

  const jsonRaw = buffer.slice(startIdx + markerStart.length, endIdx).trim();
  let found: VisualEssence | null = null;
  try {
    const parsed = JSON.parse(jsonRaw) as Partial<VisualEssence>;
    found = {
      palette: Array.isArray(parsed.palette)
        ? parsed.palette.filter((x): x is string => typeof x === 'string').slice(0, 12)
        : [],
      mood: typeof parsed.mood === 'string' ? parsed.mood.slice(0, 200) : '',
      typography: typeof parsed.typography === 'string' ? parsed.typography.slice(0, 300) : '',
      sections: Array.isArray(parsed.sections)
        ? parsed.sections.filter((x): x is string => typeof x === 'string').slice(0, 16)
        : [],
      summary: typeof parsed.summary === 'string' ? parsed.summary.slice(0, 1000) : '',
    };
  } catch {
    found = null;
  }

  const cleaned = (buffer.slice(0, startIdx) + buffer.slice(endIdx + 3)).replace(/^\s+/, '');
  return { found, cleaned, holdingPartial: false };
}

/** Optional OpenRouter / Experiential Labs OpenAI-compatible gateway stream */
async function tryExternalGateway(params: {
  history: IncomingHistoryMessage[];
  prompt: string;
  attachments: IncomingAttachment[];
  systemInstruction: string;
  signal: AbortSignal;
  onDelta: (text: string) => void;
}): Promise<boolean> {
  const expKey = process.env.EXPERIENTIAL_LABS_API_KEY?.trim();
  const openRouterKey = process.env.OPENROUTER_API_KEY?.trim();
  const hasImages = params.attachments.some((a) => a.kind === 'image' && a.dataUrl);

  // Skip text-only gateway when images are attached or neither key is configured
  if ((!expKey && !openRouterKey) || hasImages) {
    return false;
  }

  const useExp = Boolean(expKey);
  const apiKey = useExp ? expKey! : openRouterKey!;
  const rawBase = useExp
    ? process.env.EXPERIENTIAL_LABS_BASE_URL?.trim() || 'https://api.experientiallabs.com/v1'
    : 'https://openrouter.ai/api/v1';

  // Ensure safe HTTPS URL
  let endpoint: string;
  try {
    const u = new URL(rawBase.replace(/\/+$/, '') + '/chat/completions');
    if (u.protocol !== 'https:') return false;
    endpoint = u.toString();
  } catch {
    return false;
  }

  const model = useExp
    ? DEFAULT_GATEWAY_MODEL.replace(/^nvidia\//, '')
    : DEFAULT_GATEWAY_MODEL;

  const gatewayKeyId = `gateway:${useExp ? 'exp' : 'or'}:${model}`;
  if (isCoolingDown(gatewayKeyId)) return false;

  const messages: Array<{ role: string; content: string }> = [
    { role: 'system', content: params.systemInstruction },
    ...params.history.slice(-24).map((m) => ({ role: m.role, content: m.content })),
  ];

  const fileContext = params.attachments
    .filter((a) => a.kind === 'file' && a.textContent)
    .map((a) => `\n\n--- Attached file: ${a.name} ---\n${a.textContent}`)
    .join('');

  messages.push({ role: 'user', content: params.prompt + fileContext });

  let emittedAny = false;
  const gatewayAbort = new AbortController();
  const unlink = linkAbortSignal(params.signal, gatewayAbort);
  let timeoutId: ReturnType<typeof setTimeout> | undefined = setTimeout(() => {
    gatewayAbort.abort();
  }, 12_000);

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        ...(useExp ? {} : { 'HTTP-Referer': process.env.APP_URL || 'https://localhost:3000', 'X-Title': 'Anti Code by PS Devs' }),
      },
      body: JSON.stringify({ model, messages, stream: true }),
      signal: gatewayAbort.signal,
    });

    if (!res.ok || !res.body) {
      markCooldown(gatewayKeyId);
      return false;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let lineBuf = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (timeoutId) clearTimeout(timeoutId);
      timeoutId = setTimeout(() => gatewayAbort.abort(), IDLE_CHUNK_TIMEOUT_MS);

      lineBuf += decoder.decode(value, { stream: true });
      const lines = lineBuf.split('\n');
      lineBuf = lines.pop() ?? '';
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (payload === '[DONE]') continue;
        try {
          const parsed = JSON.parse(payload) as {
            choices?: Array<{ delta?: { content?: string } }>;
          };
          const delta = parsed.choices?.[0]?.delta?.content;
          if (delta) {
            emittedAny = true;
            params.onDelta(delta);
          }
        } catch {
          // ignore malformed SSE chunk
        }
      }
    }
    return emittedAny;
  } catch (err) {
    if (params.signal.aborted) throw err;
    markCooldown(gatewayKeyId);
    return emittedAny;
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
    unlink();
  }
}

function buildGeminiInput(
  history: IncomingHistoryMessage[],
  prompt: string,
  attachments: IncomingAttachment[]
): Array<{ type: 'user_input' | 'model_output'; content: Array<Record<string, unknown>> }> {
  const turns: Array<{ type: 'user_input' | 'model_output'; content: Array<Record<string, unknown>> }> = [];

  for (const msg of history.slice(-24)) {
    const text = (msg.content || '').trim();
    if (!text) continue;
    turns.push({
      type: msg.role === 'user' ? 'user_input' : 'model_output',
      content: [{ type: 'text', text }],
    });
  }

  const userBlocks: Array<Record<string, unknown>> = [];
  for (const att of attachments) {
    if (att.kind === 'image' && att.dataUrl) {
      const parsed = parseDataUrl(att.dataUrl);
      if (parsed) {
        userBlocks.push({
          type: 'image',
          mime_type: parsed.mimeType,
          data: parsed.data,
        });
      }
    } else if (att.kind === 'file' && att.textContent) {
      userBlocks.push({
        type: 'text',
        text: `--- Attached file: ${att.name} ---\n${att.textContent.slice(0, 60_000)}`,
      });
    }
  }

  userBlocks.push({
    type: 'text',
    text: prompt,
  });

  turns.push({
    type: 'user_input',
    content: userBlocks,
  });

  return turns;
}

export async function streamAssistantReply(params: {
  history: IncomingHistoryMessage[];
  prompt: string;
  mode: AssistantMode;
  attachments: IncomingAttachment[];
  preferredName?: string;
  signal: AbortSignal;
  callbacks: StreamCallbacks;
}): Promise<void> {
  const hasImageAttachment = params.attachments.some((a) => a.kind === 'image' && Boolean(a.dataUrl));
  const systemInstruction = buildSystemInstruction(params.mode, hasImageAttachment, params.preferredName);

  params.callbacks.onStatus(params.mode === 'research' ? 'Searching…' : 'Thinking…');

  let essenceSent = false;
  let headBuffer = '';
  let headResolved = !hasImageAttachment;

  const emitText = (chunk: string) => {
    if (!chunk) return;
    if (headResolved) {
      params.callbacks.onDelta(chunk);
      return;
    }
    headBuffer += chunk;
    const { found, cleaned, holdingPartial } = extractVisualEssenceAndStrip(headBuffer);
    if (found && !essenceSent) {
      essenceSent = true;
      params.callbacks.onVisualEssence(found);
      headResolved = true;
      headBuffer = '';
      if (cleaned) params.callbacks.onDelta(cleaned);
      return;
    }
    if (!holdingPartial) {
      if (headBuffer.length > 80 || headBuffer.includes('\n')) {
        headResolved = true;
        headBuffer = '';
        if (cleaned) params.callbacks.onDelta(cleaned);
      }
    }
  };

  const flushHead = () => {
    if (!headResolved && headBuffer) {
      const { found, cleaned } = extractVisualEssenceAndStrip(headBuffer);
      if (found && !essenceSent) {
        essenceSent = true;
        params.callbacks.onVisualEssence(found);
      }
      if (cleaned) params.callbacks.onDelta(cleaned);
      headResolved = true;
      headBuffer = '';
    }
  };

  // Optional external gateway for standard/architecture text-only chats
  if (params.mode !== 'research' && !hasImageAttachment) {
    const usedGateway = await tryExternalGateway({
      history: params.history,
      prompt: params.prompt,
      attachments: params.attachments,
      systemInstruction,
      signal: params.signal,
      onDelta: emitText,
    });
    if (usedGateway) {
      flushHead();
      return;
    }
  }

  if (!process.env.GEMINI_API_KEY) {
    throw new Error('AI service is not configured yet. Please check Settings > Secrets.');
  }

  const input = buildGeminiInput(params.history, params.prompt, params.attachments);
  const tools = params.mode === 'research' ? [{ type: 'google_search' as const }] : undefined;

  // Task-aware 3-tier failover order; prefer non-cooling models, fallback to full order if all cooling
  const preferredOrder = getFailoverOrder(params.mode, params.prompt, params.attachments.length > 0);
  const activeOrder = preferredOrder.filter((m) => !isCoolingDown(m));
  const candidateModels = activeOrder.length > 0 ? activeOrder : [...preferredOrder];

  let lastError: unknown = null;
  const collectedSources = new Map<string, ResearchSource>();

  for (const model of candidateModels) {
    if (params.signal.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    const thinkingLevel =
      model === 'gemini-3.5-flash-lite'
        ? undefined
        : params.mode === 'architecture'
        ? 'medium'
        : 'low';

    const maxAttempts = 2;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      let emittedForModel = false;
      let timedOutInternally = false;
      const attemptController = new AbortController();
      const unlink = linkAbortSignal(params.signal, attemptController);
      const firstTokenTimeoutMs = getAttemptTimeoutMs(model, params.mode);

      let watchdog: ReturnType<typeof setTimeout> | undefined = setTimeout(() => {
        timedOutInternally = true;
        attemptController.abort();
      }, firstTokenTimeoutMs);

      const resetIdleWatchdog = () => {
        if (watchdog) clearTimeout(watchdog);
        watchdog = setTimeout(() => {
          timedOutInternally = true;
          attemptController.abort();
        }, IDLE_CHUNK_TIMEOUT_MS);
      };

      try {
        const stream = await sharedAi.interactions.create(
          {
            model,
            input: input as never,
            system_instruction: systemInstruction,
            ...(tools ? { tools } : {}),
            ...(thinkingLevel ? { generation_config: { thinking_level: thinkingLevel } } : {}),
            stream: true,
            store: false,
          },
          { signal: attemptController.signal }
        );

        for await (const event of stream) {
          if (params.signal.aborted) {
            throw new DOMException('Aborted', 'AbortError');
          }

          if (event.event_type === 'step.delta' && event.delta.type === 'text' && event.delta.text) {
            emittedForModel = true;
            resetIdleWatchdog();
            emitText(event.delta.text);
          } else if (event.event_type === 'interaction.completed') {
            const steps = (event as { interaction?: { steps?: Array<Record<string, unknown>> } }).interaction?.steps ?? [];
            for (const step of steps) {
              if (step.type === 'model_output' && Array.isArray(step.content)) {
                for (const block of step.content as Array<Record<string, unknown>>) {
                  if (block.type === 'text' && Array.isArray(block.annotations)) {
                    for (const ann of block.annotations as Array<Record<string, unknown>>) {
                      if (ann.type === 'url_citation' && typeof ann.url === 'string' && ann.url.startsWith('http')) {
                        if (!collectedSources.has(ann.url)) {
                          collectedSources.set(ann.url, {
                            url: ann.url,
                            title: typeof ann.title === 'string' ? ann.title : undefined,
                          });
                        }
                      }
                    }
                  }
                }
              }
            }
            // Stop consuming once completed so lingering stream close cannot delay replies
            break;
          }
        }

        flushHead();
        if (collectedSources.size > 0) {
          params.callbacks.onSources(Array.from(collectedSources.values()).slice(0, 20));
        }
        if (emittedForModel) {
          return;
        }
        console.warn(`[aiEngine] ${model} completed without emitting text; trying next tier`);
        break;
      } catch (err) {
        if (params.signal.aborted) throw err;
        const safeReason = timedOutInternally
          ? `timeout after ${firstTokenTimeoutMs}ms`
          : err instanceof Error
          ? err.message.slice(0, 120)
          : String(err).slice(0, 120);
        lastError = timedOutInternally ? new Error('Upstream request timed out.') : err;

        if (emittedForModel) {
          flushHead();
          if (collectedSources.size > 0) {
            params.callbacks.onSources(Array.from(collectedSources.values()).slice(0, 20));
          }
          return;
        }

        console.warn(`[aiEngine] ${model} failed (${safeReason}), switching tier`);

        if (timedOutInternally) {
          markCooldown(model, 30_000);
          break;
        }
        if (isTransientDemandError(err)) {
          if (attempt === 0) {
            const jitter = 250 + Math.floor(Math.random() * 350);
            await sleep(jitter, params.signal);
            continue;
          }
          markCooldown(model);
          break;
        }
        // Non-transient error (e.g., invalid option on fallback model): silently try next tier
        markCooldown(model, 20_000);
        break;
      } finally {
        if (watchdog) clearTimeout(watchdog);
        unlink();
      }
    }
  }

  flushHead();
  if (lastError instanceof Error) {
    throw new Error(lastError.message);
  }
  throw new Error('The assistant is momentarily busy. Please try sending your message again.');
}
