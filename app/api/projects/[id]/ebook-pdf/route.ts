export const dynamic = "force-dynamic";
export const maxDuration = 60;

import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import { generateEbookPdf } from "@/lib/pdf";
import type { StoryBeat } from "@/types";

function makePdfFilename(title: string): string {
  const slug = title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return `${slug || "fablebound-storybook"}.pdf`;
}

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { data: project } = await supabase
    .from("projects")
    .select("id, title, status, ebook_unlocked")
    .eq("id", id)
    .eq("user_id", user.id)
    .single();

  if (!project) {
    return NextResponse.json({ error: "Project not found" }, { status: 404 });
  }

  if (!project.ebook_unlocked && project.status === "draft") {
    return NextResponse.json(
      { error: "Unlock your Digital Storybook before downloading the PDF." },
      { status: 403 },
    );
  }

  if (
    project.status === "generating" ||
    project.status === "generating_images"
  ) {
    return NextResponse.json(
      { error: "Your storybook is still generating." },
      { status: 409 },
    );
  }

  if (project.status === "failed") {
    return NextResponse.json(
      { error: "Storybook generation failed." },
      { status: 409 },
    );
  }

  const { data: storybook } = await supabase
    .from("storybooks")
    .select(
      "beats, cover_image_path, back_cover_image_path, back_blurb",
    )
    .eq("project_id", project.id)
    .single();

  const beats: StoryBeat[] = storybook?.beats ?? [];
  if (!storybook || beats.length === 0) {
    return NextResponse.json(
      { error: "Storybook has no pages to export yet." },
      { status: 404 },
    );
  }

  async function downloadImage(imagePath: string): Promise<Buffer | null> {
    const { data, error } = await supabase.storage
      .from("storybooks")
      .download(imagePath);
    if (error || !data) return null;
    return Buffer.from(await data.arrayBuffer());
  }

  const [frontCoverBuffer, backCoverBuffer] = await Promise.all([
    storybook.cover_image_path
      ? downloadImage(storybook.cover_image_path)
      : Promise.resolve(null),
    storybook.back_cover_image_path
      ? downloadImage(storybook.back_cover_image_path)
      : Promise.resolve(null),
  ]);

  const pdfBuffer = await generateEbookPdf({
    title: project.title,
    beats,
    getImageBuffer: downloadImage,
    frontCoverBuffer,
    backCoverBuffer,
    backBlurb: storybook.back_blurb,
  });

  const filename = makePdfFilename(project.title);

  return new NextResponse(new Uint8Array(pdfBuffer), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Content-Length": String(pdfBuffer.length),
      "Cache-Control": "private, no-store",
    },
  });
}
