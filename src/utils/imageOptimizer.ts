/**
 * Client-side image optimization before upload & Agent 1 Vision analysis.
 * Resizes oversized photos to max 1280px on the longest edge and re-encodes
 * JPEG/WEBP at 0.82 quality to cut bandwidth, storage, and Gemini latency.
 */

export interface OptimizedImageResult {
  dataUrl: string;
  base64: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  originalBytes: number;
  optimizedBytes: number;
  file: File;
}

const MAX_DIMENSION = 1280;
const JPEG_QUALITY = 0.82;

function dataUrlToBlob(dataUrl: string): Blob {
  const [header, b64] = dataUrl.split(',');
  const mimeMatch = header.match(/data:([^;]+);base64/);
  const mime = mimeMatch ? mimeMatch[1] : 'image/jpeg';
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Unable to read image file.'));
    reader.readAsDataURL(file);
  });
}

export async function optimizeImageFile(file: File): Promise<OptimizedImageResult> {
  const rawDataUrl = await readFileAsDataUrl(file);
  const declaredMime =
    file.type === 'image/png' || file.type === 'image/webp' ? file.type : 'image/jpeg';

  // Skip canvas re-encoding for already-small files (< 220 KB) to keep original crispness
  if (file.size <= 220 * 1024 || typeof document === 'undefined') {
    const base64 = rawDataUrl.split(',')[1] ?? '';
    return {
      dataUrl: rawDataUrl,
      base64,
      mimeType: declaredMime,
      originalBytes: file.size,
      optimizedBytes: file.size,
      file,
    };
  }

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Unable to decode image for optimization.'));
      el.src = rawDataUrl;
    });

    const scale = Math.min(1, MAX_DIMENSION / Math.max(img.width, img.height, 1));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      const base64 = rawDataUrl.split(',')[1] ?? '';
      return {
        dataUrl: rawDataUrl,
        base64,
        mimeType: declaredMime,
        originalBytes: file.size,
        optimizedBytes: file.size,
        file,
      };
    }

    ctx.drawImage(img, 0, 0, width, height);
    const targetMime: 'image/jpeg' | 'image/webp' =
      declaredMime === 'image/webp' ? 'image/webp' : 'image/jpeg';
    const compressedUrl = canvas.toDataURL(targetMime, JPEG_QUALITY);
    const compressedBlob = dataUrlToBlob(compressedUrl);

    if (compressedBlob.size < file.size) {
      const ext = targetMime === 'image/webp' ? 'webp' : 'jpg';
      const safeBaseName = file.name.replace(/\.[^.]+$/, '') || 'campus-item';
      const optimizedFile = new File([compressedBlob], `${safeBaseName}.${ext}`, {
        type: targetMime,
      });
      return {
        dataUrl: compressedUrl,
        base64: compressedUrl.split(',')[1] ?? '',
        mimeType: targetMime,
        originalBytes: file.size,
        optimizedBytes: compressedBlob.size,
        file: optimizedFile,
      };
    }
  } catch {
    // Fall back gracefully to the original validated file if canvas encoding fails
  }

  return {
    dataUrl: rawDataUrl,
    base64: rawDataUrl.split(',')[1] ?? '',
    mimeType: declaredMime,
    originalBytes: file.size,
    optimizedBytes: file.size,
    file,
  };
}
