"use client";

import { useState, useEffect, useRef } from "react";
import { useRouter, useParams } from "next/navigation";
import Image from "next/image";
import { resizeImageForUpload } from "@/lib/image-resize";

interface Character {
  _key: string;
  id?: string;
  name: string;
  description: string;
  portrait_path?: string | null;
  portrait_url?: string | null;
  // null = not chosen yet (picked automatically when the portrait is painted).
  reference_photo_paths?: string[] | null;
}

function makeKey(id?: string) {
  return id ?? `tmp-${Math.random().toString(36).slice(2, 10)}`;
}

function PersonIcon() {
  return (
    <svg
      className="w-10 h-10 text-gray-300"
      fill="none"
      stroke="currentColor"
      viewBox="0 0 24 24"
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={1.5}
        d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z"
      />
    </svg>
  );
}

export default function CharactersPage() {
  const router = useRouter();
  const params = useParams();
  const projectId = params.id as string;

  const [characters, setCharacters] = useState<Character[]>([]);
  const [loading, setLoading] = useState(true);
  const [extracting, setExtracting] = useState(false);
  const [generatingKeys, setGeneratingKeys] = useState<Set<string>>(new Set());
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Photos anyone in the story could be picked from, and viewable URLs for
  // those plus each character's own uploads.
  const [projectPhotoPaths, setProjectPhotoPaths] = useState<string[]>([]);
  const [photoUrls, setPhotoUrls] = useState<Record<string, string>>({});
  const [uploadingKeys, setUploadingKeys] = useState<Set<string>>(new Set());
  // Characters whose photo choice changed after their portrait was painted.
  const [photosChangedKeys, setPhotosChangedKeys] = useState<Set<string>>(
    new Set(),
  );
  const initializedRef = useRef(false);

  function withKey(set: Set<string>, key: string, on: boolean) {
    const next = new Set(set);
    if (on) next.add(key);
    else next.delete(key);
    return next;
  }

  async function requestPortraitFor(char: Character) {
    if (!char.id || !char.name.trim()) return;
    const key = char._key;
    setGeneratingKeys((prev) => new Set(prev).add(key));
    try {
      const res = await fetch("/api/characters/portrait", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          characterId: char.id,
          projectId,
          name: char.name,
          description: char.description,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Portrait generation failed");
      setCharacters((prev) =>
        prev.map((c) =>
          c._key === key
            ? {
                ...c,
                portrait_path: data.portrait_path,
                portrait_url: data.portrait_url,
                // The route saves the photos it picked when none were chosen.
                reference_photo_paths:
                  data.reference_photo_paths ?? c.reference_photo_paths,
              }
            : c,
        ),
      );
      setPhotosChangedKeys((prev) => withKey(prev, key, false));
    } catch (err: any) {
      setError(err.message ?? "Portrait generation failed");
    } finally {
      setGeneratingKeys((prev) => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    }
  }

  async function generateMissingPortraits(list: Character[]) {
    const missing = list.filter(
      (c) => c.id && c.name.trim() && !c.portrait_url,
    );
    if (missing.length === 0) return;

    const CONCURRENCY = 3;
    let cursor = 0;
    async function worker() {
      while (cursor < missing.length) {
        const target = missing[cursor++];
        await requestPortraitFor(target);
      }
    }
    await Promise.all(
      Array.from({ length: Math.min(CONCURRENCY, missing.length) }, () =>
        worker(),
      ),
    );
  }

  useEffect(() => {
    if (initializedRef.current) return;
    initializedRef.current = true;

    async function fetchCast() {
      const res = await fetch(`/api/characters?projectId=${projectId}`);
      const data = await res.json();
      setProjectPhotoPaths(data.project_photo_paths ?? []);
      setPhotoUrls(data.photo_urls ?? {});
      return (data.characters ?? []).map((c: any) => ({
        ...c,
        _key: makeKey(c.id),
      })) as Character[];
    }

    async function init() {
      try {
        let list = await fetchCast();

        if (list.length === 0) {
          setLoading(false);
          setExtracting(true);
          const extractRes = await fetch("/api/characters/extract", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ projectId }),
          });
          // Re-read through GET so the photo options come back too.
          if (extractRes.ok) list = await fetchCast();
          setExtracting(false);
        }

        setCharacters(list);
        setLoading(false);

        // Proactively paint portraits in the background.
        void generateMissingPortraits(list);
      } catch {
        setLoading(false);
        setExtracting(false);
      }
    }

    void init();
  }, [projectId]);

  function addCharacter() {
    setCharacters((prev) => [
      ...prev,
      { _key: makeKey(), name: "", description: "", portrait_url: null },
    ]);
  }

  function updateCharacter(
    key: string,
    field: "name" | "description",
    value: string,
  ) {
    setCharacters((prev) =>
      prev.map((c) => (c._key === key ? { ...c, [field]: value } : c)),
    );
  }

  async function removeCharacter(key: string) {
    const char = characters.find((c) => c._key === key);
    if (char?.id) {
      await fetch(`/api/characters?id=${char.id}`, { method: "DELETE" });
    }
    setCharacters((prev) => prev.filter((c) => c._key !== key));
  }

  async function saveCharacter(
    char: Character,
    order: number,
  ): Promise<Character | null> {
    if (char.id) {
      await fetch("/api/characters", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: char.id,
          name: char.name,
          description: char.description,
        }),
      });
      return char;
    }

    const res = await fetch("/api/characters", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        projectId,
        name: char.name,
        description: char.description,
        display_order: order,
      }),
    });
    const data = await res.json();
    if (!data.character?.id) return null;

    const saved: Character = { ...char, id: data.character.id };
    setCharacters((prev) =>
      prev.map((c) => (c._key === char._key ? saved : c)),
    );
    return saved;
  }

  async function handleGeneratePortrait(key: string) {
    const idx = characters.findIndex((c) => c._key === key);
    if (idx === -1) return;
    setError(null);
    const saved = await saveCharacter(characters[idx], idx);
    if (!saved) {
      setError("Failed to save character");
      return;
    }
    await requestPortraitFor(saved);
  }

  // Unsaved characters need an id before photos can be attached to them.
  async function ensureSaved(key: string): Promise<Character | null> {
    const idx = characters.findIndex((c) => c._key === key);
    if (idx === -1) return null;
    const char = characters[idx];
    if (char.id) return char;
    const saved = await saveCharacter(char, idx);
    if (!saved) setError("Failed to save character");
    return saved;
  }

  async function togglePhoto(key: string, path: string) {
    setError(null);
    const char = await ensureSaved(key);
    if (!char?.id) return;

    const before = char.reference_photo_paths ?? [];
    const after = before.includes(path)
      ? before.filter((p) => p !== path)
      : [...before, path];

    const setPaths = (paths: string[] | null) =>
      setCharacters((prev) =>
        prev.map((c) =>
          c._key === key ? { ...c, reference_photo_paths: paths } : c,
        ),
      );
    setPaths(after);

    const res = await fetch("/api/characters", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: char.id, reference_photo_paths: after }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error ?? "Couldn't update photos");
      setPaths(char.reference_photo_paths ?? null);
      return;
    }
    if (char.portrait_url) {
      setPhotosChangedKeys((prev) => withKey(prev, key, true));
    }
  }

  async function uploadPhotos(key: string, files: File[]) {
    if (files.length === 0) return;
    setError(null);
    const char = await ensureSaved(key);
    if (!char?.id) return;

    setUploadingKeys((prev) => withKey(prev, key, true));
    try {
      const resized = await Promise.all(
        files.map((f) => resizeImageForUpload(f)),
      );
      const formData = new FormData();
      formData.append("projectId", projectId);
      formData.append("characterId", char.id);
      resized.forEach((f) => formData.append("photos", f));

      const res = await fetch("/api/characters/photos", {
        method: "POST",
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Upload failed");

      setPhotoUrls((prev) => ({ ...prev, ...data.photo_urls }));
      setCharacters((prev) =>
        prev.map((c) =>
          c._key === key
            ? { ...c, reference_photo_paths: data.reference_photo_paths }
            : c,
        ),
      );
      if (char.portrait_url) {
        setPhotosChangedKeys((prev) => withKey(prev, key, true));
      }
    } catch (err: any) {
      setError(err.message ?? "Upload failed");
    } finally {
      setUploadingKeys((prev) => withKey(prev, key, false));
    }
  }

  async function handleContinue() {
    setGenerating(true);
    setError(null);
    try {
      // Save any edits or newly added characters
      for (let i = 0; i < characters.length; i++) {
        if (characters[i].name.trim()) {
          await saveCharacter(characters[i], i);
        }
      }

      // Check if the eBook is already unlocked; if so, start generation right away.
      // Otherwise go to /projects/[id] where the locked preview + $7.99 unlock modal appear.
      const projRes = await fetch(`/api/projects/${projectId}`);
      const projData = projRes.ok ? await projRes.json() : null;

      if (projData?.project?.ebook_unlocked) {
        const res = await fetch("/api/generate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ projectId }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error ?? "Failed to start generation");
        }
      }

      router.push(`/projects/${projectId}`);
    } catch (err: any) {
      setError(err.message);
      setGenerating(false);
    }
  }

  if (loading || extracting) {
    return (
      <main className="flex flex-col h-screen items-center justify-center gap-4 px-6 text-center">
        <div className="w-8 h-8 border-4 border-brand-200 border-t-brand-600 rounded-full animate-spin" />
        {extracting && (
          <p className="text-sm text-gray-500">
            Finding the people in your story...
          </p>
        )}
      </main>
    );
  }

  const anyPortraitGenerating = generatingKeys.size > 0;

  return (
    <main className="max-w-2xl mx-auto px-6 py-12">
      <div className="mb-8">
        <h1 className="text-2xl font-bold text-ink mb-2">
          Who's in your story?
        </h1>
        <p className="text-gray-500 text-sm leading-relaxed">
          We pulled the cast from your story and started painting their
          portraits. Review or tweak any details, regenerate a portrait if
          needed, or add anyone we missed.
        </p>
      </div>

      {error && <p className="text-red-600 text-sm mb-4">{error}</p>}

      <div className="space-y-4 mb-6">
        {characters.map((char) => {
          const isPainting = generatingKeys.has(char._key);
          return (
            <div
              key={char._key}
              className="border border-gray-200 rounded-2xl p-4 flex gap-4"
            >
              {/* Portrait */}
              <div className="flex-shrink-0 flex flex-col items-center gap-2">
                <div className="w-24 h-24 rounded-xl overflow-hidden border border-gray-200 bg-gray-50 flex items-center justify-center">
                  {isPainting ? (
                    <div className="w-6 h-6 border-2 border-brand-300 border-t-brand-600 rounded-full animate-spin" />
                  ) : char.portrait_url ? (
                    <Image
                      src={char.portrait_url}
                      alt={char.name}
                      width={96}
                      height={96}
                      className="object-cover w-full h-full"
                      unoptimized
                    />
                  ) : (
                    <PersonIcon />
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => handleGeneratePortrait(char._key)}
                  disabled={isPainting || !char.name.trim()}
                  className="text-xs text-brand-600 hover:text-brand-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                >
                  {isPainting
                    ? "Painting..."
                    : char.portrait_url
                      ? "Regenerate"
                      : "Generate portrait"}
                </button>
              </div>

              {/* Fields */}
              <div className="flex-1 space-y-2">
                <input
                  value={char.name}
                  onChange={(e) =>
                    updateCharacter(char._key, "name", e.target.value)
                  }
                  placeholder="Name"
                  className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
                />
                <textarea
                  value={char.description}
                  onChange={(e) =>
                    updateCharacter(char._key, "description", e.target.value)
                  }
                  placeholder={`Describe this person — appearance, personality, and relationship to others.\ne.g. "Mom — warm, curly red hair, always laughing. Married to Tom (stepdad)."`}
                  rows={3}
                  className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-brand-500"
                />
                <ReferencePhotoPicker
                  name={char.name}
                  projectPhotoPaths={projectPhotoPaths}
                  selected={char.reference_photo_paths ?? null}
                  photoUrls={photoUrls}
                  disabled={isPainting || !char.name.trim()}
                  autoPicking={isPainting && char.reference_photo_paths == null}
                  uploading={uploadingKeys.has(char._key)}
                  changedSincePortrait={photosChangedKeys.has(char._key)}
                  onToggle={(path) => togglePhoto(char._key, path)}
                  onUpload={(files) => uploadPhotos(char._key, files)}
                />
              </div>

              {/* Remove */}
              <button
                type="button"
                onClick={() => removeCharacter(char._key)}
                className="flex-shrink-0 text-gray-300 hover:text-gray-500 transition-colors self-start mt-1"
              >
                <svg
                  className="w-4 h-4"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M6 18L18 6M6 6l12 12"
                  />
                </svg>
              </button>
            </div>
          );
        })}
      </div>

      <button
        type="button"
        onClick={addCharacter}
        className="w-full border-2 border-dashed border-gray-200 hover:border-brand-300 text-gray-400 hover:text-brand-600 rounded-2xl py-3 text-sm font-medium transition-colors mb-8"
      >
        + Add person
      </button>

      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={() => router.push(`/projects/${projectId}`)}
          className="text-sm text-gray-400 hover:text-gray-600"
        >
          Skip character setup
        </button>

        <button
          type="button"
          onClick={handleContinue}
          disabled={generating || anyPortraitGenerating}
          className="bg-cta text-white px-6 py-2.5 rounded-xl text-sm font-medium hover:bg-cta-hover disabled:opacity-50 transition-colors"
        >
          {generating
            ? "Continuing..."
            : anyPortraitGenerating
              ? "Painting portraits..."
              : "Continue to your storybook →"}
        </button>
      </div>
    </main>
  );
}

// Real photos of one person, used to keep their face accurate in the portrait
// and on every page. Options are the story's photos plus any uploaded just for
// this person; selected ones are ringed.
function ReferencePhotoPicker({
  name,
  projectPhotoPaths,
  selected,
  photoUrls,
  disabled,
  autoPicking,
  uploading,
  changedSincePortrait,
  onToggle,
  onUpload,
}: {
  name: string;
  projectPhotoPaths: string[];
  selected: string[] | null;
  photoUrls: Record<string, string>;
  disabled: boolean;
  autoPicking: boolean;
  uploading: boolean;
  changedSincePortrait: boolean;
  onToggle: (path: string) => void;
  onUpload: (files: File[]) => void;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const chosen = selected ?? [];
  // Own uploads are only reachable through this character's selection.
  const ownUploads = chosen.filter((p) => !projectPhotoPaths.includes(p));
  const options = [...projectPhotoPaths, ...ownUploads].filter(
    (p) => photoUrls[p],
  );
  const who = name.trim() || "this person";

  return (
    <div className="pt-1">
      <p className="text-xs text-gray-500 mb-2">
        {autoPicking
          ? `Finding the best photos of ${who}...`
          : `Photos of ${who}: pick 2–3 where their face is clear (no sunglasses). These keep them looking like themselves on every page.`}
      </p>
      <div className="flex flex-wrap gap-2">
        {options.map((path) => {
          const isOn = chosen.includes(path);
          return (
            <button
              key={path}
              type="button"
              onClick={() => onToggle(path)}
              disabled={disabled}
              aria-pressed={isOn}
              aria-label={isOn ? "Deselect photo" : "Select photo"}
              className={`relative w-14 h-14 rounded-lg overflow-hidden border-2 transition disabled:cursor-not-allowed ${
                isOn
                  ? "border-brand-600"
                  : "border-transparent opacity-50 hover:opacity-100"
              }`}
            >
              <img
                src={photoUrls[path]}
                alt=""
                className="w-full h-full object-cover"
              />
              {isOn && (
                <span className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-brand-600 text-white flex items-center justify-center">
                  <svg viewBox="0 0 20 20" className="w-3 h-3" fill="currentColor">
                    <path
                      fillRule="evenodd"
                      d="M16.7 5.3a1 1 0 0 1 0 1.4l-7.5 7.5a1 1 0 0 1-1.4 0L3.3 9.7a1 1 0 1 1 1.4-1.4l3.8 3.79 6.8-6.8a1 1 0 0 1 1.4 0Z"
                      clipRule="evenodd"
                    />
                  </svg>
                </span>
              )}
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={disabled || uploading}
          className="w-14 h-14 rounded-lg border-2 border-dashed border-gray-200 hover:border-brand-300 text-gray-400 hover:text-brand-600 text-xs flex items-center justify-center disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
        >
          {uploading ? (
            <span className="w-4 h-4 border-2 border-brand-300 border-t-brand-600 rounded-full animate-spin" />
          ) : (
            "+ Add"
          )}
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = "";
            onUpload(files);
          }}
        />
      </div>
      {changedSincePortrait && (
        <p className="text-xs text-amber-700 mt-2">
          Photos changed. Regenerate the portrait so it matches them.
        </p>
      )}
    </div>
  );
}
