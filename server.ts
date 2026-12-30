import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import {
  DEFAULT_MAINTENANCE_CONFIG,
  isMaintenanceActive,
  type MaintenanceConfig,
} from './shared/maintenance.ts';
import type { AssistantMode, AstRefactorAction } from './shared/types.ts';
import {
  audioAi,
  streamAssistantReply,
  type IncomingAttachment,
  type IncomingHistoryMessage,
} from './server/aiEngine.ts';
import { inspectAst, refactorAst } from './server/astTools.ts';
import {
  extractImagePrompt,
  generatePollinationsImage,
  shouldGenerateImageFromPrompt,
  validateAspectRatio,
} from './server/pollinations.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const ALLOWED_MODES = new Set<AssistantMode>(['standard', 'architecture', 'research', 'image']);
const ALLOWED_REFACTOR_ACTIONS = new Set<AstRefactorAction>([
  'var-to-const-let',
  'strip-console-logs',
  'add-jsdoc',
  'arrow-functions',
  'cleanup-unused',
]);

function getEffectiveMaintenanceConfig(): MaintenanceConfig {
  const envEnabled = process.env.MAINTENANCE_MODE === 'true';
  if (envEnabled) {
    return {
      enabled: true,
      reopenAt: process.env.MAINTENANCE_END_TIME?.trim() || DEFAULT_MAINTENANCE_CONFIG.reopenAt,
      message: process.env.MAINTENANCE_MESSAGE?.trim() || DEFAULT_MAINTENANCE_CONFIG.message,
    };
  }
  return DEFAULT_MAINTENANCE_CONFIG;
}

