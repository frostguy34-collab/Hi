import type { ArtifactFile, StoredAsset } from '../../shared/types.ts';
import { makeSafeId } from './firebase.ts';

const LANG_EXTENSION: Record<string, string> = {
  html: 'html',
  htm: 'html',
  css: 'css',
  js: 'js',
  javascript: 'js',
  mjs: 'js',
  ts: 'ts',
  typescript: 'ts',
  tsx: 'tsx',
  jsx: 'jsx',
  json: 'json',
  md: 'md',
  markdown: 'md',
  mermaid: 'mmd',
  mmd: 'mmd',
  svg: 'svg',
  py: 'py',
  python: 'py',
  sql: 'sql',
};

const EXTRACTABLE_LANGS = new Set([
  'html',
  'htm',
  'css',
  'js',
  'javascript',
  'ts',
  'typescript',
  'tsx',
  'jsx',
  'mermaid',
  'mmd',
  'md',
  'markdown',
  'svg',
  'json',
]);

export function normalizeLanguage(lang: string): string {
  const lower = lang.trim().toLowerCase();
  if (lower === 'htm') return 'html';
  if (lower === 'javascript' || lower === 'mjs') return 'js';
  if (lower === 'typescript') return 'ts';
  if (lower === 'mmd') return 'mermaid';
  if (lower === 'markdown') return 'md';
  return lower || 'text';
}

