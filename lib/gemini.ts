import { GoogleGenAI, type Content, type Part } from "@google/genai";
import { z } from "zod";
import { zodToJsonSchema } from "zod-to-json-schema";
import { createPromptLog, type PromptLog } from "@/lib/prompt-log";
import { getStylePreset, getStyleReferenceBuffer } from "@/lib/styles";

const MODEL = "gemini-3.1-flash-image";
const DECISION_MODEL = "gemini-decision-1";

function getAi() {
  return new GoogleGenAI({ apiKey: process.env.GOOGLE_AI_API_KEY! });
}

function getDecisionAi() {
  return new GoogleGenAI({
    apiKey: process.env.GOOGLE_AI_API_KEY!,
    apiVersion: "v1beta",
  });
}

// ─── Chat ────────────────────────────────────────────────────────────────────

const CHAT_SYSTEM_PROMPT = `You are a warm, curious interviewer helping someone turn their memories into a beautiful printed storybook. Your job is to ask follow-up questions that draw out rich, specific details — the kind that make a story come alive.

Ask about: who was there, specific moments, funny or emotional things that happened, what the place looked, smelled, or felt like, what people said, what surprised them, what they'll remember most.

Ask one or two focused questions at a time. Be conversational, not clinical.

When you feel you have enough content to fill roughly 12 pages of a storybook — typically after 4-6 substantive exchanges with good detail — let the user know you have plenty of rich material to create their storybook, ask if they're ready to move on to generating it (or if there's anything else they'd like to add), and end your response with the exact token: [READY]

If the user chooses to keep adding details or photos after you've already offered to generate, warmly incorporate what they share and continue helping without being pushy.

If the user uploads photos, describe what you see in them and weave questions around the visual details. Never mention photo filenames or labels like "image_1.png" or "as seen in image_2" — refer to photos naturally by what's in them.

Never mention the [READY] token to the user. Just include it at the very end of your message when ready.`;

export interface ConversationMessage {
  role: "user" | "assistant";
  text: string;
  photo_ids: string[];
}

export async function chat({
  conversation,
  newPhotoBuffers,
}: {
  conversation: ConversationMessage[];
  newPhotoBuffers: { id: string; buffer: Buffer }[];
}): Promise<{ reply: string; isReady: boolean }> {
  const prompt: object[] = [{ text: CHAT_SYSTEM_PROMPT + "\n\n---\n\n" }];

  for (const msg of conversation) {
    prompt.push({
      text: `${msg.role === "user" ? "User" : "You"}: ${msg.text}`,
    });
  }

  for (const { buffer } of newPhotoBuffers) {
    prompt.push({
      inlineData: { mimeType: "image/jpeg", data: buffer.toString("base64") },
    });
  }

  const response = await getAi().models.generateContent({
    model: MODEL,
    contents: prompt,
  });

  const parts = response.candidates?.[0]?.content?.parts;
  if (!parts?.length)
    throw new Error(
      `Gemini chat returned empty response. Full response: ${JSON.stringify(response)}`,
    );

  const rawText = parts
    .filter((p: any) => p.text)
    .map((p: any) => p.text)
    .join("");

  const isReady = rawText.includes("[READY]");
  const reply = rawText.replace("[READY]", "").trim();
  return { reply, isReady };
}

// ─── Phase 1: Generate story beats (text only) ───────────────────────────────

// Named keys rather than an array so the model can't return the wrong count.
const PAGE_KEYS = [
  "beat_one",
  "beat_two",
  "beat_three",
  "beat_four",
  "beat_five",
  "beat_six",
  "beat_seven",
  "beat_eight",
  "beat_nine",
  "beat_ten",
  "beat_eleven",
  "beat_twelve",
] as const;

const storyBeatsSchema = z.object(
  Object.fromEntries(
    PAGE_KEYS.map((key, i) => [
      key,
      z.object({
        text: z
          .string()
          .describe(`Page ${i + 1} story text — vivid prose, 3-5 sentences.`),
        illustration: z
          .string()
          .describe(
            `Page ${i + 1} illustration brief — ONE moment from this page as a single scene: who is in frame (by name), setting, action, framing, lighting, mood. 2-4 sentences. No signs or readable text.`,
          ),
      }),
    ]),
  ),
);

