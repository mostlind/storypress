export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import {
  generateCharacterPortrait,
  generateCharacterTurnaround,
  selectCharacterPhotos,
  stripFacialDetails,
} from "@/lib/gemini";
import { ownsCharacterInProject } from "@/lib/ownership";
import { checkRateLimit } from "@/lib/rate-limit";
import { consumePortraitQuota } from "@/lib/quotas";

// Real photos sent with the portrait (and turnaround) request.
const MAX_PORTRAIT_PHOTOS = 3;

export async function POST(req: NextRequest) {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { characterId, projectId, name, description } = await req.json();
  if (!characterId || !projectId) {
    return NextResponse.json(
      { error: "Missing characterId or projectId" },
      { status: 400 },
    );
  }

  // Verify the character exists, sits in this project, and the project is the caller's
  if (
    !(await ownsCharacterInProject(supabase, characterId, projectId, user.id))
  ) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const rl = checkRateLimit(`portrait:${user.id}`, {
    limit: 15,
    windowMs: 10 * 60 * 1000,
  });
  if (!rl.ok) {
    return NextResponse.json(
      { error: "Too many portrait requests. Please wait a moment and try again." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } },
    );
  }

  const { data: projectRow } = await supabase
    .from("projects")
    .select("ebook_unlocked")
    .eq("id", projectId)
    .eq("user_id", user.id)
    .single();

  const portraitQuota = await consumePortraitQuota(
    projectId,
    Boolean(projectRow?.ebook_unlocked),
  );
  if (!portraitQuota.ok) {
    return NextResponse.json(
      {
        error: `You've reached the limit of ${portraitQuota.limit} portrait generations for this project.`,
      },
      { status: 429 },
    );
  }

  const resolvedName = name ?? "Character";
  const resolvedDesc = description ?? "";

  const { data: character } = await supabase
    .from("characters")
    .select("reference_photo_paths")
    .eq("id", characterId)
    .single();

  async function download(path: string): Promise<Buffer | null> {
    const { data } = await supabase.storage.from("photos").download(path);
    return data ? Buffer.from(await data.arrayBuffer()) : null;
  }

  // null = nobody has chosen photos for this character yet, so pick them from
  // the project's photos and save the pick. The user can then see and change it
  // on the characters page; an explicit choice (even "none") is never overridden.
  let referencePaths: string[] | null = character?.reference_photo_paths ?? null;
  let referencePhotos: Buffer[] = [];

  if (referencePaths === null) {
    const { data: photos } = await supabase
      .from("photos")
      .select("storage_path")
      .eq("project_id", projectId)
      .order("order");

    const candidates: Array<{ path: string; buffer: Buffer }> = [];
    for (const photo of photos ?? []) {
      const buffer = await download(photo.storage_path);
      if (buffer) candidates.push({ path: photo.storage_path, buffer });
    }

    const selected = await selectCharacterPhotos({
      name: resolvedName,
      description: resolvedDesc,
      photoBuffers: candidates.map((c) => c.buffer),
    });
    if (selected) {
      referencePaths = selected.map((i) => candidates[i].path);
      referencePhotos = selected.map((i) => candidates[i].buffer);
      await supabase
        .from("characters")
        .update({ reference_photo_paths: referencePaths })
        .eq("id", characterId);
    }
    // On failure the choice stays unset, so the next portrait tries again.
  } else {
    const buffers = await Promise.all(
      referencePaths.slice(0, MAX_PORTRAIT_PHOTOS).map(download),
    );
    referencePhotos = buffers.filter((b): b is Buffer => Boolean(b));
  }
  referencePhotos = referencePhotos.slice(0, MAX_PORTRAIT_PHOTOS);

  // With real photos, they are the only source of facial truth: drop any
  // guessed glasses, beard, hair colour, etc. from the text the painter sees.
  const paintingDesc =
    referencePhotos.length > 0
      ? await stripFacialDetails(resolvedName, resolvedDesc)
      : resolvedDesc;

  const imageBuffer = await generateCharacterPortrait(
    resolvedName,
    paintingDesc,
    referencePhotos,
  );
  if (!imageBuffer) {
    return NextResponse.json(
      { error: "Portrait generation failed" },
      { status: 500 },
    );
  }

  const portraitPath = `${projectId}/${characterId}.jpg`;
  const { error: uploadError } = await supabase.storage
    .from("portraits")
    .upload(portraitPath, imageBuffer, {
      contentType: "image/jpeg",
      upsert: true,
    });

  if (uploadError) {
    return NextResponse.json({ error: uploadError.message }, { status: 500 });
  }

  // Paint the three-view identity sheet from the new portrait. If it fails, the
  // old sheet no longer matches this portrait, so it is cleared; pages then fall
  // back to the portrait, and the storybook worker retries the sheet.
  const turnaround = await generateCharacterTurnaround({
    name: resolvedName,
    description: paintingDesc,
    portrait: imageBuffer,
    referencePhotos,
  });
  let turnaroundPath: string | null = null;
  if (turnaround) {
    const path = `${projectId}/${characterId}-turnaround.jpg`;
    const { error } = await supabase.storage
      .from("portraits")
      .upload(path, turnaround, { contentType: "image/jpeg", upsert: true });
    if (!error) turnaroundPath = path;
  }

  await supabase
    .from("characters")
    .update({ portrait_path: portraitPath, turnaround_path: turnaroundPath })
    .eq("id", characterId);

  const { data: signedData } = await supabase.storage
    .from("portraits")
    .createSignedUrl(portraitPath, 3600);

  return NextResponse.json({
    portrait_path: portraitPath,
    portrait_url: signedData?.signedUrl,
    reference_photo_paths: referencePaths,
  });
}
