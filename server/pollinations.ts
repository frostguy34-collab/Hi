import { ASPECT_RATIO_DIMENSIONS, type AspectRatio } from '../shared/types.ts';

const ALLOWED_IMAGE_HOSTS = new Set(['image.pollinations.ai', 'pollinations.ai']);
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_PROMPT_LENGTH = 600;
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_PER_IP = 12;
const MIN_REQUEST_GAP_MS = 1200;
const MAX_RETRY_AFTER_MS = 10_000;

const ipBuckets = new Map<string, number[]>();
let queueTail: Promise<void> = Promise.resolve();
let lastDispatchMs = 0;

export function validateAspectRatio(value: unknown): AspectRatio {
  if (typeof value === 'string' && value in ASPECT_RATIO_DIMENSIONS) {
    return value as AspectRatio;
  }
  return '1:1';
}

export function sanitizeImagePrompt(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new Error('Please provide an image description.');
  }
  const cleaned = raw
    .replace(/[\u0000-\u001F\u007F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length < 2) {
    throw new Error('Please describe the image you want to create.');
  }
  return cleaned.slice(0, MAX_PROMPT_LENGTH);
}

/**
 * Detects standalone image-creation prompts without hijacking HTML/website/code/diagram requests.
 */
export function shouldGenerateImageFromPrompt(prompt: string, explicitImageMode: boolean): boolean {
  if (explicitImageMode) return true;
  const lower = prompt.trim().toLowerCase();

  // Never hijack web/code/UI/diagram requests
  const codeOrWebTerms =
    /\b(html|css|javascript|typescript|react|website|web app|webpage|landing page|portfolio|dashboard|component|app|code|script|svg|canvas|chart|graph|diagram|mermaid|api|server|database|function|refactor|fix|debug|css animation)\b/;
  if (codeOrWebTerms.test(lower)) return false;

  const standaloneImageVerbs =
    /^(?:please\s+)?(?:draw|paint|sketch|illustrate|generate\s+(?:an?\s+)?(?:image|picture|photo|illustration|artwork|wallpaper|poster|icon)|create\s+(?:an?\s+)?(?:image|picture|photo|illustration|artwork|wallpaper|poster)|make\s+(?:an?\s+)?(?:image|picture|photo|illustration|artwork|wallpaper))\b/;
  return standaloneImageVerbs.test(lower);
}

export function extractImagePrompt(raw: string): string {
  return raw
    .replace(/^(?:please\s+)?(?:draw|paint|sketch|illustrate|generate\s+(?:an?\s+)?(?:image|picture|photo|illustration|artwork|wallpaper|poster|icon)\s*(?:of)?|create\s+(?:an?\s+)?(?:image|picture|photo|illustration|artwork|wallpaper|poster)\s*(?:of)?|make\s+(?:an?\s+)?(?:image|picture|photo|illustration|artwork|wallpaper)\s*(?:of)?)\s*/i, '')
    .trim() || raw.trim();
}

export function buildPollinationsUrl(prompt: string, aspectRatio: AspectRatio, seed?: number): string {
  const dims = ASPECT_RATIO_DIMENSIONS[aspectRatio];
  const encoded = encodeURIComponent(prompt);
  const safeSeed = typeof seed === 'number' && Number.isFinite(seed) ? Math.abs(Math.floor(seed)) % 999_999 : Math.floor(Math.random() * 999_999);
  const url = new URL(`https://image.pollinations.ai/prompt/${encoded}`);
  url.searchParams.set('width', String(dims.width));
  url.searchParams.set('height', String(dims.height));
  url.searchParams.set('nologo', 'true');
  url.searchParams.set('seed', String(safeSeed));
  if (!ALLOWED_IMAGE_HOSTS.has(url.hostname) || url.protocol !== 'https:') {
    throw new Error('Disallowed image host.');
  }
  return url.toString();
}

function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  const list = (ipBuckets.get(ip) ?? []).filter((t) => now - t < RATE_LIMIT_WINDOW_MS);
  if (list.length >= RATE_LIMIT_MAX_PER_IP) {
    ipBuckets.set(ip, list);
    return false;
  }
  list.push(now);
  ipBuckets.set(ip, list);
  return true;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchWithSafeRedirects(initialUrl: string, signal?: AbortSignal): Promise<Response> {
  let current = initialUrl;
  for (let hop = 0; hop < 3; hop++) {
    const parsed = new URL(current);
    if (parsed.protocol !== 'https:' || !ALLOWED_IMAGE_HOSTS.has(parsed.hostname)) {
      throw new Error('Image host redirect blocked.');
    }
    const res = await fetch(current, {
      method: 'GET',
      redirect: 'manual',
      headers: {
        Accept: 'image/webp,image/png,image/jpeg,*/*;q=0.8',
        'User-Agent': 'AntiCodeStudio/1.0',
      },
      signal,
    });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) throw new Error('Invalid image redirect.');
      current = new URL(location, current).toString();
      continue;
    }
    return res;
  }
  throw new Error('Too many redirects from image service.');
}