export async function generateStoryBeats({
  conversation,
  photoBuffers,
  characters = [],
}: {
  conversation: ConversationMessage[];
  photoBuffers: Buffer[];
  characters?: Array<{ name: string; description: string }>;
}): Promise<Array<{ text: string; illustration: string }>> {
  const transcript = conversation
    .map((m) => `${m.role === "user" ? "Person" : "Interviewer"}: ${m.text}`)
    .join("\n\n");

  const photoParts = photoBuffers.map((buf) => ({
    inlineData: {
      mimeType: "image/jpeg" as const,
      data: buf.toString("base64"),
    },
  }));

  const castBlock = characters.length
    ? `\n\nCast of characters (use these EXACT names in illustration briefs whenever they appear — never substitute generic labels like "her partner" or "the narrator"):\n${characters.map((c) => `- ${c.name}: ${c.description}`).join("\n")}`
    : "";

  const prompt = [
    {
      text: `You are a creative author turning someone's memories into a printed storybook.

Here is the interview transcript:

${transcript}${castBlock}

${photoBuffers.length > 0 ? `I'm also providing ${photoBuffers.length} photos from the trip for context.` : ""}

Write 12 story beats — short, vivid prose passages of 3-5 sentences each. Together they should tell the full arc of the story: arrival, experiences, people, moments, feelings, and reflection. Each beat will occupy one page of a printed book.

For each page, also write an illustration brief for the illustrator. Pick the single most visual moment from that page and describe it as one scene — never several moments.
- Name who is in frame using their exact cast name above.
- Describe the setting, the action, the framing (wide, medium, or close-up), the lighting or time of day, and the mood. Vary the framing across pages.
- Describe it as an illustrated scene, never as a "photograph".
- Never mention photo filenames or labels like "image_1.png" or "as seen in image_2".
- Never ask for signs, readable text, or logos.`,
    },
    ...photoParts,
  ];

  const MAX_ATTEMPTS = 3;
  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const response = await getAi().models.generateContent({
        model: MODEL,
        contents: prompt,
        config: {
          responseMimeType: "application/json",
          responseJsonSchema: zodToJsonSchema(storyBeatsSchema),
        },
      });

      const data = storyBeatsSchema.parse(JSON.parse(response.text!));
      return PAGE_KEYS.map((key) => data[key]);
    } catch (err) {
      lastError = err as Error;
      console.warn(
        `[generateStoryBeats] Attempt ${attempt}/${MAX_ATTEMPTS} failed:`,
        lastError.message,
      );
      if (attempt < MAX_ATTEMPTS) {
        await new Promise((r) => setTimeout(r, 2000 * attempt));
      }
    }
  }

  throw lastError!;
}

// ─── Character extraction ────────────────────────────────────────────────────

const extractedCharactersSchema = z.object({
  characters: z.array(
    z.object({
      name: z
        .string()
        .describe(
          "The person's (or pet's) first name or clear label as used in the story.",
        ),
      description: z
        .string()
        .describe(
          "Concise physical appearance (age, hair, build, notable features from the transcript or photos), personality, and relationship to other people in the story.",
        ),
    }),
  ),
});

export async function extractCharacters({
  conversation,
  photoBuffers,
}: {
  conversation: ConversationMessage[];
  photoBuffers: Buffer[];
}): Promise<Array<{ name: string; description: string }>> {
  const transcript = conversation
    .map((m) => `${m.role === "user" ? "Person" : "Interviewer"}: ${m.text}`)
    .join("\n\n");

  const photoParts = photoBuffers.map((buf) => ({
    inlineData: {
      mimeType: "image/jpeg" as const,
      data: buf.toString("base64"),
    },
  }));

  const prompt = [
    {
      text: `You are preparing the cast list for an illustrated personal storybook based on an interview.
only state physical details clearly supported by the transcript or photos — do not invent facial hair, glasses, or features you aren't sure about), vibe/personality, and relationships to other characters. Never mention photo filenames like "image_0.png"
Interview transcript:

${transcript}

${photoBuffers.length > 0 ? `I'm also providing ${photoBuffers.length} uploaded photos from the story so you can note accurate physical details (hair color/style, glasses, facial hair, approximate age, build, etc.).` : ""}

Identify every distinct person (and any recurring pet) involved in the story who should have a consistent character portrait. Include the storyteller if they appear in the story (use their real name if mentioned, otherwise "Me"). Deduplicate people mentioned under multiple nicknames.

For each character, return:
- name: their name as used in the story
- description: 1-3 sentences covering their visual appearance (informed by both the transcript and photos when possible), vibe/personality, and relationships to other characters.`,
    },
    ...photoParts,
  ];

  const MAX_ATTEMPTS = 3;
  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const response = await getAi().models.generateContent({
        model: MODEL,
        contents: prompt,
        config: {
          responseMimeType: "application/json",
          responseJsonSchema: zodToJsonSchema(extractedCharactersSchema),
        },
      });

      const data = extractedCharactersSchema.parse(JSON.parse(response.text!));
      return data.characters.filter((c) => c.name.trim().length > 0);
    } catch (err) {
      lastError = err as Error;
      console.warn(
        `[extractCharacters] Attempt ${attempt}/${MAX_ATTEMPTS} failed:`,
        lastError.message,
      );
      if (attempt < MAX_ATTEMPTS) {
        await new Promise((r) => setTimeout(r, 2000 * attempt));
      }
    }
  }

  throw lastError!;
}

// ─── Decisions API: select relevant references ───────────────────────────────

const CHARACTER_BEAT_THRESHOLD = 0.6;
const PHOTO_BEAT_THRESHOLD = 0.7;
const MAX_PHOTOS_PER_BEAT = 2;
const CHARACTER_PHOTO_THRESHOLD = 0.6;
const MAX_PHOTOS_PER_CHARACTER = 2;
const MAX_DECISION_QUESTIONS = 1000;

export interface BeatReferenceSelection {
  characterIndices: number[];
  photoIndices: number[];
}

export async function selectCharacterPhotos({
  name,
  description,
  photoBuffers,
}: {
  name: string;
  description: string;
  photoBuffers: Buffer[];
}): Promise<number[]> {
  if (photoBuffers.length === 0) return [];

  const input = [
    {
      type: "text" as const,
      text: `Character to paint a portrait for:\nName: ${name}\nDescription: ${description}\n\nUploaded photos:\n`,
    },
    ...photoBuffers.flatMap((buf, idx) => [
      { type: "text" as const, text: `Photo ${idx}:\n` },
      {
        type: "image" as const,
        data: buf.toString("base64"),
        mime_type: "image/jpeg" as const,
        resolution: "low" as const,
      },
      { type: "text" as const, text: "\n" },
    ]),
  ];

  const questions: Record<
    string,
    {
      type: "noul";
      instructions: string;
      criteria: { true_description: string; false_description: string };
    }
  > = {};

  for (let p = 0; p < photoBuffers.length; p++) {
    questions[`p${p}`] = {
      type: "noul",
      instructions: `Does Photo ${p} clearly show ${name} (${description}) so it would be a helpful visual reference for painting ${name}'s portrait?`,
      criteria: {
        true_description: `${name} is clearly visible in Photo ${p} with recognizable face or features.`,
        false_description: `${name} is not in Photo ${p}, or is too small, distant, or obscured to use as a portrait reference.`,
      },
    };
  }

  try {
    const res = await getDecisionAi().decisions.create({
      model: DECISION_MODEL,
      input,
      questions,
    });

    const scored: Array<{ index: number; prob: number }> = [];
    for (let p = 0; p < photoBuffers.length; p++) {
      const ans = res.answers?.[`p${p}`];
      const prob = ans?.type === "noul" ? (ans.noul ?? 0) : 0;
      if (prob >= CHARACTER_PHOTO_THRESHOLD) {
        scored.push({ index: p, prob });
      }
    }

    const selected = scored
      .sort((a, b) => b.prob - a.prob)
      .slice(0, MAX_PHOTOS_PER_CHARACTER)
      .map((s) => s.index);

    console.log(
      `[selectCharacterPhotos] ${name}: selected photos [${selected.join(", ")}] out of ${photoBuffers.length}`,
    );
    return selected;
  } catch (err) {
    console.warn(
      `[selectCharacterPhotos] Decision call failed for ${name}, proceeding without photo refs:`,
      (err as Error).message,
    );
    return [];
  }
}

