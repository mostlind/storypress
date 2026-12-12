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

  // With photos, faces come from the photos themselves (they're attached to the
  // portrait and page prompts), so a written guess at glasses or a beard can only
  // contradict them. Without photos, the description is all the illustrator has.
  const appearanceGuidance =
    photoBuffers.length > 0
      ? `I'm also providing ${photoBuffers.length} uploaded photos from the story. Use them to work out who is who, their approximate age, and their build. For anyone who appears in the photos, do NOT describe facial features at all — no glasses, facial hair, hair color or style, eye color, or skin tone: their real photos are passed to the illustrator separately and are the only source of truth for their face, so any written facial detail risks contradicting them. For someone who appears in none of the photos, you may include facial details the transcript states explicitly, but never guess.`
      : `Only state physical details clearly supported by the transcript — do not invent facial hair, glasses, or features you aren't sure about.`;

  const prompt = [
    {
      text: `You are preparing the cast list for an illustrated personal storybook based on an interview. Never mention photo filenames like "image_0.png".

Interview transcript:

${transcript}

${appearanceGuidance}

Identify every distinct person (and any recurring pet) involved in the story who should have a consistent character portrait. Include the storyteller if they appear in the story (use their real name if mentioned, otherwise "Me"). Deduplicate people mentioned under multiple nicknames.

For each character, return:
- name: their name as used in the story
- description: 1-3 sentences covering ${photoBuffers.length > 0 ? "their approximate age and build (plus stated facial details only for people not in the photos)" : "their visual appearance"}, vibe/personality, and relationships to other characters.`,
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

// ─── Strip guessed facial details when real photos exist ─────────────────────

const strippedDescriptionSchema = z.object({
  description: z
    .string()
    .describe(
      "The description with every facial-appearance detail removed, everything else kept.",
    ),
});

// When a character has real reference photos, the photos are the only source of
// facial truth. A description written earlier (by extraction, or typed by the
// user) may still say "glasses" or "beard"; sent alongside the photos that wording
// can override them, so it is removed before any portrait or page prompt.
export async function stripFacialDetails(
  name: string,
  description: string,
): Promise<string> {
  if (!description.trim()) return description;

  try {
    const response = await getAi().models.generateContent({
      model: MODEL,
      contents: [
        {
          text: `Rewrite this character description for ${name}, removing every detail about their face or head: glasses or sunglasses, facial hair or clean-shaven, hair color/length/style, baldness, eye color, skin tone, freckles, wrinkles, smile, and similar. Keep everything else exactly as it is: name, approximate age, height and build, personality, relationships, role in the story, and typical clothing. Do not add anything new.

Description:
${description}`,
        },
      ],
      config: {
        responseMimeType: "application/json",
        responseJsonSchema: zodToJsonSchema(strippedDescriptionSchema),
      },
    });
    const { description: stripped } = strippedDescriptionSchema.parse(
      JSON.parse(response.text!),
    );
    return stripped.trim() || description;
  } catch (err) {
    // The prompts also tell the model to trust photos over text, so falling
    // back to the original wording is safe, just less strict.
    console.warn(
      `[stripFacialDetails] Failed for ${name}, using original description:`,
      (err as Error).message,
    );
    return description;
  }
}

// ─── Decisions API: select relevant references ───────────────────────────────

const CHARACTER_BEAT_THRESHOLD = 0.6;
const PHOTO_BEAT_THRESHOLD = 0.7;
const MAX_PHOTOS_PER_BEAT = 2;
const CHARACTER_PHOTO_THRESHOLD = 0.6;
// How hard an obscured face (sunglasses, turned away, shadowed) counts against a
// photo when ranking: score = shows-person − penalty × obscured.
const OBSCURED_FACE_PENALTY = 0.5;
const MAX_PHOTOS_PER_CHARACTER = 3;
const MAX_DECISION_QUESTIONS = 1000;

export interface BeatReferenceSelection {
  characterIndices: number[];
  photoIndices: number[];
}

// Returns the indices of the best photos of this person, best first, or null if
// the selection call failed (so callers don't save a failure as "no photos").
export async function selectCharacterPhotos({
  name,
  description,
  photoBuffers,
}: {
  name: string;
  description: string;
  photoBuffers: Buffer[];
}): Promise<number[] | null> {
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
        // Medium (256 tokens) rather than low (64): telling two similar-looking
        // people apart, or spotting sunglasses, needs the extra detail.
        resolution: "medium" as const,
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
    questions[`o${p}`] = {
      type: "noul",
      instructions: `In Photo ${p}, is ${name}'s face hidden or hard to read — wearing sunglasses, turned away or in profile, mostly covered by a hat, mask, hand, or hair, in heavy shadow, blurred, or very small?`,
      criteria: {
        true_description: `${name}'s eyes or much of their face cannot be clearly seen in Photo ${p}.`,
        false_description: `${name}'s full face, including both eyes, is clearly visible in Photo ${p}, or ${name} is not in Photo ${p}.`,
      },
    };
  }

  try {
    const res = await getDecisionAi().decisions.create({
      model: DECISION_MODEL,
      input,
      questions,
    });

    const scored: Array<{ index: number; prob: number; score: number }> = [];
    for (let p = 0; p < photoBuffers.length; p++) {
      const ans = res.answers?.[`p${p}`];
      const prob = ans?.type === "noul" ? (ans.noul ?? 0) : 0;
      const obscuredAns = res.answers?.[`o${p}`];
      const obscured =
        obscuredAns?.type === "noul" ? (obscuredAns.noul ?? 0) : 0;
      if (prob >= CHARACTER_PHOTO_THRESHOLD) {
        scored.push({
          index: p,
          prob,
          score: prob - OBSCURED_FACE_PENALTY * obscured,
        });
      }
    }

    // A clear face ranks above a more certain match in sunglasses, but an
    // obscured photo is still kept if it is the only one of this person.
    const selected = scored
      .sort((a, b) => b.score - a.score)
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
    return null;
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

// Everything the illustrator gets to keep one character's likeness: a painted
// identity image (the three-view turnaround sheet when there is one, otherwise
// the single portrait) plus real photos of the person.
export interface CharacterReference {
  name: string;
  identity: { kind: "turnaround" | "portrait"; buffer: Buffer } | null;
  photos: Buffer[];
}

// Gemini image models accept a limited number of input images per request.
const MAX_INPUT_IMAGES = 14;

// Fits the style reference, character references and scene photos into the
// image limit. Likeness matters most, so real character photos are cut last:
// scene photos go first, then character photos are trimmed evenly, keeping at
// least one per character for as long as possible. Identity images always stay.
function fitImageBudget(
  references: CharacterReference[],
  scenePhotos: Buffer[],
): { references: CharacterReference[]; scenePhotos: Buffer[] } {
  const fixed = 1 + references.filter((r) => r.identity).length; // style + identities
  let scene = [...scenePhotos];
  let perCharacter = Math.max(0, ...references.map((r) => r.photos.length));
  const count = () =>
    fixed +
    scene.length +
    references.reduce((n, r) => n + Math.min(r.photos.length, perCharacter), 0);

  while (count() > MAX_INPUT_IMAGES && scene.length > 0) scene = scene.slice(0, -1);
  while (count() > MAX_INPUT_IMAGES && perCharacter > 0) perCharacter--;

  return {
    references: references.map((r) => ({
      ...r,
      photos: r.photos.slice(0, perCharacter),
    })),
    scenePhotos: scene,
  };
}

// Prompt parts that pin down each character's face, shared by pages and covers.
function characterReferenceParts(
  references: CharacterReference[],
  where: "scene" | "cover",
): Part[] {
  const parts: Part[] = [];
  for (const ref of references) {
    if (ref.identity?.kind === "turnaround") {
      parts.push(
        {
          text: `CHARACTER IDENTITY SHEET — this is ${ref.name}, painted from three angles (front, three-quarter, and smiling). It is the authoritative visual truth for ${ref.name}'s face, hair, and build from every angle. Reproduce this exact person wherever ${ref.name} appears on the ${where}, at whatever angle and expression the moment needs. Never copy the sheet's side-by-side layout or plain background.`,
        },
        toInlineImage(ref.identity.buffer),
      );
    } else if (ref.identity) {
      parts.push(
        {
          text: `CHARACTER IDENTITY REFERENCE — this is ${ref.name}. This portrait is the authoritative visual truth for ${ref.name}. Reproduce this exact face (face shape, eyes, nose, mouth, hair, facial hair or clean-shaven look, skin tone, and build) wherever ${ref.name} appears on the ${where}.`,
        },
        toInlineImage(ref.identity.buffer),
      );
    }

    if (ref.photos.length > 0) {
      parts.push({
        text: `REAL PHOTO(S) OF ${ref.name} — use these only to keep ${ref.name}'s real facial likeness exact: face shape, eyes, eyebrows, nose, mouth, hair, facial hair (or none), age, and skin tone. If they disagree with any written description, trust the photos. Do not copy their clothing, background, lighting, or composition, and render ${ref.name} in the book's painted style, never photorealistic.`,
      });
      for (const buf of ref.photos) parts.push(toInlineImage(buf));
    }
  }
  return parts;
}

export interface BeatIllustrationInput {
  brief: string;
  beatIndex: number;
  referenceBuffers: Buffer[];
  characters?: Array<{ name: string; description: string }>;
  characterReferences?: CharacterReference[];
  correction?: string;
  styleId?: string;
  log?: PromptLog | null;
}

const PAGE_RULES = `Rules for this image:
- Exactly one scene in a single continuous frame — no panels, split frames, insets, borders, or collage.
- No text of any kind: no signs, storefront names, logos, labels, captions, or lettering. Render any signage as blank or illegible shapes.
- Facial likeness is the top priority: every character with an attached identity sheet, portrait, or real photos MUST look unmistakably like that exact person, from whatever angle they are seen — preserve their exact face shape, eyes, eyebrows, nose, mouth, hair color/length/style, facial hair (or lack of it), skin tone, and build. Never substitute a generic illustrated face.
- Match the painting medium, brushwork, paper texture, and color palette of the style reference image.`;

// Text descriptions only for characters without a painted identity image, so
// prose details (e.g. a guessed beard or outfit) never contradict the painting.
function castSectionFor(
  cast: Array<{ name: string; description: string }>,
  references: CharacterReference[],
  where: "scene" | "cover scene",
): string {
  const withIdentity = new Set(
    references.filter((r) => r.identity).map((r) => r.name.toLowerCase()),
  );
  const withPhotos = new Set(
    references
      .filter((r) => r.photos.length > 0)
      .map((r) => r.name.toLowerCase()),
  );
  const described = cast.filter((c) => !withIdentity.has(c.name.toLowerCase()));
  if (described.length === 0) return "";

  const lines = described.map((c) =>
    withPhotos.has(c.name.toLowerCase())
      ? `- ${c.name}: ${c.description} (real photos attached below; for their face, trust the photos over this text)`
      : `- ${c.name}: ${c.description}`,
  );
  return `\n\nAdditional characters in this ${where} (no painted portrait attached):\n${lines.join("\n")}`;
}

function buildBeatParts({
  brief,
  beatIndex,
  referenceBuffers,
  characters,
  characterReferences,
  correction,
  styleId,
}: BeatIllustrationInput): Part[] {
  const style = getStylePreset(styleId);
  const styleRefBuffer = getStyleReferenceBuffer(styleId);
  const cast = characters ?? [];
  const { references, scenePhotos: refs } = fitImageBudget(
    characterReferences ?? [],
    referenceBuffers,
  );

  const castSection = castSectionFor(cast, references, "scene");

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

  parts.push(...characterReferenceParts(references, "scene"));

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

  // With photos, the caller passes a description already stripped of facial
  // details (see stripFacialDetails), and it is framed as non-facial context.
  const descriptionLine =
    referencePhotos.length > 0
      ? `About ${name} (personality, age, and build only — take their face and hair entirely from the reference photos): ${description}`
      : `Description: ${description}`;

  parts.push(
    {
      text: "ART STYLE REFERENCE ONLY — match this painting medium, brushwork, paper texture, and warm muted palette. Do NOT copy its landscape or background.",
    },
    toInlineImage(styleRefBuffer),
    {
      text: `Character: ${name}
${descriptionLine}

Show ${name} from the shoulders up or chest up, facing mostly toward the viewer with a natural, warm expression. Use a simple, soft, uncluttered warm paper wash background. No text, no labels, no borders, no other people. Square 1:1.`,
    },
  );

  const result = await requestImage(
    [{ role: "user", parts }],
    `portrait-${slugify(name)}`,
    createPromptLog(`portrait-${slugify(name)}`),
    PORTRAIT_IMAGE_CONFIG,
  );
  return result?.buffer ?? null;
}

function slugify(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "character";
}

// ─── Generate a multi-angle character turnaround sheet ───────────────────────

const TURNAROUND_IMAGE_CONFIG = { aspectRatio: "16:9", imageSize: "1K" };

// A single front-facing portrait leaves the model guessing how someone looks in
// profile or mid-laugh, so angled poses drift. This paints the same person from
// three angles, using the approved portrait plus the real photos, and the sheet
// becomes the identity anchor for every page and cover. Internal only.
export async function generateCharacterTurnaround({
  name,
  description,
  portrait,
  referencePhotos = [],
  styleId,
}: {
  name: string;
  description: string;
  portrait: Buffer;
  referencePhotos?: Buffer[];
  styleId?: string;
}): Promise<Buffer | null> {
  const style = getStylePreset(styleId);
  const styleRefBuffer = getStyleReferenceBuffer(styleId);

  const parts: Part[] = [
    {
      text: `Create a character turnaround reference sheet for a personal storybook, in the exact art style of the book.

Art style (${style.name}):
${style.prompt}`,
    },
    {
      text: `APPROVED PORTRAIT OF ${name} — this painted portrait is exactly how ${name} looks in this book. Keep this same face, hair, skin tone, age, and painting style in every view.`,
    },
    toInlineImage(portrait),
  ];

  if (referencePhotos.length > 0) {
    parts.push({
      text: `REAL PHOTO(S) OF ${name} — use these to get ${name}'s face right from each angle (especially the three-quarter view): face shape, nose and jaw in profile, eyes, eyebrows, hair, facial hair (or none). Render in the painted style, never photorealistic.`,
    });
    for (const buf of referencePhotos) parts.push(toInlineImage(buf));
  }

  parts.push(
    {
      text: "ART STYLE REFERENCE ONLY — match this painting medium, brushwork, paper texture, and palette. Do NOT copy its subject or composition.",
    },
    toInlineImage(styleRefBuffer),
    {
      text: `Character: ${name}
About ${name}: ${description}

Paint ${name} three times, side by side, left to right, at the same scale, from the chest up:
1. Front view, facing the viewer, relaxed neutral expression.
2. Three-quarter view, head and shoulders turned about 45 degrees to the viewer's left.
3. Front view with a warm, natural smile.

It must be unmistakably the same person in all three views: identical face, hair, clothing, and lighting. Use one continuous soft, plain warm paper wash background. No text, labels, numbers, arrows, borders, panels, or dividing lines. No other people.`,
    },
  );

  const result = await requestImage(
    [{ role: "user", parts }],
    `turnaround-${slugify(name)}`,
    createPromptLog(`turnaround-${slugify(name)}`),
    TURNAROUND_IMAGE_CONFIG,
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
  characterReferences = [],
  referenceBuffers: sceneBuffers = [],
  correction,
  styleId,
  log,
}: {
  brief: string;
  characters?: Array<{ name: string; description: string }>;
  characterReferences?: CharacterReference[];
  referenceBuffers?: Buffer[];
  correction?: string;
  styleId?: string;
  log?: PromptLog | null;
}): Promise<Buffer | null> {
  const style = getStylePreset(styleId);
  const styleRefBuffer = getStyleReferenceBuffer(styleId);
  const { references, scenePhotos: referenceBuffers } = fitImageBudget(
    characterReferences,
    sceneBuffers,
  );

  const castSection = castSectionFor(characters, references, "cover scene");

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

  parts.push(...characterReferenceParts(references, "cover"));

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
- Facial likeness is the top priority for every character with an attached identity sheet, portrait, or real photos.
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
