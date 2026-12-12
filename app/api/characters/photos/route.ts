export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import sharp from "sharp";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import { ownsCharacterInProject } from "@/lib/ownership";

// Most photos one character can have selected (matches PATCH /api/characters).
const MAX_REFERENCE_PHOTOS = 8;

// Uploads extra likeness photos for one character. They are stored in the user's
// photos folder but NOT added to the project's photos table: they exist to show
// what this person looks like, not to inform the story or scene illustrations.
// Each upload is appended to the character's selected reference photos.
export async function POST(req: NextRequest) {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const formData = await req.formData();
  const projectId = formData.get("projectId") as string | null;
  const characterId = formData.get("characterId") as string | null;
  const files = formData.getAll("photos") as File[];

  if (!projectId || !characterId || files.length === 0) {
    return NextResponse.json(
      { error: "Missing projectId, characterId, or photos" },
      { status: 400 },
    );
  }

  if (
    !(await ownsCharacterInProject(supabase, characterId, projectId, user.id))
  ) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const { data: character } = await supabase
    .from("characters")
    .select("reference_photo_paths")
    .eq("id", characterId)
    .single();
  const existing: string[] = character?.reference_photo_paths ?? [];

  if (existing.length + files.length > MAX_REFERENCE_PHOTOS) {
    return NextResponse.json(
      {
        error: `Each person can have up to ${MAX_REFERENCE_PHOTOS} photos. Deselect some first.`,
      },
      { status: 400 },
    );
  }

  const added: string[] = [];
  for (let i = 0; i < files.length; i++) {
    let optimized: Buffer;
    try {
      // Same treatment as /api/upload: max 2000px, JPEG.
      optimized = await sharp(Buffer.from(await files[i].arrayBuffer()))
        .rotate()
        .resize(2000, 2000, { fit: "inside", withoutEnlargement: true })
        .jpeg({ quality: 85 })
        .toBuffer();
    } catch {
      continue; // not an image sharp can read
    }

    const path = `${user.id}/${projectId}/characters/${characterId}/${Date.now()}-${i}.jpg`;
    const { error } = await supabase.storage
      .from("photos")
      .upload(path, optimized, { contentType: "image/jpeg" });
    if (!error) added.push(path);
  }

  if (added.length === 0) {
    return NextResponse.json(
      { error: "None of those photos could be saved." },
      { status: 500 },
    );
  }

  const referencePhotoPaths = [...existing, ...added];
  const { error: updateError } = await supabase
    .from("characters")
    .update({ reference_photo_paths: referencePhotoPaths })
    .eq("id", characterId);
  if (updateError)
    return NextResponse.json({ error: updateError.message }, { status: 500 });

  const { data: signed } = await supabase.storage
    .from("photos")
    .createSignedUrls(added, 3600);
  const photoUrls: Record<string, string> = {};
  for (const s of signed ?? []) {
    if (s.path && s.signedUrl) photoUrls[s.path] = s.signedUrl;
  }

  return NextResponse.json({
    reference_photo_paths: referencePhotoPaths,
    photo_urls: photoUrls,
  });
}