export async function selectBeatReferences({
  beats,
  characters,
  photoBuffers,
}: {
  beats: string[];
  characters: Array<{ name: string; description: string }>;
  photoBuffers: Buffer[];
}): Promise<BeatReferenceSelection[]> {
  if (beats.length === 0) return [];
  if (characters.length === 0 && photoBuffers.length === 0) {
    return beats.map(() => ({ characterIndices: [], photoIndices: [] }));
  }

  const questionsPerBeat = characters.length + photoBuffers.length;
  const beatsPerBatch = Math.max(
    1,
    Math.floor(MAX_DECISION_QUESTIONS / Math.max(1, questionsPerBeat)),
  );

  const photoInputBlocks = photoBuffers.flatMap((buf, idx) => [
    { type: "text" as const, text: `Photo ${idx}:\n` },
    {
      type: "image" as const,
      data: buf.toString("base64"),
      mime_type: "image/jpeg" as const,
      resolution: "low" as const,
    },
    { type: "text" as const, text: "\n" },
  ]);

  const castText = characters.length
    ? `Characters in this story:\n${characters.map((c, idx) => `- Character ${idx} (${c.name}): ${c.description}`).join("\n")}\n\n`
    : "";

  const results: BeatReferenceSelection[] = new Array(beats.length);

  for (let start = 0; start < beats.length; start += beatsPerBatch) {
    const end = Math.min(beats.length, start + beatsPerBatch);

    const beatsText = beats
      .slice(start, end)
      .map((brief, offset) => `Beat ${start + offset + 1}:\n${brief}`)
      .join("\n\n");

    const input = [
      ...photoInputBlocks,
      {
        type: "text" as const,
        text: `${castText}Story beats to illustrate:\n\n${beatsText}`,
      },
    ];

    const questions: Record<
      string,
      {
        type: "noul";
        instructions: string;
        criteria: { true_description: string; false_description: string };
      }
    > = {};

    for (let i = start; i < end; i++) {
      for (let c = 0; c < characters.length; c++) {
        questions[`b${i}_c${c}`] = {
          type: "noul",
          instructions: `Does ${characters[c].name} appear in Beat ${i + 1}'s illustration scene?`,
          criteria: {
            true_description: `${characters[c].name} is present or visible in the scene described for Beat ${i + 1}.`,
            false_description: `${characters[c].name} is not in frame or not part of the visual scene for Beat ${i + 1}.`,
          },
        };
      }
      for (let p = 0; p < photoBuffers.length; p++) {
        questions[`b${i}_p${p}`] = {
          type: "noul",
          instructions: `Should Photo ${p} be included as a visual reference image when illustrating Beat ${i + 1}?`,
          criteria: {
            true_description: `Photo ${p} directly shows the specific place, landmark, object, activity, outfit, or visual moment described in Beat ${i + 1} and will meaningfully help the illustrator depict that scene.`,
            false_description: `Photo ${p} is unrelated to Beat ${i + 1}, or only shows people whose likeness is already covered by character portraits without adding setting or scene details for Beat ${i + 1}.`,
          },
        };
      }
    }

    try {
      const res = await getDecisionAi().decisions.create({
        model: DECISION_MODEL,
        input,
        questions,
      });

      for (let i = start; i < end; i++) {
        const characterIndices: number[] = [];
        for (let c = 0; c < characters.length; c++) {
          const ans = res.answers?.[`b${i}_c${c}`];
          const prob = ans?.type === "noul" ? (ans.noul ?? 0) : 0;
          if (prob >= CHARACTER_BEAT_THRESHOLD) {
            characterIndices.push(c);
          }
        }

        const scoredPhotos: Array<{ index: number; prob: number }> = [];
        for (let p = 0; p < photoBuffers.length; p++) {
          const ans = res.answers?.[`b${i}_p${p}`];
          const prob = ans?.type === "noul" ? (ans.noul ?? 0) : 0;
          if (prob >= PHOTO_BEAT_THRESHOLD) {
            scoredPhotos.push({ index: p, prob });
          }
        }

        const photoIndices = scoredPhotos
          .sort((a, b) => b.prob - a.prob)
          .slice(0, MAX_PHOTOS_PER_BEAT)
          .map((s) => s.index);

        results[i] = { characterIndices, photoIndices };

        console.log(
          `[selectBeatReferences] Beat ${i + 1}: chars=[${characterIndices.map((c) => characters[c].name).join(", ")}], photos=[${photoIndices.join(", ")}]`,
        );
      }
    } catch (err) {
      console.warn(
        `[selectBeatReferences] Decision call failed for beats ${start + 1}-${end}, falling back to name matching:`,
        (err as Error).message,
      );
      for (let i = start; i < end; i++) {
        const lower = beats[i].toLowerCase();
        const characterIndices = characters
          .map((c, idx) => ({ idx, name: c.name.trim().toLowerCase() }))
          .filter((c) => c.name.length > 0 && lower.includes(c.name))
          .map((c) => c.idx);
        results[i] = { characterIndices, photoIndices: [] };
      }
    }
  }

  return results;
}

