export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import { suggestTitleAndCoverBriefs } from "@/lib/gemini";
import { checkRateLimit } from "@/lib/rate-limit";

export async function POST(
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

  const rl = checkRateLimit(`suggest-title:${user.id}`, {
    limit: 10,
    windowMs: 10 * 60 * 1000,
  });
  if (!rl.ok) {
    return NextResponse.json(
      { error: "Too many title requests. Please wait a moment." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } },
    );
  }

  const { data: project } = await supabase
    .from("projects")
    .select("id, title, conversation")
    .eq("id", id)
    .eq("user_id", user.id)
    .single();

  if (!project)
    return NextResponse.json({ error: "Not found" }, { status: 404 });

  const [{ data: storybook }, { data: characterRows }] = await Promise.all([
    supabase
      .from("storybooks")
      .select("id, beats")
      .eq("project_id", id)
      .maybeSingle(),
    supabase
      .from("characters")
      .select("name, description")
      .eq("project_id", id)
      .order("display_order"),
  ]);

  const result = await suggestTitleAndCoverBriefs({
    conversation: project.conversation ?? [],
    beats: storybook?.beats ?? [],
    characters: characterRows ?? [],
  });

  // Save the briefs/blurb on the storybook if it already exists and doesn't have them yet.
  if (storybook) {
    await supabase
      .from("storybooks")
      .update({
        cover_brief: result.coverBrief,
        back_cover_brief: result.backCoverBrief,
      })
      .eq("id", storybook.id);
  }

  return NextResponse.json({
    title: result.title,
    suggestions: result.suggestions,
    backBlurb: result.backBlurb,
  });
}