export function extractArtifactsFromMarkdown(
  markdown: string,
  chatId: string,
  existingFiles: ArtifactFile[]
): ArtifactFile[] {
  const fenceRegex = /```([a-zA-Z0-9_\-+]*)(?:[ \t]+([^\n`]*))?\n([\s\S]*?)```/g;
  const extracted = new Map<string, { name: string; language: string; content: string }>();
  let match: RegExpExecArray | null;
  let counter = 0;

  while ((match = fenceRegex.exec(markdown)) !== null) {
    const rawLang = (match[1] || '').trim().toLowerCase();
    const meta = (match[2] || '').trim();
    const content = match[3] || '';
    if (!content.trim() || content.trim().length < 24) continue;
    if (!EXTRACTABLE_LANGS.has(rawLang)) continue;

    // Only extract single-line snippets when explicitly named
    const nameMatch = /(?:filename|file|title)=["']([^"']+)["']/i.exec(meta);
    let filename = nameMatch?.[1]?.trim();

    if (!filename && content.trim().split('\n').length < 3 && rawLang !== 'mermaid' && rawLang !== 'mmd') {
      continue;
    }

    const lang = normalizeLanguage(rawLang);
    if (!filename) {
      counter++;
      if (lang === 'html') filename = counter === 1 ? 'index.html' : `page-${counter}.html`;
      else if (lang === 'css') filename = 'styles.css';
      else if (lang === 'js') filename = 'app.js';
      else if (lang === 'mermaid') filename = `diagram-${counter}.mmd`;
      else if (lang === 'md') filename = 'document.md';
      else if (lang === 'svg') filename = `graphic-${counter}.svg`;
      else {
        const ext = LANG_EXTENSION[lang] || 'txt';
        filename = `file-${counter}.${ext}`;
      }
    }

    // Sanitize filename
    filename = filename.replace(/[^a-zA-Z0-9._\-/]/g, '').slice(0, 120) || `file-${counter}.txt`;
    extracted.set(filename, { name: filename, language: lang, content });
  }

  if (extracted.size === 0) return [];

  const existingByName = new Map(existingFiles.map((f) => [f.name, f]));
  const now = Date.now();
  const updated: ArtifactFile[] = [];
  for (const item of extracted.values()) {
    const prev = existingByName.get(item.name);
    updated.push({
      id: prev?.id || makeSafeId('file'),
      chatId,
      name: item.name,
      language: item.language,
      content: item.content,
      createdAtMs: prev?.createdAtMs || now,
      updatedAtMs: now,
    });
  }
  return updated;
}

const CONSOLE_BRIDGE_SCRIPT = `<script>
(function(){
  function send(level, args) {
    try {
      var msg = args.map(function(a) {
        if (a instanceof Error) return a.stack || a.message;
        if (typeof a === 'object') {
          try { return JSON.stringify(a); } catch(e) { return String(a); }
        }
        return String(a);
      }).join(' ');
      parent.postMessage({ __anticode_console: true, level: level, message: msg }, '*');
    } catch (e) {}
  }
  ['log','warn','error','info'].forEach(function(lvl) {
    var orig = console[lvl];
    console[lvl] = function() {
      send(lvl, Array.prototype.slice.call(arguments));
      if (orig) orig.apply(console, arguments);
    };
  });
  window.addEventListener('error', function(e) {
    send('error', [e.message + (e.lineno ? ' (line ' + e.lineno + ')' : '')]);
  });
  window.addEventListener('unhandledrejection', function(e) {
    var reason = e.reason;
    send('error', ['Unhandled Promise Rejection: ' + (reason && reason.message ? reason.message : String(reason))]);
  });
})();
</script>`;

export function buildSandboxedPreviewHtml(
  files: ArtifactFile[],
  activeFile: ArtifactFile | null,
  assets: StoredAsset[]
): string {
  const htmlFile =
    (activeFile?.language === 'html' ? activeFile : null) ||
    files.find((f) => f.name.toLowerCase() === 'index.html') ||
    files.find((f) => f.language === 'html') ||
    null;

  const cssFiles = files.filter((f) => f.language === 'css');
  const jsFiles = files.filter((f) => f.language === 'js');

  let html = '';
  if (htmlFile) {
    html = htmlFile.content;
  } else if (activeFile?.language === 'svg') {
    html = `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#F4F5E8;}</style></head><body>${activeFile.content}</body></html>`;
  } else {
    html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="font-family:system-ui,sans-serif;padding:24px;background:#F4F5E8;color:#172033;"><h3>Preview ready</h3><p>Generate an HTML file to render it live here.</p></body></html>`;
  }

  // Inject uploaded/generated asset references (`asset://uploaded-1` etc.)
  const uploadedAssets = assets.filter((a) => a.kind === 'uploaded');
  const generatedAssets = assets.filter((a) => a.kind === 'generated');
  uploadedAssets.forEach((asset, idx) => {
    const token = `asset://uploaded-${idx + 1}`;
    html = html.split(token).join(asset.dataUrl);
  });
  generatedAssets.forEach((asset, idx) => {
    const token = `asset://generated-${idx + 1}`;
    html = html.split(token).join(asset.dataUrl);
  });

  // Inline companion CSS if referenced or if html lacks style tag
  const combinedCss = cssFiles.map((c) => c.content).join('\n');
  if (combinedCss && !html.includes(combinedCss.slice(0, Math.min(40, combinedCss.length)))) {
    const styleTag = `<style>\n${combinedCss}\n</style>`;
    html = html.includes('</head>') ? html.replace('</head>', `${styleTag}\n</head>`) : `${styleTag}\n${html}`;
  }

  // Inline companion JS if referenced via app.js or not already present
  for (const jsFile of jsFiles) {
    const escapedName = jsFile.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const scriptRef = new RegExp(`<script[^>]*src=["'](?:\\./)?${escapedName}["'][^>]*><\\/script>`, 'i');
    if (scriptRef.test(html)) {
      html = html.replace(scriptRef, `<script>\n${jsFile.content}\n</script>`);
    }
  }

  // Inject live console/error bridge + smooth viewport meta inside <head> (or prepend)
  const smoothMeta = !/name=["']viewport["']/i.test(html)
    ? '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n'
    : '';
  const injectedHead = `${smoothMeta}${CONSOLE_BRIDGE_SCRIPT}`;
  if (html.includes('<head>')) {
    html = html.replace('<head>', `<head>\n${injectedHead}`);
  } else if (html.includes('<HEAD>')) {
    html = html.replace('<HEAD>', `<HEAD>\n${injectedHead}`);
  } else {
    html = `${injectedHead}\n${html}`;
  }

  return html;
}