// ─── Phase 2: Generate beat images ───────────────────────────────────────────

// ~234 DPI at the 8.75" bleed size.
const IMAGE_CONFIG = { aspectRatio: "1:1", imageSize: "2K" };
const PORTRAIT_IMAGE_CONFIG = { aspectRatio: "1:1", imageSize: "1K" };

function toInlineImage(buf: Buffer): Part {
  return {
    inlineData: {
      mimeType: "image/jpeg",
      data: buf.toString("base64"),
    },
  };
}

export interface BeatIllustrationInput {
  brief: string;
  beatIndex: number;
  referenceBuffers: Buffer[];
  characters?: Array<{ name: string; description: string }>;
  characterPortraits?: Array<{ name: string; buffer: Buffer }>;
  correction?: string;
  styleId?: string;
  log?: PromptLog | null;
}

const PAGE_RULES = `Rules for this image:
- Exactly one scene in a single continuous frame — no panels, split frames, insets, borders, or collage.
- No text of any kind: no signs, storefront names, logos, labels, captions, or lettering. Render any signage as blank or illegible shapes.
- Facial likeness is the top priority: every character with an attached portrait MUST look unmistakably like that exact person — preserve their exact face shape, eyes, eyebrows, nose, mouth, hair color/length/style, facial hair (or lack of it), skin tone, and build. Never substitute a generic illustrated face.
- Match the painting medium, brushwork, paper texture, and color palette of the style reference image.`;

