import { PDFDocument, rgb, degrees, type PDFFont } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import sharp from "sharp";
import * as fs from "fs";
import * as path from "path";
import type { StoryBeat } from "@/types";

const FONTS_DIR = path.join(process.cwd(), "fonts");

function loadFonts() {
  return {
    regular: fs.readFileSync(path.join(FONTS_DIR, "Lora.ttf")),
    italic: fs.readFileSync(path.join(FONTS_DIR, "Lora-Italic.ttf")),
  };
}

async function createDoc() {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const { regular, italic } = loadFonts();
  const serif = await doc.embedFont(regular);
  const serifBold = await doc.embedFont(italic); // use italic as accent; both are embedded
  return { doc, serif, serifBold };
}

// Lulu 8.5x8.5 square with 0.125" bleed on all sides.
// Matches template/.../Interior Templates/Single Pages/PDF (630x630pt).
const TRIM = 8.5 * 72; // 612pt — trim size
const PAGE_W = (8.5 + 0.125 * 2) * 72; // 630pt — trim + left/right bleed
const PAGE_H = (8.5 + 0.125 * 2) * 72; // 630pt — trim + top/bottom bleed
const BLEED = 0.125 * 72; // 9pt
const MARGIN = (0.125 + 0.75) * 72; // 63pt (bleed + 0.75" safe area)

const CREAM = rgb(0.98, 0.96, 0.93);
const INK = rgb(0.12, 0.1, 0.09);
const MUTED = rgb(0.55, 0.5, 0.46);

// Lulu hardcover case wrap spine formula: (0.0025 * interiorPageCount) + 0.2 inches
export function calcSpineWidth(interiorPageCount: number): number {
  return (0.0025 * interiorPageCount + 0.2) * 72; // in points
}

// ── Interior PDF (24 pages: 12 text + 12 image) ──────────────────────────────

export async function generateInteriorPdf(
  beats: StoryBeat[],
  getBeatImageBuffer: (imagePath: string) => Promise<Buffer | null>,
): Promise<Buffer> {
  const { doc, serif, serifBold } = await createDoc();

  for (let i = 0; i < beats.length; i++) {
    const beat = beats[i];

    // Left page — text
    const textPage = doc.addPage([PAGE_W, PAGE_H]);
    textPage.drawRectangle({
      x: 0,
      y: 0,
      width: PAGE_W,
      height: PAGE_H,
      color: CREAM,
    });

    textPage.drawText(String(i + 1), {
      x: MARGIN,
      y: PAGE_H - MARGIN + 18,
      size: 9,
      font: serif,
      color: MUTED,
    });

    textPage.drawRectangle({
      x: MARGIN,
      y: PAGE_H - MARGIN,
      width: PAGE_W - MARGIN * 2,
      height: 0.75,
      color: MUTED,
    });

    textPage.drawText(beat.text, {
      x: MARGIN,
      y: PAGE_H / 2 + 40,
      size: 13,
      font: serifBold,
      color: INK,
      maxWidth: PAGE_W - MARGIN * 2,
      lineHeight: 22,
    });

    textPage.drawRectangle({
      x: MARGIN,
      y: MARGIN - 12,
      width: PAGE_W - MARGIN * 2,
      height: 0.75,
      color: MUTED,
    });

    // Right page — full-bleed image
    const imgPage = doc.addPage([PAGE_W, PAGE_H]);
    imgPage.drawRectangle({
      x: 0,
      y: 0,
      width: PAGE_W,
      height: PAGE_H,
      color: rgb(0.15, 0.13, 0.12),
    });

    if (beat.image_path) {
      try {
        const buf = await getBeatImageBuffer(beat.image_path);
        if (buf) {
          const img = await doc.embedJpg(buf);
          const { width, height } = img.scale(1);
          const scale = Math.max(PAGE_W / width, PAGE_H / height);
          const drawW = width * scale;
          const drawH = height * scale;
          imgPage.drawImage(img, {
            x: (PAGE_W - drawW) / 2,
            y: (PAGE_H - drawH) / 2,
            width: drawW,
            height: drawH,
          });
        }
      } catch {
        // Leave dark background if image fails
      }
    }
  }

  const bytes = await doc.save();
  return Buffer.from(bytes);
}

// ── Cover PDF (single wide page: back | spine | front, with full case-wrap margins) ──

// Hardcover case wrap requires bleed (0.125") + wrap/hinge allowance (0.75") on all sides
const WRAP = 0.75 * 72; // 54pt — wraps around the physical boards
const EXTRA = BLEED + WRAP; // 63pt — total margin outside trim on each edge
const SAFE = EXTRA + 0.35 * 72; // safe zone for text/design inside trim

