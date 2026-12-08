export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase-server";

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { data: project } = await supabase
    .from("projects")
    .select(
      "id, title, status, ebook_unlocked, ebook_paid_cents, regeneration_count, regeneration_limit",
    )
    .eq("id", id)
    .eq("user_id", user.id)
    .single();

  if (!project)
    return NextResponse.json({ error: "Not found" }, { status: 404 });

  return NextResponse.json({ project });
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { data: project } = await supabase
    .from("projects")
    .select("id")
    .eq("id", id)
    .eq("user_id", user.id)
    .single();

  if (!project)
    return NextResponse.json({ error: "Not found" }, { status: 404 });

  const body = await req.json();
  const { title, spineColor, backBlurb } = body as {
    title?: string;
    spineColor?: string;
    backBlurb?: string;
  };

  if (typeof title === "string") {
    const trimmed = title.trim();
    if (!trimmed) {
      return NextResponse.json(
        { error: "Title cannot be empty" },
        { status: 400 },
      );
    }
    const { error } = await supabase
      .from("projects")
      .update({ title: trimmed })
      .eq("id", id);
    if (error)
      return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const storybookUpdates: Record<string, unknown> = {};
  if (typeof spineColor === "string") {
    if (!/^#[0-9a-fA-F]{6}$/.test(spineColor.trim())) {
      return NextResponse.json(
        { error: "Invalid spine color" },
        { status: 400 },
      );
    }
    storybookUpdates.spine_color = spineColor.trim();
  }
  if (typeof backBlurb === "string") {
    storybookUpdates.back_blurb = backBlurb.trim();
  }

  if (Object.keys(storybookUpdates).length > 0) {
    const { error } = await supabase
      .from("storybooks")
      .update(storybookUpdates)
      .eq("project_id", id);
    if (error)
      return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