function getClientIp(req: Request): string {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    return xff.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

function writeSseEvent(res: Response, event: string, data: unknown): void {
  if (res.writableEnded || res.destroyed) return;
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function parseMode(raw: unknown): AssistantMode {
  if (typeof raw === 'string' && ALLOWED_MODES.has(raw as AssistantMode)) {
    return raw as AssistantMode;
  }
  return 'standard';
}

function sanitizeHistory(raw: unknown): IncomingHistoryMessage[] {
  if (!Array.isArray(raw)) return [];
  const cleaned: IncomingHistoryMessage[] = [];
  for (const item of raw.slice(-24)) {
    if (!item || typeof item !== 'object') continue;
    const role = (item as { role?: unknown }).role;
    const content = (item as { content?: unknown }).content;
    if ((role === 'user' || role === 'assistant') && typeof content === 'string') {
      cleaned.push({ role, content: content.slice(0, 60_000) });
    }
  }
  return cleaned;
}

function sanitizeAttachments(raw: unknown): IncomingAttachment[] {
  if (!Array.isArray(raw)) return [];
  const out: IncomingAttachment[] = [];
  for (const item of raw.slice(0, 8)) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const kind = obj.kind === 'image' ? 'image' : obj.kind === 'file' ? 'file' : null;
    if (!kind) continue;
    const name = typeof obj.name === 'string' ? obj.name.slice(0, 160) : 'attachment';
    const mimeType = typeof obj.mimeType === 'string' ? obj.mimeType.slice(0, 80) : 'application/octet-stream';
    if (kind === 'image' && typeof obj.dataUrl === 'string' && obj.dataUrl.startsWith('data:image/') && obj.dataUrl.length <= 8_000_000) {
      out.push({ kind, name, mimeType, dataUrl: obj.dataUrl });
    } else if (kind === 'file' && typeof obj.textContent === 'string') {
      out.push({ kind, name, mimeType, textContent: obj.textContent.slice(0, 60_000) });
    }
  }
  return out;
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Security headers compatible with iframe preview & Google Sign-In popup
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use(express.json({ limit: '15mb' }));

  // Health check — always exempt from maintenance 503
  app.get('/api/health', (_req: Request, res: Response) => {
    const maintenance = getEffectiveMaintenanceConfig();
    const active = isMaintenanceActive(maintenance);
    res.json({
      ok: true,
      service: 'anti-code-by-ps-devs',
      maintenance: {
        active,
        enabled: maintenance.enabled,
        reopenAt: maintenance.reopenAt,
        message: maintenance.message,
      },
    });
  });

  // Scheduled maintenance gate for all other /api/* routes
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    if (req.path === '/health') {
      next();
      return;
    }
    const maintenance = getEffectiveMaintenanceConfig();
    if (isMaintenanceActive(maintenance)) {
      res.status(503).json({
        maintenance: true,
        reopenAt: maintenance.reopenAt,
        message: maintenance.message,
        error: 'Temporarily offline for scheduled maintenance.',
      });
      return;
    }
    next();
  });

  // --- POST /api/chat-stream (SSE streaming + image routing + failover) ---
  app.post('/api/chat-stream', async (req: Request, res: Response) => {
    const rawPrompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
    const mode = parseMode(req.body?.mode);
    const aspectRatio = validateAspectRatio(req.body?.aspectRatio);
    const history = sanitizeHistory(req.body?.history);
    const attachments = sanitizeAttachments(req.body?.attachments);
    const preferredName = typeof req.body?.preferredName === 'string' ? req.body.preferredName.slice(0, 80) : undefined;
    const explicitImageMode = mode === 'image' || req.body?.imageMode === true;

    if (!rawPrompt && attachments.length === 0) {
      res.status(400).json({ error: 'Please enter a message or attach a file.' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const abortController = new AbortController();
    let closed = false;

    const closeCleanup = () => {
      if (!closed && !res.writableEnded) {
        closed = true;
        abortController.abort();
      }
    };
    res.on('close', closeCleanup);

    const keepalive = setInterval(() => {
      if (!res.writableEnded && !res.destroyed) {
        res.write(': ping\n\n');
      }
    }, 15_000);

    try {
      const promptForModel = rawPrompt || 'Please inspect the attached item(s) carefully and help me build or understand them.';

      // Check if this is a standalone image-generation request (never hijack HTML/code requests)
      const isImageTask =
        attachments.length === 0 &&
        shouldGenerateImageFromPrompt(promptForModel, explicitImageMode);

      if (isImageTask) {
        writeSseEvent(res, 'status', { label: 'Creating image…' });
        const imgPrompt = explicitImageMode ? promptForModel : extractImagePrompt(promptForModel);
        const result = await generatePollinationsImage({
          prompt: imgPrompt,
          aspectRatio,
          ip: getClientIp(req),
          signal: abortController.signal,
        });

        if (!abortController.signal.aborted) {
          if (result.ok && result.dataUrl) {
            writeSseEvent(res, 'image', {
              dataUrl: result.dataUrl,
              mimeType: result.mimeType,
              prompt: result.prompt,
              aspectRatio: result.aspectRatio,
              width: result.width,
              height: result.height,
            });
          } else if (result.fallbackDirectUrl) {
            writeSseEvent(res, 'image', {
              fallbackDirectUrl: result.fallbackDirectUrl,
              prompt: result.prompt,
              aspectRatio: result.aspectRatio,
              width: result.width,
              height: result.height,
              notice: result.error,
            });
          } else {
            writeSseEvent(res, 'error', { error: result.error || 'Could not create that image right now.' });
          }
          writeSseEvent(res, 'done', { kind: 'image' });
        }
        return;
      }

      await streamAssistantReply({
        history,
        prompt: promptForModel,
        mode: mode === 'image' ? 'standard' : mode,
        attachments,
        preferredName,
        signal: abortController.signal,
        callbacks: {
          onStatus: (label) => writeSseEvent(res, 'status', { label }),
          onDelta: (text) => writeSseEvent(res, 'delta', { text }),
          onSources: (sources) => writeSseEvent(res, 'sources', { sources }),
          onVisualEssence: (essence) => writeSseEvent(res, 'visual_essence', { essence }),
        },
      });

      if (!abortController.signal.aborted) {
        writeSseEvent(res, 'done', { kind: 'text' });
      }
    } catch (err) {
      if (!abortController.signal.aborted) {
        const message = err instanceof Error ? err.message : 'Something went wrong while generating a response.';
        writeSseEvent(res, 'error', { error: message });
      }
    } finally {
      clearInterval(keepalive);
      res.off('close', closeCleanup);
      if (!res.writableEnded) {
        res.end();
      }
    }
  });

  // --- POST /api/image/generate ---
  app.post('/api/image/generate', async (req: Request, res: Response) => {
    try {
      const result = await generatePollinationsImage({
        prompt: req.body?.prompt,
        aspectRatio: req.body?.aspectRatio,
        ip: getClientIp(req),
      });
      if (result.ok) {
        res.json(result);
        return;
      }
      if (result.fallbackDirectUrl) {
        res.status(200).json(result);
        return;
      }
      res.status(429).json({ error: result.error || 'Unable to generate image.' });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid image request.' });
    }
  });

  // --- POST /api/voice/transcribe ---
  app.post('/api/voice/transcribe', async (req: Request, res: Response) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(503).json({ error: 'Voice transcription is unavailable right now.' });
        return;
      }
      const audioBase64 = typeof req.body?.audioBase64 === 'string' ? req.body.audioBase64 : '';
      const rawMime = typeof req.body?.mimeType === 'string' ? req.body.mimeType.split(';')[0].trim() : 'audio/webm';
      const allowedAudio = new Set(['audio/webm', 'audio/mp3', 'audio/mpeg', 'audio/wav', 'audio/ogg', 'audio/mp4', 'audio/m4a']);
      const mimeType = allowedAudio.has(rawMime) ? rawMime : 'audio/webm';

      if (!audioBase64 || audioBase64.length > 8_000_000) {
        res.status(400).json({ error: 'Please record a shorter audio clip.' });
        return;
      }

      const interaction = await audioAi.interactions.create({
        model: 'gemini-3.5-transcribe',
        input: [
          {
            type: 'audio',
            data: audioBase64,
            mime_type: mimeType,
          },
          {
            type: 'text',
            text: 'Transcribe the spoken words accurately. Return only the transcription text with no commentary.',
          },
        ],
        store: false,
      });

      res.json({ text: (interaction.output_text || '').trim() });
    } catch (err) {
      console.error('Transcribe error:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Could not transcribe audio clip.' });
    }
  });

  // --- POST /api/voice/speak ---
  app.post('/api/voice/speak', async (req: Request, res: Response) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        res.status(503).json({ error: 'Voice playback is unavailable right now.' });
        return;
      }
      const rawText = typeof req.body?.text === 'string' ? req.body.text : '';
      // Strip fenced code blocks and markdown noise for calm spoken replies
      const cleanText = rawText
        .replace(/```[\s\S]*?```/g, ' Code block omitted. ')
        .replace(/`([^`]+)`/g, '$1')
        .replace(/[#*_~>\[\]]+/g, ' ')
        .replace(/https?:\/\/\S+/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 1200);

      if (!cleanText) {
        res.status(400).json({ error: 'No text provided to speak.' });
        return;
      }

      const interaction = await audioAi.interactions.create({
        model: 'gemini-3.8-flash-lite-tts',
        input: [
          {
            type: 'text',
            text: cleanText,
            annotations: [
              {
                type: 'speech_metadata',
                style: 'Calm, warm, articulate assistant',
              },
            ],
          },
        ],
        response_format: { type: 'audio' },
        generation_config: {
          speech_config: [
            {
              language: 'en-US',
              voice: 'Kore',
            },
          ],
        },
        store: false,
      });

      const audio = interaction.output_audio;
      if (!audio?.data) {
        res.status(502).json({ error: 'No audio returned.' });
        return;
      }

      res.json({
        audioBase64: audio.data,
        mimeType: audio.mime_type || 'audio/wav',
      });
    } catch (err) {
      console.error('Speak error:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Could not synthesize voice playback.' });
    }
  });

  // --- POST /api/ast/inspect ---
  app.post('/api/ast/inspect', (req: Request, res: Response) => {
    const code = typeof req.body?.code === 'string' ? req.body.code : '';
    if (code.length > 300_000) {
      res.status(400).json({ error: 'File is too large to inspect.' });
      return;
    }
    res.json(inspectAst(code));
  });

  // --- POST /api/ast/refactor ---
  app.post('/api/ast/refactor', (req: Request, res: Response) => {
    const code = typeof req.body?.code === 'string' ? req.body.code : '';
    const action = req.body?.action as AstRefactorAction;
    if (!ALLOWED_REFACTOR_ACTIONS.has(action)) {
      res.status(400).json({ error: 'Unsupported refactor action.' });
      return;
    }
    if (code.length > 300_000) {
      res.status(400).json({ error: 'File is too large to refactor.' });
      return;
    }
    res.json(refactorAst(code, action));
  });

  // Vite dev middleware vs static production build
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (req: Request, res: Response) => {
        if (req.path.startsWith('/api/')) {
          res.status(404).json({ error: 'Not found' });
          return;
        }
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Anti Code by PS Devs server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
