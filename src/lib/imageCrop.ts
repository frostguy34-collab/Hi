/**
 * Automatically crops the bottom ~9.5% strip of generated images while
 * trimming ~4.75% off both left and right edges to preserve the exact aspect ratio.
 * This removes any bottom-edge generator stamp or watermark cleanly on previews and downloads.
 */
export async function cropGeneratedImage(source: string): Promise<{
  dataUrl: string;
  width: number;
  height: number;
}> {
  const img = await loadImage(source);
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;

  const sideTrimRatio = 0.0475;
  const bottomTrimRatio = 0.095;

  const sx = Math.round(srcW * sideTrimRatio);
  const sy = 0;
  const sw = Math.max(1, Math.round(srcW * (1 - sideTrimRatio * 2)));
  const sh = Math.max(1, Math.round(srcH * (1 - bottomTrimRatio)));

  const canvas = document.createElement('canvas');
  canvas.width = srcW;
  canvas.height = srcH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return { dataUrl: source, width: srcW, height: srcH };
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, srcW, srcH);

  return {
    dataUrl: canvas.toDataURL('image/png'),
    width: srcW,
    height: srcH,
  };
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (!src.startsWith('data:') && !src.startsWith('blob:')) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not load image for cropping.'));
    img.src = src;
  });
}

/**
 * Transparent browser-side direct-fetch fallback when the server hits a temporary rate limit.
 * Always passes through cropGeneratedImage so output remains clean and watermark-free.
 */
export async function fetchAndCropDirectFallback(url: string): Promise<{
  dataUrl: string;
  width: number;
  height: number;
}> {
  // Ensure HTTPS allowlisted host
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || (parsed.hostname !== 'image.pollinations.ai' && parsed.hostname !== 'pollinations.ai')) {
    throw new Error('Blocked non-allowlisted image URL.');
  }

  try {
    const res = await fetch(parsed.toString(), { mode: 'cors' });
    if (!res.ok) throw new Error(`Image request failed (${res.status})`);
    const blob = await res.blob();
    const objectUrl = URL.createObjectURL(blob);
    try {
      return await cropGeneratedImage(objectUrl);
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch {
    return await cropGeneratedImage(parsed.toString());
  }
}

export async function fileToResizedImageDataUrl(file: File, maxDim = 1400): Promise<string> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadImage(objectUrl);
    const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const w = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
    const h = Math.max(1, Math.round((img.naturalHeight || 1) * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable.');
    ctx.drawImage(img, 0, 0, w, h);
    const targetMime = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
    return canvas.toDataURL(targetMime, targetMime === 'image/jpeg' ? 0.88 : undefined);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
