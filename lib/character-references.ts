// Loads each character's likeness references for page and cover generation:
// the painted identity image (turnaround sheet, falling back to the portrait)
// plus the real photos chosen for them. Shared by the generation worker and the
// regenerate-page and cover routes so they all illustrate people the same way.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { CharacterReference } from "@/lib/gemini";

// Real photos sent per character on a page or cover. The portrait route sends
// up to three; pages carry several characters, so they get fewer each.
const PHOTOS_PER_CHARACTER = 2;

// Two characters often share a photo (a group shot), so downloads are cached
// per path for the duration of one load.
async function download(
  supabase: SupabaseClient,
  bucket: string,
  path: string,
  cache: Map<string, Promise<Buffer | null>>,
): Promise<Buffer | null> {
  const key = `${bucket}/${path}`;
  if (!cache.has(key)) {
    cache.set(
      key,
      (async () => {
        const { data } = await supabase.storage.from(bucket).download(path);
        return data ? Buffer.from(await data.arrayBuffer()) : null;
      })(),
    );
  }
  return cache.get(key)!;
}

export interface LoadedCast {
  // Character row ids, in display order.
  ids: string[];
  // Name and description of every character, in display order.
  characters: Array<{ name: string; description: string }>;
  // Same order as `characters`.
  references: CharacterReference[];
}

// Pass includeImages: false when only names and descriptions are needed; the
// references then carry no identity image or photos.
export async function loadCharacterReferences(
  supabase: SupabaseClient,
  projectId: string,
  { includeImages = true }: { includeImages?: boolean } = {},
): Promise<LoadedCast> {
  const { data: rows } = await supabase
    .from("characters")
    .select(
      "id, name, description, portrait_path, turnaround_path, reference_photo_paths",
    )
    .eq("project_id", projectId)
    .order("display_order");

  const records = rows ?? [];
  const cache = new Map<string, Promise<Buffer | null>>();

  const references = await Promise.all(
    records.map(async (c): Promise<CharacterReference> => {
      if (!includeImages) return { name: c.name, identity: null, photos: [] };
      // The sheet already includes the front view, so the portrait is only
      // needed when there is no sheet (or it failed to download).
      const loadIdentity = async () => {
        const turnaround = c.turnaround_path
          ? await download(supabase, "portraits", c.turnaround_path, cache)
          : null;
        const portrait =
          !turnaround && c.portrait_path
            ? await download(supabase, "portraits", c.portrait_path, cache)
            : null;
        return { turnaround, portrait };
      };
      const [{ turnaround, portrait }, photos] = await Promise.all([
        loadIdentity(),
        Promise.all(
          ((c.reference_photo_paths as string[] | null) ?? [])
            .slice(0, PHOTOS_PER_CHARACTER)
            .map((p) => download(supabase, "photos", p, cache)),
        ),
      ]);

      return {
        name: c.name,
        identity: turnaround
          ? { kind: "turnaround", buffer: turnaround }
          : portrait
            ? { kind: "portrait", buffer: portrait }
            : null,
        photos: photos.filter((b): b is Buffer => Boolean(b)),
      };
    }),
  );

  return {
    ids: records.map((c) => c.id),
    characters: records.map(({ name, description }) => ({
      name,
      description,
    })),
    references,
  };
}
