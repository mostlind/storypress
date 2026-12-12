export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import { ownsProject, ownsCharacter } from "@/lib/ownership";

// Most photos one character can have selected as likeness references.
const MAX_REFERENCE_PHOTOS = 8;

export async function GET(req: NextRequest) {
  const supabase = await createSupabaseServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const projectId = req.nextUrl.searchParams.get("projectId");
  if (!projectId) return NextResponse.json({ error: "Missing projectId" }, { status: 400 });

  if (!(await ownsProject(supabase, projectId, user.id))) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const { data: characters } = await supabase
    .from("characters")
    .select("*")
    .eq("project_id", projectId)
    .order("display_order");

  // Generate signed portrait URLs
  const withUrls = await Promise.all(
    (characters ?? []).map(async (c) => {
      if (!c.portrait_path) return { ...c, portrait_url: null };
      const { data } = await supabase.storage
        .from("portraits")
        .createSignedUrl(c.portrait_path, 3600);
      return { ...c, portrait_url: data?.signedUrl ?? null };
    })
  );

  // Photos each character can pick from: the project's own photos, plus any
  // uploaded just for one character. Viewing them needs signed URLs.
  const { data: photos } = await supabase
    .from("photos")
    .select("storage_path")
    .eq("project_id", projectId)
    .order("order");
  const projectPhotoPaths = (photos ?? []).map((p) => p.storage_path as string);
  const allPaths = Array.from(
    new Set([
      ...projectPhotoPaths,
      ...(characters ?? []).flatMap(
        (c) => (c.reference_photo_paths as string[] | null) ?? [],
      ),
    ]),
  );
  const photoUrls: Record<string, string> = {};
  if (allPaths.length > 0) {
    const { data: signed } = await supabase.storage
      .from("photos")
      .createSignedUrls(allPaths, 3600);
    for (const s of signed ?? []) {
      if (s.path && s.signedUrl) photoUrls[s.path] = s.signedUrl;
    }
  }

  return NextResponse.json({
    characters: withUrls,
    project_photo_paths: projectPhotoPaths,
    photo_urls: photoUrls,
  });
}

export async function POST(req: NextRequest) {
  const supabase = await createSupabaseServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { projectId, name, description, display_order } = await req.json();
  if (!projectId) return NextResponse.json({ error: "Missing projectId" }, { status: 400 });

  if (!(await ownsProject(supabase, projectId, user.id))) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const { data: character, error } = await supabase
    .from("characters")
    .insert({ project_id: projectId, name: name ?? "", description: description ?? "", display_order: display_order ?? 0 })
    .select()
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ character });
}

export async function PATCH(req: NextRequest) {
  const supabase = await createSupabaseServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id, name, description, reference_photo_paths } = await req.json();
  if (!id) return NextResponse.json({ error: "Missing id" }, { status: 400 });

  if (!(await ownsCharacter(supabase, id, user.id))) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const update: Record<string, unknown> = {};
  if (name !== undefined) update.name = name;
  if (description !== undefined) update.description = description;

  if (reference_photo_paths !== undefined) {
    // Only photos stored under this user's own folder for this project.
    const { data: owner } = await supabase
      .from("characters")
      .select("project_id")
      .eq("id", id)
      .single();
    const prefix = `${user.id}/${owner?.project_id}/`;
    const valid =
      Array.isArray(reference_photo_paths) &&
      reference_photo_paths.length <= MAX_REFERENCE_PHOTOS &&
      reference_photo_paths.every(
        (p: unknown) =>
          typeof p === "string" && p.startsWith(prefix) && !p.includes(".."),
      );
    if (!valid) {
      return NextResponse.json(
        { error: `Choose up to ${MAX_REFERENCE_PHOTOS} of this project's photos.` },
        { status: 400 },
      );
    }
    update.reference_photo_paths = Array.from(new Set(reference_photo_paths));
  }

  const { data: character, error } = await supabase
    .from("characters")
    .update(update)
    .eq("id", id)
    .select()
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ character });
}

export async function DELETE(req: NextRequest) {
  const supabase = await createSupabaseServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const id = req.nextUrl.searchParams.get("id");
  if (!id) return NextResponse.json({ error: "Missing id" }, { status: 400 });

  if (!(await ownsCharacter(supabase, id, user.id))) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  await supabase.from("characters").delete().eq("id", id);
  return NextResponse.json({ ok: true });
}