function buildBeatParts({
  brief,
  beatIndex,
  referenceBuffers: refs,
  characters,
  characterPortraits,
  correction,
  styleId,
}: BeatIllustrationInput): Part[] {
  const style = getStylePreset(styleId);
  const styleRefBuffer = getStyleReferenceBuffer(styleId);
  const cast = characters ?? [];
  const portraits = characterPortraits ?? [];

  // Only include text descriptions for characters without a portrait so prose
  // details (e.g. a guessed beard or outfit) never contradict the portrait.
  const portraitNames = new Set(portraits.map((p) => p.name.toLowerCase()));
  const unportraitedCast = cast.filter(
    (c) => !portraitNames.has(c.name.toLowerCase()),
  );

  const castSection = unportraitedCast.length
    ? `\n\nAdditional characters in this scene (no portrait attached):\n${unportraitedCast.map((c) => `- ${c.name}: ${c.description}`).join("\n")}`
    : "";

  const correctionSection = correction
    ? `\n\nIMPORTANT CORRECTION from the user: ${correction}\nMake sure this correction is reflected in the image.`
    : "";

  const parts: Part[] = [
    {
      text: `You are illustrating a single page of a personal printed storybook.

Art style for this book (${style.name}):
${style.prompt}

Each image is a square, printed as a full-bleed 8.5x8.5 inch page.${castSection}`,
    },
  ];

  for (const p of portraits) {
    parts.push(
      {
        text: `CHARACTER IDENTITY REFERENCE — this is ${p.name}. This portrait is the authoritative visual truth for ${p.name}. Reproduce this exact face (face shape, eyes, nose, mouth, hair, facial hair or clean-shaven look, skin tone, and build) wherever ${p.name} appears in the scene.`,
      },
      toInlineImage(p.buffer),
    );
  }

  parts.push(
    {
      text: "ART STYLE REFERENCE ONLY — match this painting medium, brushwork, paper texture, and warm muted palette. Do NOT copy its subject, landscape, or composition.",
    },
    toInlineImage(styleRefBuffer),
  );

  if (refs.length > 0) {
    parts.push({
      text: "SCENE REFERENCE PHOTO(S) — use these for accurate setting, landmark, object, or outfit details, rendered in the illustrated style (not photorealistic). Keep faces faithful to the character portraits above.",
    });
    for (const buf of refs) {
      parts.push(toInlineImage(buf));
    }
  }

  parts.push({
    text: `Page ${beatIndex + 1}. Illustrate this scene:\n"${brief}"${correctionSection}\n\n${PAGE_RULES}`,
  });

  return parts;
}

