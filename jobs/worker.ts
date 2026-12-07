/// <reference types="node" />
import { Worker, type Job } from "bullmq";
import { makeRedisConnection, QUEUES } from "@/lib/queue";

const redisConnection = makeRedisConnection();

import {
  generateStoryBeats,
  generateBeatImage,
  generateCoverImage,
  generateBackCoverImage,
  selectBeatReferences,
  suggestTitleAndCoverBriefs,
} from "@/lib/gemini";
import { createPromptLog } from "@/lib/prompt-log";
import {
  generateInteriorPdf,
  generateCoverPdf,
  extractSpineColor,
} from "@/lib/pdf";
import { submitPrintOrder } from "@/lib/lulu";
import { createSupabaseServiceClient } from "@/lib/supabase-server";
import { getSubmitPrintOrderQueue } from "@/lib/queue";
import * as os from "os";
import * as path from "path";
import * as fs from "fs";
import type {
  GenerateStorybookJob,
  GeneratePdfJob,
  SubmitPrintOrderJob,
} from "@/lib/queue";
import type { StoryBeat } from "@/types";

const supabase = createSupabaseServiceClient();

// ── Worker: Generate storybook ───────────────────────────────────────────────
new Worker<GenerateStorybookJob>(
  QUEUES.GENERATE_STORYBOOK,
  async (job: Job<GenerateStorybookJob>) => {
    const { projectId } = job.data;
    console.log(`[generate-storybook] Starting job for project ${projectId}`);

    try {
      const { data: project } = await supabase
        .from("projects")
        .select("*")
        .eq("id", projectId)
        .single();

      if (!project) throw new Error("Project not found");

      const { data: photos } = await supabase
        .from("photos")
        .select("*")
        .eq("project_id", projectId)
        .order("order");

      console.log(
        `[generate-storybook] ${photos?.length ?? 0} photos, ${project.conversation?.length ?? 0} conversation messages`,
      );

      // Download all user photos as buffers (used as reference for both beats + images)
      const photoBuffers: Buffer[] = [];
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "storybook-"));

      for (const photo of photos ?? []) {
        const { data } = await supabase.storage
          .from("photos")
          .download(photo.storage_path);
        if (!data) continue;
        const buf = Buffer.from(await data.arrayBuffer());
        photoBuffers.push(buf);
        fs.writeFileSync(path.join(tmpDir, `${photo.id}.jpg`), buf);
      }

      // Fetch characters and their generated portraits before Phase 1 so the
      // story beats use the exact cast names.
      const { data: characterRows } = await supabase
        .from("characters")
        .select("name, description, portrait_path")
        .eq("project_id", projectId)
        .order("display_order");
      const characterRecords = characterRows ?? [];
      const characters = characterRecords.map(({ name, description }) => ({
        name,
        description,
      }));

      const portraitByIndex = new Map<
        number,
        { name: string; buffer: Buffer }
      >();
      for (const [idx, character] of characterRecords.entries()) {
        if (!character.portrait_path) continue;
        const { data } = await supabase.storage
          .from("portraits")
          .download(character.portrait_path);
        if (data) {
          portraitByIndex.set(idx, {
            name: character.name,
            buffer: Buffer.from(await data.arrayBuffer()),
          });
        }
      }
      console.log(
        `[generate-storybook] ${characters.length} characters loaded (${portraitByIndex.size} with portraits)`,
      );

      // ── Phase 1: Generate 12 story beats (text) ──────────────────────────
      console.log(`[generate-storybook] Phase 1: generating 12 story beats...`);

      const generatedBeats = await generateStoryBeats({
        conversation: project.conversation ?? [],
        photoBuffers,
        characters,
      });

      console.log(`[generate-storybook] Got ${generatedBeats.length} beats`);

      // Save storybook with beats (no images yet)
      const initialBeats: StoryBeat[] = generatedBeats.map(
        ({ text, illustration }) => ({
          text,
          illustration,
          image_path: null,
        }),
      );

      // Generate cover/back briefs, back blurb, and a suggested title.
      const coverMeta = await suggestTitleAndCoverBriefs({
        conversation: project.conversation ?? [],
        beats: generatedBeats,
        characters,
      });

      // Replace the default/raw-first-message title if the user hasn't chosen one yet.
      const firstUserMsg = (project.conversation ?? []).find(
        (m: { role: string }) => m.role === "user",
      )?.text;
      const isDefaultTitle =
        !project.title ||
        project.title === "My Storybook" ||
        (firstUserMsg && project.title === firstUserMsg.slice(0, 80)) ||
        (firstUserMsg && project.title === firstUserMsg.slice(0, 60));

      if (isDefaultTitle && coverMeta.title) {
        await supabase
          .from("projects")
          .update({ title: coverMeta.title })
          .eq("id", projectId);
      }

      const { data: storybook, error: upsertError } = await supabase
        .from("storybooks")
        .upsert(
          {
            project_id: projectId,
            beats: initialBeats,
            cover_image_path: null,
            back_cover_image_path: null,
            cover_brief: coverMeta.coverBrief,
            back_cover_brief: coverMeta.backCoverBrief,
            back_blurb: coverMeta.backBlurb,
            spine_color: null,
            status: "generating_images",
          },
          { onConflict: "project_id" },
        )
        .select()
        .single();

      if (upsertError || !storybook)
        throw new Error(`Failed to save storybook: ${upsertError?.message}`);

      // Decide per-beat (plus front cover) character portraits and scene reference photos.
      const beatBriefs = initialBeats.map((b) => b.illustration ?? b.text);
      const selections = await selectBeatReferences({
        beats: [...beatBriefs, coverMeta.coverBrief],
        characters,
        photoBuffers,
      });
      const coverSelection = selections[beatBriefs.length] ?? {
        characterIndices: [],
        photoIndices: [],
      };

      // ── Phase 2: Generate image for each beat (stateless, bounded concurrency) ──
      const beats: StoryBeat[] = [...initialBeats];
      const bookLog = createPromptLog("book");
      const CONCURRENCY = 3;
      let nextBeat = 0;
      let dbWriteChain = Promise.resolve();

      async function processNextBeat() {
        while (nextBeat < beats.length) {
          const i = nextBeat++;
          const selection = selections[i] ?? {
            characterIndices: [],
            photoIndices: [],
          };

          const beatCharacters = selection.characterIndices.map(
            (c) => characters[c],
          );
          const beatPortraits = selection.characterIndices
            .map((c) => portraitByIndex.get(c))
            .filter((p): p is { name: string; buffer: Buffer } => Boolean(p));
          const beatPhotos = selection.photoIndices.map((p) => photoBuffers[p]);

          console.log(
            `[generate-storybook] Phase 2: generating image ${i + 1}/12 (${beatPortraits.length} portraits, ${beatPhotos.length} photos)...`,
          );

          const imageBuffer = await generateBeatImage({
            brief: beatBriefs[i],
            beatIndex: i,
            characters: beatCharacters,
            characterPortraits: beatPortraits,
            referenceBuffers: beatPhotos,
            log: bookLog,
          });

          if (imageBuffer) {
            const imagePath = `${projectId}/beat-${i}.jpg`;
            await supabase.storage
              .from("storybooks")
              .upload(imagePath, imageBuffer, {
                contentType: "image/jpeg",
                upsert: true,
              });

            beats[i] = { ...beats[i], image_path: imagePath };

            // Serialize DB updates so concurrent workers don't clobber each other's beat paths.
            dbWriteChain = dbWriteChain.then(async () => {
              await supabase
                .from("storybooks")
                .update({ beats: [...beats] })
                .eq("id", storybook.id);
            });
            await dbWriteChain;
          }
        }
      }

      // Generate front cover, spine color, and companion back cover in parallel with beats.
      let coverImagePath: string | null = null;
      let backCoverImagePath: string | null = null;
      let spineColor: string | null = null;

      async function generateCovers() {
        console.log(`[generate-storybook] Phase 2: generating front cover...`);
        const coverCharacters = coverSelection.characterIndices.map(
          (c) => characters[c],
        );
        const coverPortraits = coverSelection.characterIndices
          .map((c) => portraitByIndex.get(c))
          .filter((p): p is { name: string; buffer: Buffer } => Boolean(p));
        const coverPhotos = coverSelection.photoIndices.map(
          (p) => photoBuffers[p],
        );

        const frontBuffer = await generateCoverImage({
          brief: coverMeta.coverBrief,
          characters: coverCharacters,
          characterPortraits: coverPortraits,
          referenceBuffers: coverPhotos,
          log: bookLog,
        });

        if (frontBuffer) {
          coverImagePath = `${projectId}/cover.jpg`;
          await supabase.storage
            .from("storybooks")
            .upload(coverImagePath, frontBuffer, {
              contentType: "image/jpeg",
              upsert: true,
            });
          spineColor = await extractSpineColor(frontBuffer);
        }

        console.log(`[generate-storybook] Phase 2: generating back cover...`);
        const backBuffer = await generateBackCoverImage({
          brief: coverMeta.backCoverBrief,
          frontCoverBuffer: frontBuffer,
          log: bookLog,
        });

        if (backBuffer) {
          backCoverImagePath = `${projectId}/back-cover.jpg`;
          await supabase.storage
            .from("storybooks")
            .upload(backCoverImagePath, backBuffer, {
              contentType: "image/jpeg",
              upsert: true,
            });
        }
      }

      await Promise.all([
        ...Array.from({ length: Math.min(CONCURRENCY, beats.length) }, () =>
          processNextBeat(),
        ),
        generateCovers(),
      ]);

      // Mark storybook and project as ready
      await supabase
        .from("storybooks")
        .update({
          status: "ready",
          beats,
          cover_image_path: coverImagePath,
          back_cover_image_path: backCoverImagePath,
          spine_color: spineColor,
        })
        .eq("id", storybook.id);
      await supabase
        .from("projects")
        .update({ status: "ready" })
        .eq("id", projectId);

      fs.rmSync(tmpDir, { recursive: true });

      console.log(
        `[generate-storybook] Done. Storybook ${storybook.id} is ready.`,
      );
      return { storybookId: storybook.id };
    } catch (err) {
      console.error("[generate-storybook] Failed:", err);
      await supabase
        .from("projects")
        .update({ status: "failed" })
        .eq("id", projectId);
      throw err;
    }
  },
  { connection: redisConnection },
);

