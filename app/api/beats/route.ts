export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import type { StoryBeat } from "@/types";

export async function PATCH(req: NextRequest) {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { projectId, beatIndex, text } = (await req.json()) as {
    projectId?: string;
    beatIndex?: number;
    text?: string;
  };

  if (
    !projectId ||
    typeof beatIndex !== "number" ||
    !Number.isInteger(beatIndex) ||
    beatIndex < 0 ||
    typeof text !== "string"
  ) {
    return NextResponse.json(
      { error: "Invalid projectId, beatIndex, or text" },
      { status: 400 },
    );
  }

  const trimmed = text.trim();
  if (!trimmed) {
    return NextResponse.json(
      { error: "Beat text cannot be empty" },
      { status: 400 },
    );
  }

  const { data: project } = await supabase
    .from("projects")
    .select("id")
    .eq("id", projectId)
    .eq("user_id", user.id)
    .single();
  if (!project)
    return NextResponse.json({ error: "Not found" }, { status: 404 });

  const { data: storybook } = await supabase
    .from("storybooks")
    .select("id, beats")
    .eq("project_id", projectId)
    .single();
  if (!storybook)
    return NextResponse.json({ error: "Storybook not found" }, { status: 404 });

  const beats: StoryBeat[] = storybook.beats ?? [];
  if (!beats[beatIndex]) {
    return NextResponse.json({ error: "Beat not found" }, { status: 404 });
  }

  const updatedBeats = beats.map((b, i) =>
    i === beatIndex ? { ...b, text: trimmed } : b,
  );

  const { error } = await supabase
    .from("storybooks")
    .update({ beats: updatedBeats })
    .eq("id", storybook.id);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ beat: updatedBeats[beatIndex] });
}