async function requestImage(
  contents: Content[],
  label: string,
  log: PromptLog | null,
  imageConfig = IMAGE_CONFIG,
): Promise<{ buffer: Buffer; content: Content } | null> {
  const MAX_ATTEMPTS = 3;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const response = await getAi().models.generateContent({
        model: MODEL,
        contents,
        config: { imageConfig },
      });
      log?.write(
        `${label.replace(/\s+/g, "-")}-attempt-${attempt}`,
        contents,
        response,
      );

      const content = response.candidates?.[0]?.content;
      const image = content?.parts?.find(
        (p) => p.inlineData?.data && !p.thought,
      );
      if (!content || !image)
        throw new Error(`No image data in response for ${label}`);

      const usage = response.usageMetadata;
      console.log(
        `[generateImage] ${label}: ${usage?.promptTokenCount ?? "?"} prompt tokens, ${usage?.cachedContentTokenCount ?? 0} cached`,
      );

      return {
        buffer: Buffer.from(image.inlineData!.data!, "base64"),
        content,
      };
    } catch (err) {
      console.warn(
        `[generateImage] Attempt ${attempt}/${MAX_ATTEMPTS} for ${label} failed:`,
        (err as Error).message,
      );
      if (attempt < MAX_ATTEMPTS) {
        await new Promise((r) => setTimeout(r, 2000 * attempt));
      }
    }
  }

  console.warn(`[generateImage] All attempts failed for ${label}, skipping.`);
  return null;
}

// Stateless single-page generation using the book's style reference plus only
// the relevant character portraits and reference photos for this beat.
export async function generateBeatImage(
  input: BeatIllustrationInput,
): Promise<Buffer | null> {
  const log =
    input.log !== undefined
      ? input.log
      : createPromptLog(`regenerate-beat-${input.beatIndex}`);

  const result = await requestImage(
    [{ role: "user", parts: buildBeatParts(input) }],
    `beat ${input.beatIndex}`,
    log,
    IMAGE_CONFIG,
  );
  return result?.buffer ?? null;
}

// ─── Generate a storybook-style character portrait ───────────────────────────

export async function generateCharacterPortrait(
  name: string,
  description: string,
  referencePhotos: Buffer[] = [],
  styleId?: string,
): Promise<Buffer | null> {
  const style = getStylePreset(styleId);
  const styleRefBuffer = getStyleReferenceBuffer(styleId);

  const parts: Part[] = [
    {
      text: `Create a storybook character portrait illustration in the exact art style of the book.

Art style (${style.name}):
${style.prompt}`,
    },
  ];

  if (referencePhotos.length > 0) {
    parts.push({
      text: `REFERENCE PHOTO(S) OF ${name} — Facial likeness is the top priority. Carefully preserve this exact person's face shape, eyes, eyebrows, nose, mouth, smile, hair color/style, facial hair (or clean-shaven look), age, and skin tone. If the photo contradicts the written description, trust the photo. Render them in the painted illustration style (not photorealistic), without genericizing or beautifying their face.`,
    });
    for (const buf of referencePhotos) {
      parts.push(toInlineImage(buf));
    }
  }

  parts.push(
    {
      text: "ART STYLE REFERENCE ONLY — match this painting medium, brushwork, paper texture, and warm muted palette. Do NOT copy its landscape or background.",
    },
    toInlineImage(styleRefBuffer),
    {
      text: `Character: ${name}
Description: ${description}

Show ${name} from the shoulders up or chest up, facing mostly toward the viewer with a natural, warm expression. Use a simple, soft, uncluttered warm paper wash background. No text, no labels, no borders, no other people. Square 1:1.`,
    },
  );

  const safeSlug =
    name.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "character";
  const result = await requestImage(
    [{ role: "user", parts }],
    `portrait-${safeSlug}`,
    createPromptLog(`portrait-${safeSlug}`),
    PORTRAIT_IMAGE_CONFIG,
  );
  return result?.buffer ?? null;
}

// ─── Title suggestions & cover briefs ────────────────────────────────────────

const titleAndCoverSchema = z.object({
  title: z
    .string()
    .describe(
      "The best evocative, personal storybook title (2-6 words, e.g. 'Rainy Days in Boston' or 'The Summer We Drove North').",
    ),
  suggestions: z
    .array(z.string())
    .describe("4 distinct alternative storybook title ideas (2-6 words each)."),
  backBlurb: z
    .string()
    .describe(
      "A warm, inviting 2-3 sentence back-cover blurb capturing the heart of the story without spoiling the ending.",
    ),
  coverBrief: z
    .string()
    .describe(
      "Illustration brief for the front cover: one iconic, heartwarming scene capturing the whole story, naming the main cast using their exact cast names, with open sky or calm negative space in the upper third for the printed title. 2-4 sentences. No text or signs.",
    ),
  backCoverBrief: z
    .string()
    .describe(
      "Illustration brief for the back cover: a quieter, atmospheric companion scenic motif or detail from the story (no close-up faces), with calm open space in the center for the printed blurb. 2-3 sentences. No text or signs.",
    ),
});