export const DEFAULT_SPINE_COLOR = "#26211d";

function hexToRgb(hex?: string | null) {
  const clean = (hex ?? "").replace(/^#/, "").trim();
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return INK;
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  return rgb(r, g, b);
}

// Sample the dominant/mean color of the cover art and darken it into a rich,
// high-contrast bookbinding spine color suitable for cream spine lettering.
export async function extractSpineColor(coverBuffer: Buffer): Promise<string> {
  try {
    const stats = await sharp(coverBuffer).stats();
    const [r, g, b] = stats.channels.slice(0, 3).map((c) => c.mean);
    // Darken to ~28% luminance while preserving hue so cream text pops cleanly.
    const factor = 0.32;
    const dr = Math.max(20, Math.min(95, Math.round(r * factor)));
    const dg = Math.max(18, Math.min(90, Math.round(g * factor)));
    const db = Math.max(18, Math.min(95, Math.round(b * factor)));
    return (
      "#" + [dr, dg, db].map((v) => v.toString(16).padStart(2, "0")).join("")
    );
  } catch {
    return DEFAULT_SPINE_COLOR;
  }
}

function wrapText(
  text: string,
  font: PDFFont,
  fontSize: number,
  maxWidth: number,
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

// Pre-crop an image to the exact target aspect ratio so it fills a cover panel
// edge-to-edge without bleeding into the spine.
async function fitPanelImage(
  buf: Buffer,
  panelW: number,
  panelH: number,
): Promise<Buffer> {
  const targetW = Math.round((panelW / 72) * 300);
  const targetH = Math.round((panelH / 72) * 300);
  return sharp(buf)
    .resize(targetW, targetH, { fit: "cover", position: "centre" })
    .jpeg({ quality: 92 })
    .toBuffer();
}

export interface CoverPdfOptions {
  frontCoverBuffer?: Buffer | null;
  backCoverBuffer?: Buffer | null;
  backBlurb?: string | null;
  spineColor?: string | null;
}

export async function generateCoverPdf(
  title: string,
  interiorPageCount: number,
  options: CoverPdfOptions = {},
): Promise<Buffer> {
  const spineW = calcSpineWidth(interiorPageCount);

  // Lulu case wrap dimensions:
  // Width  = extra + back trim + spine + front trim + extra  (~19" for 8.5x8.5 w/ 24pp)
  // Height = extra + trim height + extra                     (~10.25" for 8.5x8.5)
  const panelW = EXTRA + TRIM;
  const coverW = panelW + spineW + panelW;
  const coverH = EXTRA + TRIM + EXTRA;

  const { doc, serif, serifBold } = await createDoc();
  const page = doc.addPage([coverW, coverH]);

  const spineX = panelW;
  const frontX = panelW + spineW;
  const spineFill = hexToRgb(options.spineColor);

  // Base background
  page.drawRectangle({
    x: 0,
    y: 0,
    width: coverW,
    height: coverH,
    color: CREAM,
  });

  // ── Back cover (left panel: 0 .. panelW) ──────────────────────────────────
  if (options.backCoverBuffer) {
    try {
      const fitted = await fitPanelImage(
        options.backCoverBuffer,
        panelW,
        coverH,
      );
      const backImg = await doc.embedJpg(fitted);
      page.drawImage(backImg, {
        x: 0,
        y: 0,
        width: panelW,
        height: coverH,
      });
    } catch {
      // Fallback to cream background
    }
  }

  const backTrimCenterX = EXTRA + TRIM / 2;
  const backBlurb = options.backBlurb?.trim();
  if (backBlurb) {
    const blurbSize = 12;
    const lineHeight = 20;
    const maxBlurbW = TRIM - 2.2 * 72;
    const lines = wrapText(backBlurb, serif, blurbSize, maxBlurbW);
    const boxPadX = 28;
    const boxPadY = 24;
    const textBlockH = lines.length * lineHeight;
    const boxW = maxBlurbW + boxPadX * 2;
    const boxH = textBlockH + boxPadY * 2;
    const boxX = backTrimCenterX - boxW / 2;
    const boxY = coverH / 2 - boxH / 2;

    page.drawRectangle({
      x: boxX,
      y: boxY,
      width: boxW,
      height: boxH,
      color: CREAM,
      opacity: options.backCoverBuffer ? 0.88 : 1,
    });

    lines.forEach((line, idx) => {
      const lineW = serif.widthOfTextAtSize(line, blurbSize);
      page.drawText(line, {
        x: backTrimCenterX - lineW / 2,
        y: boxY + boxH - boxPadY - blurbSize - idx * lineHeight,
        size: blurbSize,
        font: serif,
        color: INK,
      });
    });
  }

  const colophon = "FABLEBOUND";
  const colophonSize = 8.5;
  const colophonW = serif.widthOfTextAtSize(colophon, colophonSize);
  if (options.backCoverBuffer) {
    page.drawRectangle({
      x: backTrimCenterX - colophonW / 2 - 12,
      y: SAFE - 6,
      width: colophonW + 24,
      height: colophonSize + 12,
      color: CREAM,
      opacity: 0.82,
    });
  }
  page.drawText(colophon, {
    x: backTrimCenterX - colophonW / 2,
    y: SAFE,
    size: colophonSize,
    font: serif,
    color: INK,
  });

  // ── Front cover (right panel: frontX .. coverW) ───────────────────────────
  if (options.frontCoverBuffer) {
    try {
      const fitted = await fitPanelImage(
        options.frontCoverBuffer,
        panelW,
        coverH,
      );
      const frontImg = await doc.embedJpg(fitted);
      page.drawImage(frontImg, {
        x: frontX,
        y: 0,
        width: panelW,
        height: coverH,
      });
    } catch {
      // Fallback to cream background
    }
  }

  const frontTrimCenterX = frontX + TRIM / 2;
  const titleText = title.trim() || "My Storybook";
  const titleSize =
    titleText.length > 34 ? 24 : titleText.length > 22 ? 30 : 36;
  const titleLineHeight = titleSize * 1.25;
  const maxTitleW = TRIM - 1.75 * 72;
  const titleLines = wrapText(titleText, serifBold, titleSize, maxTitleW);

  if (options.frontCoverBuffer) {
    // Soft translucent cream title plaque in the upper third of the trim area
    const padX = 32;
    const padY = 22;
    const widest = Math.max(
      ...titleLines.map((l) => serifBold.widthOfTextAtSize(l, titleSize)),
      180,
    );
    const plaqueW = Math.min(TRIM - 1.1 * 72, widest + padX * 2);
    const plaqueH = titleLines.length * titleLineHeight + padY * 2;
    const plaqueX = frontTrimCenterX - plaqueW / 2;
    const plaqueY = coverH - SAFE - plaqueH - 12;

    page.drawRectangle({
      x: plaqueX,
      y: plaqueY,
      width: plaqueW,
      height: plaqueH,
      color: CREAM,
      opacity: 0.88,
    });

    titleLines.forEach((line, idx) => {
      const lineW = serifBold.widthOfTextAtSize(line, titleSize);
      page.drawText(line, {
        x: frontTrimCenterX - lineW / 2,
        y: plaqueY + plaqueH - padY - titleSize - idx * titleLineHeight,
        size: titleSize,
        font: serifBold,
        color: INK,
      });
    });
  } else {
    // Classic typographic fallback when no front cover illustration exists
    page.drawRectangle({
      x: frontX + 0.75 * 72,
      y: coverH - SAFE,
      width: TRIM - 1.5 * 72,
      height: 1.5,
      color: INK,
    });

    const startY = coverH / 2 + ((titleLines.length - 1) * titleLineHeight) / 2;
    titleLines.forEach((line, idx) => {
      const lineW = serifBold.widthOfTextAtSize(line, titleSize);
      page.drawText(line, {
        x: frontTrimCenterX - lineW / 2,
        y: startY - idx * titleLineHeight,
        size: titleSize,
        font: serifBold,
        color: INK,
      });
    });
  }

  // ── Spine (center panel: spineX .. spineX + spineW) ───────────────────────
  page.drawRectangle({
    x: spineX,
    y: 0,
    width: spineW,
    height: coverH,
    color: spineFill,
  });

  // Spine title — rotated -90° (reads top-to-bottom on US spines), centered
  const maxSpineTextLen = TRIM - 1.5 * 72;
  let spineFontSize = Math.min(10.5, spineW * 0.56);
  let spineLabel = titleText;
  while (
    spineFontSize > 7 &&
    serifBold.widthOfTextAtSize(spineLabel, spineFontSize) > maxSpineTextLen
  ) {
    spineFontSize -= 0.5;
  }
  const spineTextWidth = serifBold.widthOfTextAtSize(spineLabel, spineFontSize);
  const spineTextX = spineX + spineW / 2 - spineFontSize * 0.35;
  const spineTextY = coverH / 2 + spineTextWidth / 2;

  page.drawText(spineLabel, {
    x: spineTextX,
    y: spineTextY,
    size: spineFontSize,
    font: serifBold,
    color: CREAM,
    rotate: degrees(-90),
  });

  const bytes = await doc.save();
  return Buffer.from(bytes);
}
