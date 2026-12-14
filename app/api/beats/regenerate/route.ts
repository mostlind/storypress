export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import { generateBeatImage, selectBeatReferences } from "@/lib/gemini";
import { loadCharacterReferences } from "@/lib/character-references";
import {
  consumeRegenerationQuota,
  refundRegenerationQuota,
} from "@/lib/quotas";
import type { StoryBeat } from "@/types";

export async function POST(req: NextRequest) {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { projectId, beatIndex, correction } = await req.json();
  if (!projectId || beatIndex == null) {
    return NextResponse.json(
      { error: "Missing projectId or beatIndex" },
      { status: 400 },
    );
  }

  const { data: project } = await supabase
    .from("projects")
    .select("id, ebook_unlocked, regeneration_count, regeneration_limit")
    .eq("id", projectId)
    .eq("user_id", user.id)
    .single();
  if (!project)
    return NextResponse.json({ error: "Not found" }, { status: 404 });

  if (!project.ebook_unlocked) {
    return NextResponse.json(
      { error: "Unlock your Digital Storybook to regenerate illustrations." },
      { status: 402 },
    );
  }

  const { data: storybook } = await supabase
    .from("storybooks")
    .select("id, beats")
    .eq("project_id", projectId)
    .single();
  if (!storybook)
    return NextResponse.json({ error: "Storybook not found" }, { status: 404 });

  const beats: StoryBeat[] = storybook.beats ?? [];
  const beat = beats[beatIndex];
  if (!beat)
    return NextResponse.json({ error: "Beat not found" }, { status: 404 });

  // Atomically reserve 1 regeneration before calling Gemini (refunded on failure)
  const quota = await consumeRegenerationQuota(projectId, 1);
  if (!quota.ok) {
    return NextResponse.json(
      {
        error: `You've used all ${quota.limit} illustration regenerations included with this book.`,
      },
      { status: 429 },
    );
  }

  let imageBuffer: Buffer | null = null;
  try {
    // Characters plus their likeness references (identity sheet or portrait,
    // and real photos).
    const { characters, references: characterReferences } =
      await loadCharacterReferences(supabase, projectId);

    // Download reference photos
    const { data: photos } = await supabase
      .from("photos")
      .select("storage_path")
      .eq("project_id", projectId)
      .order("order");

    const photoBuffers: Buffer[] = [];
    for (const photo of photos ?? []) {
      const { data } = await supabase.storage
        .from("photos")
        .download(photo.storage_path);
      if (data) photoBuffers.push(Buffer.from(await data.arrayBuffer()));
    }

    const brief = beat.illustration ?? beat.text;
    const [selection] = await selectBeatReferences({
      beats: [brief],
      characters,
      photoBuffers,
    });

    const beatCharacters = (selection?.characterIndices ?? []).map(
      (c) => characters[c],
    );
    const beatReferences = (selection?.characterIndices ?? []).map(
      (c) => characterReferences[c],
    );
    const beatPhotos = (selection?.photoIndices ?? []).map(
      (p) => photoBuffers[p],
    );

    imageBuffer = await generateBeatImage({
      brief,
      beatIndex,
      referenceBuffers: beatPhotos,
      characters: beatCharacters,
      characterReferences: beatReferences,
      correction,
    });
  } catch (err) {
    await refundRegenerationQuota(projectId, 1);
    console.error("[beats/regenerate] Failed:", err);
    return NextResponse.json(
      { error: "Image generation failed" },
      { status: 500 },
    );
  }

  if (!imageBuffer) {
    await refundRegenerationQuota(projectId, 1);
    return NextResponse.json(
      { error: "Image generation failed" },
      { status: 500 },
    );
  }

  const imagePath = `${projectId}/beat-${beatIndex}.jpg`;
  const { error: uploadError } = await supabase.storage
    .from("storybooks")
    .upload(imagePath, imageBuffer, {
      contentType: "image/jpeg",
      upsert: true,
    });

  if (uploadError) {
    await refundRegenerationQuota(projectId, 1);
    return NextResponse.json(
      { error: uploadError.message },
      { status: 500 },
    );
  }

  const updatedBeats = beats.map((b, i) =>
    i === beatIndex ? { ...b, image_path: imagePath } : b,
  );
  await supabase
    .from("storybooks")
    .update({ beats: updatedBeats })
    .eq("id", storybook.id);

  const { data: signedData } = await supabase.storage
    .from("storybooks")
    .createSignedUrl(imagePath, 3600);

  return NextResponse.json({
    signed_url: signedData?.signedUrl,
    regeneration_count: quota.count,
    regeneration_limit: quota.limit,
  });
}