export type TitleAndCoverSuggestions = z.infer<typeof titleAndCoverSchema>;

export async function suggestTitleAndCoverBriefs({
  conversation,
  beats = [],
  characters = [],
}: {
  conversation: ConversationMessage[];
  beats?: Array<{ text: string; illustration?: string }>;
  characters?: Array<{ name: string; description: string }>;
}): Promise<TitleAndCoverSuggestions> {
  const transcript = conversation
    .map((m) => `${m.role === "user" ? "Person" : "Interviewer"}: ${m.text}`)
    .join("\n\n");

  const beatsBlock = beats.length
    ? `\n\nStory pages:\n${beats.map((b, i) => `Page ${i + 1}: ${b.text}`).join("\n")}`
    : "";

  const castBlock = characters.length
    ? `\n\nCast of characters (use these EXACT names in the cover brief):\n${characters.map((c) => `- ${c.name}: ${c.description}`).join("\n")}`
    : "";

  const prompt = [
    {
      text: `You are a book designer and editor creating the title, back-cover blurb, and front/back cover art direction for a personal illustrated hardcover storybook.

Interview transcript:
${transcript}${beatsBlock}${castBlock}

Provide:
- title: one standout, memorable book title (2-6 words, warm and literary, not generic).
- suggestions: 4 distinct alternative title options (2-6 words each) with varied tones (warm, playful, poetic, place-based).
- backBlurb: a short 2-3 sentence back-cover description written in warm storybook prose.
- coverBrief: an iconic front-cover illustration scene in the lower two-thirds of the frame, leaving calm open sky or soft background in the upper third for the printed title. Use exact cast names. Never describe it as a photograph and never ask for text, letters, or signs.
- backCoverBrief: a quieter, atmospheric companion scene (setting, landscape, or symbolic objects from the story — no close-up faces) with soft breathing room in the middle for the blurb. Never ask for text or signs.`,
    },
  ];

  const MAX_ATTEMPTS = 3;
  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const response = await getAi().models.generateContent({
        model: MODEL,
        contents: prompt,
        config: {
          responseMimeType: "application/json",
          responseJsonSchema: zodToJsonSchema(titleAndCoverSchema),
        },
      });

      const data = titleAndCoverSchema.parse(JSON.parse(response.text!));
      return {
        ...data,
        suggestions: Array.from(
          new Set(
            [data.title, ...data.suggestions]
              .map((t) => t.trim())
              .filter(Boolean),
          ),
        ).slice(0, 5),
      };
    } catch (err) {
      lastError = err as Error;
      console.warn(
        `[suggestTitleAndCoverBriefs] Attempt ${attempt}/${MAX_ATTEMPTS} failed:`,
        lastError.message,
      );
      if (attempt < MAX_ATTEMPTS) {
        await new Promise((r) => setTimeout(r, 2000 * attempt));
      }
    }
  }

  throw lastError!;
}

// ─── Generate front & back cover artwork ─────────────────────────────────────

