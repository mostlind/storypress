export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import { extractCharacters } from "@/lib/gemini";
import { checkRateLimit } from "@/lib/rate-limit";

export async function POST(req: NextRequest) {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const rl = checkRateLimit(`extract:${user.id}`, {
    limit: 10,
    windowMs: 10 * 60 * 1000,
  });
  if (!rl.ok) {
    return NextResponse.json(
      { error: "Too many requests. Please wait a moment and try again." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec) } },
    );
  }

  const { projectId } = await req.json();
  if (!projectId)
    return NextResponse.json({ error: "Missing projectId" }, { status: 400 });

  const { data: project } = await supabase
    .from("projects")
    .select("id, conversation")
    .eq("id", projectId)
    .eq("user_id", user.id)
    .single();

  if (!project)
    return NextResponse.json({ error: "Not found" }, { status: 404 });

  // Idempotent: if characters already exist, return them instead of duplicating.
  const { data: existing } = await supabase
    .from("characters")
    .select("*")
    .eq("project_id", projectId)
    .order("display_order");

  if (existing && existing.length > 0) {
    const withUrls = await Promise.all(
      existing.map(async (c) => {
        if (!c.portrait_path) return { ...c, portrait_url: null };
        const { data } = await supabase.storage
          .from("portraits")
          .createSignedUrl(c.portrait_path, 3600);
        return { ...c, portrait_url: data?.signedUrl ?? null };
      }),
    );
    return NextResponse.json({ characters: withUrls });
  }

  const conversation = project.conversation ?? [];
  if (conversation.length === 0) {
    return NextResponse.json({ characters: [] });
  }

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

  const extracted = await extractCharacters({ conversation, photoBuffers });
  if (extracted.length === 0) {
    return NextResponse.json({ characters: [] });
  }

  const rowsToInsert = extracted.map((c, idx) => ({
    project_id: projectId,
    name: c.name,
    description: c.description,
    display_order: idx,
  }));

  const { data: inserted, error } = await supabase
    .from("characters")
    .insert(rowsToInsert)
    .select();

  if (error)
    return NextResponse.json({ error: error.message }, { status: 500 });

  const sorted = (inserted ?? [])
    .sort((a, b) => (a.display_order ?? 0) - (b.display_order ?? 0))
    .map((c) => ({ ...c, portrait_url: null }));

  return NextResponse.json({ characters: sorted });
}
