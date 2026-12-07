export interface ResizeOptions {
  maxDimension?: number;
  maxBytes?: number;
  initialQuality?: number;
}

const DEFAULT_MAX_DIMENSION = 2000;
const DEFAULT_MAX_BYTES = 1.5 * 1024 * 1024; // 1.5 MB
const DEFAULT_INITIAL_QUALITY = 0.85;

function canvasToBlob(
  canvas: HTMLCanvasElement,
  quality: number,
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error("Failed to encode image"));
      },
      "image/jpeg",
      quality,
    );
  });
}

async function loadImageSource(
  file: File,
): Promise<{
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => bitmap.close(),
      };
    } catch {
      // Fall back to HTMLImageElement below
    }
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () =>
        reject(new Error(`Failed to decode image: ${file.name}`));
      el.src = objectUrl;
    });
    return {
      source: img,
      width: img.naturalWidth,
      height: img.naturalHeight,
      cleanup: () => URL.revokeObjectURL(objectUrl),
    };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

function toJpegFileName(name: string): string {
  const dot = name.lastIndexOf(".");
  const base = dot > 0 ? name.slice(0, dot) : name;
  return `${base}.jpg`;
}

/**
 * Downsizes an image in the browser so it fits within maxDimension and maxBytes
 * before being uploaded to /api/upload.
 */
export async function resizeImageForUpload(
  file: File,
  options: ResizeOptions = {},
): Promise<File> {
  const maxDimension = options.maxDimension ?? DEFAULT_MAX_DIMENSION;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const initialQuality = options.initialQuality ?? DEFAULT_INITIAL_QUALITY;

  const {
    source,
    width: origWidth,
    height: origHeight,
    cleanup,
  } = await loadImageSource(file);

  try {
    const scale = Math.min(1, maxDimension / Math.max(origWidth, origHeight));
    let targetWidth = Math.max(1, Math.round(origWidth * scale));
    let targetHeight = Math.max(1, Math.round(origHeight * scale));

    if (scale === 1 && file.size <= maxBytes) {
      return file;
    }

    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D context unavailable");

    const draw = (w: number, h: number) => {
      canvas.width = w;
      canvas.height = h;
      ctx.drawImage(source, 0, 0, w, h);
    };

    draw(targetWidth, targetHeight);

    const qualities = [initialQuality, 0.75, 0.65, 0.55, 0.45];
    let blob = await canvasToBlob(canvas, qualities[0]);

    for (let i = 1; i < qualities.length && blob.size > maxBytes; i++) {
      blob = await canvasToBlob(canvas, qualities[i]);
    }

    // If still over the byte budget, shrink dimensions further
    while (blob.size > maxBytes && Math.max(targetWidth, targetHeight) > 800) {
      targetWidth = Math.max(1, Math.round(targetWidth * 0.75));
      targetHeight = Math.max(1, Math.round(targetHeight * 0.75));
      draw(targetWidth, targetHeight);
      blob = await canvasToBlob(canvas, 0.7);
    }

    // If re-encoding didn't make it smaller and dimensions didn't change, keep original
    if (scale === 1 && blob.size >= file.size) {
      return file;
    }

    return new File([blob], toJpegFileName(file.name), {
      type: "image/jpeg",
      lastModified: file.lastModified,
    });
  } finally {
    cleanup();
  }
}

/**
 * Splits files into batches so each upload request stays under maxBatchBytes.
 */
export function batchFilesBySize(
  files: File[],
  maxBatchBytes = 4 * 1024 * 1024,
): File[][] {
  const batches: File[][] = [];
  let current: File[] = [];
  let currentBytes = 0;

  for (const file of files) {
    if (current.length > 0 && currentBytes + file.size > maxBatchBytes) {
      batches.push(current);
      current = [];
      currentBytes = 0;
    }
    current.push(file);
    currentBytes += file.size;
  }

  if (current.length > 0) {
    batches.push(current);
  }

  return batches;
}