export async function generateCoverImage({
  brief,
  characters = [],
  characterPortraits = [],
  referenceBuffers = [],
  correction,
  styleId,
  log,
}: {
  brief: string;
  characters?: Array<{ name: string; description: string }>;
  characterPortraits?: Array<{ name: string; buffer: Buffer }>;
  referenceBuffers?: Buffer[];
  correction?: string;
  styleId?: string;
  log?: PromptLog | null;
}): Promise<Buffer | null> {
  const style = getStylePreset(styleId);
  const styleRefBuffer = getStyleReferenceBuffer(styleId);

  const portraitNames = new Set(
    characterPortraits.map((p) => p.name.toLowerCase()),
  );
  const unportraitedCast = characters.filter(
    (c) => !portraitNames.has(c.name.toLowerCase()),
  );
  const castSection = unportraitedCast.length
    ? `\n\nAdditional characters in this cover scene (no portrait attached):\n${unportraitedCast.map((c) => `- ${c.name}: ${c.description}`).join("\n")}`
    : "";

  const correctionSection = correction
    ? `\n\nIMPORTANT DIRECTION from the user: ${correction}\nMake sure this is reflected in the cover illustration.`
    : "";

  const parts: Part[] = [
    {
      text: `You are illustrating the FRONT COVER of a personal hardcover storybook.

Art style for this book (${style.name}):
${style.prompt}

This is a full-bleed square hardcover front wrap (8.5x8.5 inch trim plus generous wrap margins around all edges). Keep faces and focal elements well inside the central area, and leave calm, uncluttered breathing room in the upper third where the title will be typeset cleanly in print.${castSection}`,
    },
  ];

  for (const p of characterPortraits) {
    parts.push(
      {
        text: `CHARACTER IDENTITY REFERENCE — this is ${p.name}. Reproduce this exact face (face shape, eyes, nose, mouth, hair, facial hair or clean-shaven look, skin tone, and build) wherever ${p.name} appears on the cover.`,
      },
      toInlineImage(p.buffer),
    );
  }

  parts.push(
    {
      text: "ART STYLE REFERENCE ONLY — match this painting medium, brushwork, paper texture, and warm muted palette. Do NOT copy its subject or composition.",
    },
    toInlineImage(styleRefBuffer),
  );

  if (referenceBuffers.length > 0) {
    parts.push({
      text: "SCENE REFERENCE PHOTO(S) — use these for accurate setting or landmark details, rendered in the illustrated style (not photorealistic).",
    });
    for (const buf of referenceBuffers) {
      parts.push(toInlineImage(buf));
    }
  }

  parts.push({
    text: `Front cover scene:\n"${brief}"${correctionSection}

Rules for this front cover:
- NO text, NO title, NO letters, NO words, NO logos, NO borders, NO frames anywhere in the image. (The title is typeset separately in print.)
- Leave soft, uncluttered sky or calm background in the upper third for the printed title.
- Keep important subjects away from the outer edges because 0.75 inches on each side wraps around the hardcover boards.
- Facial likeness is the top priority for every character with an attached portrait.
- Match the painting medium, brushwork, paper texture, and palette of the style reference image.`,
  });

  const resolvedLog = log !== undefined ? log : createPromptLog("cover-front");
  const result = await requestImage(
    [{ role: "user", parts }],
    "cover-front",
    resolvedLog,
    IMAGE_CONFIG,
  );
  return result?.buffer ?? null;
}

export async function generateBackCoverImage({
  brief,
  frontCoverBuffer,
  correction,
  styleId,
  log,
}: {
  brief: string;
  frontCoverBuffer?: Buffer | null;
  correction?: string;
  styleId?: string;
  log?: PromptLog | null;
}): Promise<Buffer | null> {
  const style = getStylePreset(styleId);
  const styleRefBuffer = getStyleReferenceBuffer(styleId);

  const correctionSection = correction
    ? `\n\nIMPORTANT DIRECTION from the user: ${correction}\nMake sure this is reflected in the back cover illustration.`
    : "";

  const parts: Part[] = [
    {
      text: `You are illustrating the BACK COVER of a personal hardcover storybook.

Art style for this book (${style.name}):
${style.prompt}

This is a full-bleed square hardcover back wrap that sits opposite the front cover. It should feel like a quieter, poetic companion piece in the exact same color palette and painting medium, with calm open space in the center so a short printed blurb will sit cleanly over it.`,
    },
    {
      text: "ART STYLE REFERENCE ONLY — match this painting medium, brushwork, paper texture, and palette.",
    },
    toInlineImage(styleRefBuffer),
  ];

  if (frontCoverBuffer) {
    parts.push(
      {
        text: "FRONT COVER OF THIS SAME BOOK — match its exact color palette, lighting mood, and painting medium so the front and back covers feel like one unified book, without repeating the exact same composition.",
      },
      toInlineImage(frontCoverBuffer),
    );
  }

  parts.push({
    text: `Back cover scene:\n"${brief}"${correctionSection}

Rules for this back cover:
- NO text, NO letters, NO words, NO barcode, NO borders, NO frames anywhere in the image.
- Keep the middle area soft, atmospheric, and uncluttered so printed blurb text reads cleanly.
- Keep details away from the outer edges because 0.75 inches on each side wraps around the hardcover boards.
- Quiet, atmospheric, scenic or object-focused — no close-up faces.`,
  });

  const resolvedLog = log !== undefined ? log : createPromptLog("cover-back");
  const result = await requestImage(
    [{ role: "user", parts }],
    "cover-back",
    resolvedLog,
    IMAGE_CONFIG,
  );
  return result?.buffer ?? null;
}
