export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import {
  generateBackCoverImage,
  generateCoverImage,
  selectBeatReferences,
  suggestTitleAndCoverBriefs,
} from "@/lib/gemini";
import { extractSpineColor } from "@/lib/pdf";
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

  const {
    projectId,
    target = "both",
    correction,
  } = (await req.json()) as {
    projectId?: string;
    target?: "front" | "back" | "both";
    correction?: string;
  };

  if (!projectId) {
    return NextResponse.json({ error: "Missing projectId" }, { status: 400 });
  }

  const { data: project } = await supabase
    .from("projects")
    .select(
      "id, title, conversation, ebook_unlocked, regeneration_count, regeneration_limit",
    )
    .eq("id", projectId)
    .eq("user_id", user.id)
    .single();

  if (!project)
    return NextResponse.json({ error: "Not found" }, { status: 404 });

  if (!project.ebook_unlocked) {
    return NextResponse.json(
      { error: "Unlock your Digital Storybook to generate cover art." },
      { status: 402 },
    );
  }

  const { data: storybook } = await supabase
    .from("storybooks")
    .select("*")
    .eq("project_id", projectId)
    .single();

  if (!storybook)
    return NextResponse.json({ error: "Storybook not found" }, { status: 404 });

  const cost = target === "both" ? 2 : 1;
  const quota = await consumeRegenerationQuota(projectId, cost);
  if (!quota.ok) {
    return NextResponse.json(
      {
        error: `You've used all ${quota.limit} illustration regenerations included with this book.`,
      },
      { status: 429 },
    );
  }

  const beats: StoryBeat[] = storybook.beats ?? [];
  let frontCoverPath: string | null = storybook.cover_image_path ?? null;
  let backCoverPath: string | null = storybook.back_cover_image_path ?? null;
  let spineColor: string | null = storybook.spine_color ?? null;
  let coverBrief: string = storybook.cover_brief ?? "";
  let backCoverBrief: string = storybook.back_cover_brief ?? "";
  let backBlurb: string = storybook.back_blurb ?? "";

  try {
    // Characters plus their likeness references (identity sheet or portrait,
    // and real photos). The back cover has no faces, so a back-only request
    // loads just the names and descriptions the briefs need.
    const { characters, references: characterReferences } =
      await loadCharacterReferences(supabase, projectId, {
        includeImages: target !== "back",
      });

    if (!coverBrief || !backCoverBrief || !backBlurb) {
      const suggested = await suggestTitleAndCoverBriefs({
        conversation: project.conversation ?? [],
        beats,
        characters,
      });
      coverBrief = coverBrief || suggested.coverBrief;
      backCoverBrief = backCoverBrief || suggested.backCoverBrief;
      backBlurb = backBlurb || suggested.backBlurb;
    }

    let frontBuffer: Buffer | null = null;

    if (target === "front" || target === "both") {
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

      const [selection] = await selectBeatReferences({
        beats: [coverBrief],
        characters,
        photoBuffers,
      });

      const coverCharacters = (selection?.characterIndices ?? []).map(
        (c) => characters[c],
      );
      const coverReferences = (selection?.characterIndices ?? []).map(
        (c) => characterReferences[c],
      );
      const coverPhotos = (selection?.photoIndices ?? []).map(
        (p) => photoBuffers[p],
      );

      frontBuffer = await generateCoverImage({
        brief: coverBrief,
        characters: coverCharacters,
        characterReferences: coverReferences,
        referenceBuffers: coverPhotos,
        correction:
          target === "front" || target === "both" ? correction : undefined,
      });

      if (!frontBuffer) {
        await refundRegenerationQuota(projectId, cost);
        return NextResponse.json(
          { error: "Front cover generation failed" },
          { status: 500 },
        );
      }

      frontCoverPath = `${projectId}/cover.jpg`;
      await supabase.storage
        .from("storybooks")
        .upload(frontCoverPath, frontBuffer, {
          contentType: "image/jpeg",
          upsert: true,
        });

      if (!spineColor || target === "both") {
        spineColor = await extractSpineColor(frontBuffer);
      }
    } else if (frontCoverPath) {
      // Load existing front cover so back cover matches its palette and mood.
      const { data } = await supabase.storage
        .from("storybooks")
        .download(frontCoverPath);
      if (data) frontBuffer = Buffer.from(await data.arrayBuffer());
    }

    if (target === "back" || target === "both") {
      const backBuffer = await generateBackCoverImage({
        brief: backCoverBrief,
        frontCoverBuffer: frontBuffer,
        correction: target === "back" ? correction : undefined,
      });

      if (!backBuffer) {
        await refundRegenerationQuota(projectId, cost);
        return NextResponse.json(
          { error: "Back cover generation failed" },
          { status: 500 },
        );
      }

      backCoverPath = `${projectId}/back-cover.jpg`;
      await supabase.storage
        .from("storybooks")
        .upload(backCoverPath, backBuffer, {
          contentType: "image/jpeg",
          upsert: true,
        });
    }

    await supabase
      .from("storybooks")
      .update({
        cover_image_path: frontCoverPath,
        back_cover_image_path: backCoverPath,
        cover_brief: coverBrief,
        back_cover_brief: backCoverBrief,
        back_blurb: backBlurb,
        spine_color: spineColor,
      })
      .eq("id", storybook.id);
  } catch (err) {
    await refundRegenerationQuota(projectId, cost);
    console.error("[cover/generate] Failed:", err);
    return NextResponse.json(
      { error: "Cover generation failed" },
      { status: 500 },
    );
  }

  const [frontSigned, backSigned] = await Promise.all([
    frontCoverPath
      ? supabase.storage
          .from("storybooks")
          .createSignedUrl(frontCoverPath, 3600)
      : Promise.resolve({ data: null }),
    backCoverPath
      ? supabase.storage.from("storybooks").createSignedUrl(backCoverPath, 3600)
      : Promise.resolve({ data: null }),
  ]);

  return NextResponse.json({
    cover_url: frontSigned.data?.signedUrl ?? null,
    back_cover_url: backSigned.data?.signedUrl ?? null,
    spine_color: spineColor,
    back_blurb: backBlurb,
    regeneration_count: quota.count,
    regeneration_limit: quota.limit,
  });
}