// ── Worker: Generate print-ready PDF ─────────────────────────────────────────
new Worker<GeneratePdfJob>(
  QUEUES.GENERATE_PDF,
  async (job: Job<GeneratePdfJob>) => {
    const { storybookId, projectId, orderId } = job.data;
    console.log(`[generate-pdf] Starting for storybook ${storybookId}`);

    const { data: storybook } = await supabase
      .from("storybooks")
      .select("*")
      .eq("id", storybookId)
      .single();

    const { data: project } = await supabase
      .from("projects")
      .select("title")
      .eq("id", projectId)
      .single();

    if (!storybook) throw new Error("Storybook not found");

    const beats: StoryBeat[] = storybook.beats ?? [];
    const title = project?.title ?? "My Storybook";
    const interiorPageCount = beats.length * 2; // text page + image page per beat

    async function getBeatImageBuffer(
      imagePath: string,
    ): Promise<Buffer | null> {
      const { data } = await supabase.storage
        .from("storybooks")
        .download(imagePath);
      if (!data) return null;
      return Buffer.from(await data.arrayBuffer());
    }

    // Generate interior and cover PDFs
    console.log(
      `[generate-pdf] Generating interior PDF (${interiorPageCount} pages)...`,
    );
    const interiorBuffer = await generateInteriorPdf(beats, getBeatImageBuffer);

    const [frontCoverBuffer, backCoverBuffer] = await Promise.all([
      storybook.cover_image_path
        ? getBeatImageBuffer(storybook.cover_image_path)
        : Promise.resolve(null),
      storybook.back_cover_image_path
        ? getBeatImageBuffer(storybook.back_cover_image_path)
        : Promise.resolve(null),
    ]);

    console.log(`[generate-pdf] Generating cover PDF...`);
    const coverBuffer = await generateCoverPdf(title, interiorPageCount, {
      frontCoverBuffer,
      backCoverBuffer,
      backBlurb: storybook.back_blurb,
      spineColor: storybook.spine_color,
    });

    const pdfPath = `${projectId}/${storybookId}.pdf`;
    const coverPdfPath = `${projectId}/${storybookId}-cover.pdf`;

    await Promise.all([
      supabase.storage.from("storybooks").upload(pdfPath, interiorBuffer, {
        contentType: "application/pdf",
        upsert: true,
      }),
      supabase.storage.from("storybooks").upload(coverPdfPath, coverBuffer, {
        contentType: "application/pdf",
        upsert: true,
      }),
    ]);

    await supabase
      .from("storybooks")
      .update({ pdf_path: pdfPath, cover_pdf_path: coverPdfPath })
      .eq("id", storybookId);
    console.log(
      `[generate-pdf] Interior saved to ${pdfPath}, cover saved to ${coverPdfPath}`,
    );

    // Chain to print order submission using the orderId passed directly from the webhook
    if (orderId) {
      console.log(
        `[generate-pdf] Enqueuing print order submission for order ${orderId}`,
      );
      await getSubmitPrintOrderQueue().add("submit-print-order", { orderId });
    } else {
      console.log(
        `[generate-pdf] No orderId provided, skipping print submission`,
      );
    }

    return { pdfPath };
  },
  { connection: redisConnection },
);