export interface PollinationsResult {
  ok: boolean;
  dataUrl?: string;
  mimeType?: string;
  fallbackDirectUrl?: string;
  aspectRatio: AspectRatio;
  prompt: string;
  width: number;
  height: number;
  error?: string;
}

export async function generatePollinationsImage(params: {
  prompt: unknown;
  aspectRatio: unknown;
  ip: string;
  signal?: AbortSignal;
}): Promise<PollinationsResult> {
  const prompt = sanitizeImagePrompt(params.prompt);
  const aspectRatio = validateAspectRatio(params.aspectRatio);
  const dims = ASPECT_RATIO_DIMENSIONS[aspectRatio];
  const directUrl = buildPollinationsUrl(prompt, aspectRatio);

  if (!checkRateLimit(params.ip)) {
    return {
      ok: false,
      fallbackDirectUrl: directUrl,
      aspectRatio,
      prompt,
      width: dims.width,
      height: dims.height,
      error: 'Rate limit reached — retrying directly in browser.',
    };
  }

  let runTask!: (value: PollinationsResult) => void;
  const resultPromise = new Promise<PollinationsResult>((resolve) => {
    runTask = resolve;
  });

  // Serialize outbound requests so back-to-back prompts do not collide on rate limits
  queueTail = queueTail.then(async () => {
    try {
      const gap = MIN_REQUEST_GAP_MS - (Date.now() - lastDispatchMs);
      if (gap > 0) await sleep(gap);

      for (let attempt = 0; attempt < 2; attempt++) {
        lastDispatchMs = Date.now();
        const url = attempt === 0 ? directUrl : buildPollinationsUrl(prompt, aspectRatio);
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 35_000);
        const onOuterAbort = () => controller.abort();
        params.signal?.addEventListener('abort', onOuterAbort, { once: true });

        try {
          const res = await fetchWithSafeRedirects(url, controller.signal);
          if (res.status === 429 || res.status === 503) {
            const retryAfterRaw = res.headers.get('retry-after');
            const retrySec = retryAfterRaw ? Number.parseFloat(retryAfterRaw) : 2;
            const waitMs = Math.min(
              MAX_RETRY_AFTER_MS,
              Math.max(1200, Number.isFinite(retrySec) ? retrySec * 1000 : 2000)
            );
            if (attempt === 0) {
              await sleep(waitMs);
              continue;
            }
            runTask({
              ok: false,
              fallbackDirectUrl: url,
              aspectRatio,
              prompt,
              width: dims.width,
              height: dims.height,
              error: 'Image service temporarily busy.',
            });
            return;
          }

          if (!res.ok) {
            runTask({
              ok: false,
              fallbackDirectUrl: url,
              aspectRatio,
              prompt,
              width: dims.width,
              height: dims.height,
              error: `Image generation status ${res.status}`,
            });
            return;
          }

          const contentType = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
          if (!ALLOWED_MIME_TYPES.has(contentType)) {
            runTask({
              ok: false,
              fallbackDirectUrl: url,
              aspectRatio,
              prompt,
              width: dims.width,
              height: dims.height,
              error: 'Unsupported image content type.',
            });
            return;
          }

          const arrayBuf = await res.arrayBuffer();
          if (arrayBuf.byteLength === 0 || arrayBuf.byteLength > MAX_IMAGE_BYTES) {
            runTask({
              ok: false,
              aspectRatio,
              prompt,
              width: dims.width,
              height: dims.height,
              error: 'Image payload outside safe size bounds.',
            });
            return;
          }

          const base64 = Buffer.from(arrayBuf).toString('base64');
          runTask({
            ok: true,
            dataUrl: `data:${contentType};base64,${base64}`,
            mimeType: contentType,
            aspectRatio,
            prompt,
            width: dims.width,
            height: dims.height,
          });
          return;
        } finally {
          clearTimeout(timeout);
          params.signal?.removeEventListener('abort', onOuterAbort);
        }
      }
    } catch (err) {
      runTask({
        ok: false,
        fallbackDirectUrl: directUrl,
        aspectRatio,
        prompt,
        width: dims.width,
        height: dims.height,
        error: err instanceof Error ? err.message : 'Unable to reach image service.',
      });
    }
  });

  return resultPromise;
}
