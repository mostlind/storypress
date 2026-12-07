"use client";

import { useState, useEffect, useRef } from "react";
import { useRouter, useParams } from "next/navigation";
import Image from "next/image";

interface Character {
  _key: string;
  id?: string;
  name: string;
  description: string;
  portrait_path?: string | null;
  portrait_url?: string | null;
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
  const [title, setTitle] = useState("");
  const [titleSuggestions, setTitleSuggestions] = useState<string[]>([]);
  const [loadingTitles, setLoadingTitles] = useState(false);
  const [loading, setLoading] = useState(true);
  const [extracting, setExtracting] = useState(false);
  const [generatingKeys, setGeneratingKeys] = useState<Set<string>>(new Set());
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const initializedRef = useRef(false);

  async function fetchTitleSuggestions(autoFillIfEmpty = false) {
    setLoadingTitles(true);
    try {
      const res = await fetch(`/api/projects/${projectId}/suggest-title`, {
        method: "POST",
      });
      if (!res.ok) return;
      const data = await res.json();
      setTitleSuggestions(data.suggestions ?? []);
      if (autoFillIfEmpty && data.title) {
        setTitle((prev) => prev || data.title);
      }
    } finally {
      setLoadingTitles(false);
    }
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
              }
            : c,
        ),
      );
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

    async function init() {
      try {
        const res = await fetch(`/api/characters?projectId=${projectId}`);
        const data = await res.json();
        let list: Character[] = (data.characters ?? []).map((c: any) => ({
          ...c,
          _key: makeKey(c.id),
        }));

        if (list.length === 0) {
          setLoading(false);
          setExtracting(true);
          const extractRes = await fetch("/api/characters/extract", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ projectId }),
          });
          if (extractRes.ok) {
            const extractData = await extractRes.json();
            list = (extractData.characters ?? []).map((c: any) => ({
              ...c,
              _key: makeKey(c.id),
            }));
          }
          setExtracting(false);
        }

        setCharacters(list);
        setLoading(false);

        // Proactively suggest a book title and paint portraits in parallel.
        void fetchTitleSuggestions(true);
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

  async function handleGenerate() {
    setGenerating(true);
    setError(null);
    try {
      if (title.trim()) {
        await fetch(`/api/projects/${projectId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title: title.trim() }),
        });
      }

      // Save any edits or newly added characters
      for (let i = 0; i < characters.length; i++) {
        if (characters[i].name.trim()) {
          await saveCharacter(characters[i], i);
        }
      }

      const res = await fetch("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to start generation");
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
        <h1 className="text-2xl font-bold text-gray-900 mb-2">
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

      {/* Book title */}
      <div className="mb-8 rounded-2xl border border-gray-200 p-4 space-y-2.5">
        <div className="flex items-center justify-between">
          <label className="text-xs font-medium uppercase tracking-wider text-gray-500">
            Book title
          </label>
          <button
            type="button"
            onClick={() => fetchTitleSuggestions(false)}
            disabled={loadingTitles}
            className="text-xs text-brand-600 hover:text-brand-700 font-medium disabled:opacity-40"
          >
            {loadingTitles ? "Thinking of titles..." : "More ideas"}
          </button>
        </div>
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={
            loadingTitles
              ? "Generating a title suggestion..."
              : "Enter a title for your storybook"
          }
          className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-brand-500"
        />
        {titleSuggestions.length > 0 && (
          <div className="flex flex-wrap gap-1.5 pt-0.5">
            {titleSuggestions.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setTitle(s)}
                className={`text-xs px-3 py-1 rounded-full border transition-colors ${
                  title.trim() === s
                    ? "border-brand-600 bg-brand-50 text-brand-700 font-medium"
                    : "border-gray-200 bg-gray-50 text-gray-600 hover:border-brand-300"
                }`}
              >
                {s}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={() => {
            fetch("/api/generate", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ projectId }),
            }).then(() => router.push(`/projects/${projectId}`));
          }}
          className="text-sm text-gray-400 hover:text-gray-600"
        >
          Skip character setup
        </button>

        <button
          type="button"
          onClick={handleGenerate}
          disabled={generating || anyPortraitGenerating}
          className="bg-brand-600 text-white px-6 py-2.5 rounded-xl text-sm font-medium hover:bg-brand-700 disabled:opacity-50 transition-colors"
        >
          {generating
            ? "Starting..."
            : anyPortraitGenerating
              ? "Painting portraits..."
              : "Generate my storybook →"}
        </button>
      </div>
    </main>
  );
}