// ── Worker: Submit print order to Lulu ───────────────────────────────────────
new Worker<SubmitPrintOrderJob>(
  QUEUES.SUBMIT_PRINT_ORDER,
  async (job: Job<SubmitPrintOrderJob>) => {
    const { orderId } = job.data;
    console.log(`[submit-print-order] Submitting order ${orderId}`);

    const { data: order } = await supabase
      .from("orders")
      .select("*, storybooks(*), projects(title)")
      .eq("id", orderId)
      .single();

    if (!order) throw new Error("Order not found");

    const { pdf_path: interiorPath, cover_pdf_path: coverPath } =
      order.storybooks;
    if (!interiorPath) throw new Error("Interior PDF not found on storybook");
    if (!coverPath) throw new Error("Cover PDF not found on storybook");

    const SEVEN_DAYS = 60 * 60 * 24 * 7;

    // Lulu needs publicly accessible URLs — signed for 7 days
    const [{ data: interiorUrlData }, { data: coverUrlData }] =
      await Promise.all([
        supabase.storage
          .from("storybooks")
          .createSignedUrl(interiorPath, SEVEN_DAYS),
        supabase.storage
          .from("storybooks")
          .createSignedUrl(coverPath, SEVEN_DAYS),
      ]);

    if (!interiorUrlData?.signedUrl)
      throw new Error("Failed to generate signed URL for interior PDF");
    if (!coverUrlData?.signedUrl)
      throw new Error("Failed to generate signed URL for cover PDF");

    let luluOrder;
    try {
      luluOrder = await submitPrintOrder({
        orderId,
        title: order.projects?.title,
        interiorPdfUrl: interiorUrlData.signedUrl,
        coverPdfUrl: coverUrlData.signedUrl,
        shippingAddress: order.shipping_address,
        contactEmail: order.contact_email,
      });
    } catch (err) {
      console.error(
        `[submit-print-order] Lulu API call failed for order ${orderId}:`,
        err,
      );
      throw err;
    }

    await supabase
      .from("orders")
      .update({ lulu_order_id: luluOrder.id, status: "submitted_to_printer" })
      .eq("id", orderId);

    console.log(`[submit-print-order] Lulu order ${luluOrder.id} created`);
  },
  { connection: redisConnection },
);

console.log("Workers started");
