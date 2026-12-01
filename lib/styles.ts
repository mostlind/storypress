import * as fs from "fs";
import * as path from "path";

export interface StylePreset {
  id: string;
  name: string;
  description: string;
  prompt: string;
  // Path relative to /public so it can also be served as a thumbnail later.
  referenceImagePath: string;
}

export const DEFAULT_STYLE_ID = "watercolor-gouache";

export const STYLE_PRESETS: Record<string, StylePreset> = {
  "watercolor-gouache": {
    id: "watercolor-gouache",
    name: "Watercolor & Gouache",
    description:
      "Warm, hand-painted picture book illustrations on cold-press paper.",
    prompt:
      "Hand-painted gouache and watercolor on lightly textured cold-press paper. Soft painted edges and visible brush texture — no black ink outlines, no cel shading, no digital gloss, no 3D-render look. A warm, slightly muted palette (ochres, dusty blues, sage greens, soft coral) with gentle natural light. People have natural proportions — not chibi, cartoon, or caricature — and specific, recognisable faces. Uncluttered compositions with a clear focal point, keeping important details away from the edges since pages are trimmed when printed.",
    referenceImagePath: "styles/watercolor-gouache.jpg",
  },
};

const bufferCache = new Map<string, Buffer>();

export function getStylePreset(styleId?: string): StylePreset {
  if (styleId && STYLE_PRESETS[styleId]) {
    return STYLE_PRESETS[styleId];
  }
  return STYLE_PRESETS[DEFAULT_STYLE_ID];
}

export function getStyleReferenceBuffer(styleId?: string): Buffer {
  const preset = getStylePreset(styleId);
  const cached = bufferCache.get(preset.id);
  if (cached) return cached;

  const fullPath = path.join(
    process.cwd(),
    "public",
    preset.referenceImagePath,
  );
  const buf = fs.readFileSync(fullPath);
  bufferCache.set(preset.id, buf);
  return buf;
}
