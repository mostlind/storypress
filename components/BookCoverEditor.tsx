"use client";

import { useState } from "react";
import Image from "next/image";

const SPINE_SWATCHES = [
  { label: "Deep Ink", hex: "#26211d" },
  { label: "Midnight Navy", hex: "#1f2e40" },
  { label: "Forest Pine", hex: "#23382e" },
  { label: "Burgundy", hex: "#4a2029" },
  { label: "Warm Umber", hex: "#4a3423" },
];

interface BookCoverEditorProps {
  projectId: string;
  initialTitle: string;
  initialCoverUrl: string | null;
  initialBackCoverUrl: string | null;
  initialBackBlurb: string;
  initialSpineColor: string;
}

export default function BookCoverEditor({
  projectId,
  initialTitle,
  initialCoverUrl,
  initialBackCoverUrl,
  initialBackBlurb,
  initialSpineColor,
}: BookCoverEditorProps) {
  const [title, setTitle] = useState(initialTitle);
  const [savedTitle, setSavedTitle] = useState(initialTitle);
  const [titleSuggestions, setTitleSuggestions] = useState<string[]>([]);
  const [loadingSuggestions, setLoadingSuggestions] = useState(false);

  const [coverUrl, setCoverUrl] = useState<string | null>(initialCoverUrl);
  const [backCoverUrl, setBackCoverUrl] = useState<string | null>(
    initialBackCoverUrl,
  );
  const [backBlurb, setBackBlurb] = useState(initialBackBlurb);
  const [savedBlurb, setSavedBlurb] = useState(initialBackBlurb);
  const [spineColor, setSpineColor] = useState(
    initialSpineColor || SPINE_SWATCHES[0].hex,
  );

  const [generatingTarget, setGeneratingTarget] = useState<
    "front" | "back" | "both" | null
  >(null);
  const [fixingTarget, setFixingTarget] = useState<"front" | "back" | null>(
    null,
  );
  const [correction, setCorrection] = useState("");
  const [savingMeta, setSavingMeta] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function saveMeta(patch: {
    title?: string;
    spineColor?: string;
    backBlurb?: string;
  }) {
    setSavingMeta(true);
    setError(null);
    try {
      const res = await fetch(`/api/projects/${projectId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to save");
      if (patch.title !== undefined) setSavedTitle(patch.title);
      if (patch.backBlurb !== undefined) setSavedBlurb(patch.backBlurb);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSavingMeta(false);
    }
  }

  async function handleSuggestTitles() {
    setLoadingSuggestions(true);
    setError(null);
    try {
      const res = await fetch(`/api/projects/${projectId}/suggest-title`, {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to suggest titles");
      setTitleSuggestions(data.suggestions ?? []);
      if (!backBlurb && data.backBlurb) {
        setBackBlurb(data.backBlurb);
      }
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoadingSuggestions(false);
    }
  }

  async function handlePickSuggestion(suggestion: string) {
    setTitle(suggestion);
    await saveMeta({ title: suggestion });
  }

  async function handlePickSpineColor(hex: string) {
    setSpineColor(hex);
    await saveMeta({ spineColor: hex });
  }

  async function handleGenerateCover(
    target: "front" | "back" | "both",
    direction?: string,
  ) {
    setGeneratingTarget(target);
    setError(null);
    try {
      const res = await fetch("/api/cover/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId,
          target,
          correction: direction?.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Cover generation failed");
      if (data.cover_url) setCoverUrl(data.cover_url);
      if (data.back_cover_url) setBackCoverUrl(data.back_cover_url);
      if (data.spine_color) setSpineColor(data.spine_color);
      if (!backBlurb && data.back_blurb) {
        setBackBlurb(data.back_blurb);
        setSavedBlurb(data.back_blurb);
      }
      setFixingTarget(null);
      setCorrection("");
    } catch (err: any) {
      setError(err.message);
    } finally {
      setGeneratingTarget(null);
    }
  }

  const swatches = SPINE_SWATCHES.some(
    (s) => s.hex.toLowerCase() === spineColor.toLowerCase(),
  )
    ? SPINE_SWATCHES
    : [{ label: "Matched to cover", hex: spineColor }, ...SPINE_SWATCHES];

  const isBusy = generatingTarget !== null;
  const titleDirty =
    title.trim() !== savedTitle.trim() && title.trim().length > 0;
  const blurbDirty = backBlurb.trim() !== savedBlurb.trim();

  return (
    <section className="mb-10 rounded-2xl border border-gray-200 bg-white overflow-hidden">
      {/* Header & Title Editor */}
      <div className="p-6 border-b border-gray-100 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-medium uppercase tracking-widest text-brand-600">
              Hardcover wrap
            </p>
            <h2 className="text-lg font-semibold text-gray-900">
              Title, cover, back &amp; spine
            </h2>
          </div>

          {!coverUrl && !backCoverUrl ? (
            <button
              type="button"
              onClick={() => handleGenerateCover("both")}
              disabled={isBusy}
              className="bg-brand-600 text-white text-sm font-medium px-4 py-2 rounded-xl hover:bg-brand-700 disabled:opacity-50 transition-colors"
            >
              {generatingTarget === "both"
                ? "Painting cover & back..."
                : "Generate cover & back"}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => handleGenerateCover("both")}
              disabled={isBusy}
              className="text-xs text-gray-500 hover:text-gray-800 border border-gray-200 px-3 py-1.5 rounded-lg disabled:opacity-40"
            >
              {generatingTarget === "both"
                ? "Regenerating..."
                : "Regenerate both"}
            </button>
          )}
        </div>

        {/* Title input + AI suggestions */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label className="text-xs font-medium text-gray-500">
              Book title
            </label>
            <button
              type="button"
              onClick={handleSuggestTitles}
              disabled={loadingSuggestions}
              className="text-xs text-brand-600 hover:text-brand-700 font-medium disabled:opacity-40"
            >
              {loadingSuggestions ? "Thinking of titles..." : "Suggest titles"}
            </button>
          </div>

          <div className="flex gap-2">
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onBlur={() => {
                if (titleDirty) void saveMeta({ title: title.trim() });
              }}
              placeholder="Enter your book title..."
              className="flex-1 border border-gray-200 rounded-xl px-3.5 py-2 text-sm font-medium text-gray-900 focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
            {titleDirty && (
              <button
                type="button"
                onClick={() => saveMeta({ title: title.trim() })}
                disabled={savingMeta}
                className="bg-brand-600 text-white text-xs font-medium px-4 py-2 rounded-xl hover:bg-brand-700 disabled:opacity-50"
              >
                Save
              </button>
            )}
          </div>

          {titleSuggestions.length > 0 && (
            <div className="flex flex-wrap gap-2 pt-1">
              {titleSuggestions.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => handlePickSuggestion(s)}
                  className={`text-xs px-3 py-1.5 rounded-full border transition-colors ${
                    title.trim() === s
                      ? "border-brand-600 bg-brand-50 text-brand-700 font-medium"
                      : "border-gray-200 bg-gray-50 text-gray-700 hover:border-brand-300"
                  }`}
                >
                  {s}
                </button>
              ))}
            </div>
          )}
        </div>

        {error && <p className="text-sm text-red-600">{error}</p>}
      </div>

      {/* 3-Panel Case-Wrap Preview: Back | Spine | Front */}
      <div className="bg-[#f5f1ea] p-6">
        <div className="mx-auto max-w-3xl">
          <div className="grid grid-cols-[1fr_28px_1fr] sm:grid-cols-[1fr_36px_1fr] shadow-xl rounded-md overflow-hidden border border-stone-300">
            {/* Back Cover */}
            <div className="relative aspect-square bg-[#faf6ee] overflow-hidden">
              {generatingTarget === "back" || generatingTarget === "both" ? (
                <div className="absolute inset-0 flex flex-col items-center justify-center bg-stone-900/80 text-white gap-2">
                  <div className="w-7 h-7 border-2 border-stone-500 border-t-white rounded-full animate-spin" />
                  <span className="text-xs text-stone-300">
                    Painting back cover...
                  </span>
                </div>
              ) : backCoverUrl ? (
                <Image
                  src={backCoverUrl}
                  alt="Back cover"
                  fill
                  className="object-cover"
                  unoptimized
                />
              ) : (
                <div className="absolute inset-0 flex items-center justify-center text-xs text-stone-400">
                  No back cover yet
                </div>
              )}

              {/* Back blurb overlay */}
              {backBlurb.trim() && (
                <div className="absolute inset-0 flex items-center justify-center p-6 pointer-events-none">
                  <div className="bg-[#faf6ee]/90 px-4 py-3 rounded shadow-sm max-w-[82%] text-center">
                    <p className="font-serif text-[10px] sm:text-xs leading-relaxed text-stone-800">
                      {backBlurb}
                    </p>
                  </div>
                </div>
              )}

              <div className="absolute bottom-3 inset-x-0 flex justify-center pointer-events-none">
                <span className="bg-[#faf6ee]/85 px-2 py-0.5 text-[8px] tracking-[0.25em] text-stone-700 font-serif uppercase">
                  Fablebound
                </span>
              </div>

              {!isBusy && (
                <button
                  type="button"
                  onClick={() =>
                    setFixingTarget(fixingTarget === "back" ? null : "back")
                  }
                  className="absolute bottom-2 left-2 bg-black/60 hover:bg-black/80 text-white text-[11px] px-2.5 py-1 rounded-lg"
                >
                  {backCoverUrl ? "Fix back" : "Generate back"}
                </button>
              )}
            </div>

            {/* Spine */}
            <div
              className="relative flex items-center justify-center overflow-hidden select-none shadow-inner"
              style={{ backgroundColor: spineColor }}
            >
              <span
                className="font-serif italic text-[10px] sm:text-[11px] tracking-wide text-[#faf6ee] whitespace-nowrap"
                style={{
                  writingMode: "vertical-rl",
                  textOrientation: "mixed",
                }}
              >
                {title.trim() || "My Storybook"}
              </span>
            </div>

            {/* Front Cover */}
            <div className="relative aspect-square bg-[#faf6ee] overflow-hidden">
              {generatingTarget === "front" || generatingTarget === "both" ? (
                <div className="absolute inset-0 flex flex-col items-center justify-center bg-stone-900/80 text-white gap-2">
                  <div className="w-7 h-7 border-2 border-stone-500 border-t-white rounded-full animate-spin" />
                  <span className="text-xs text-stone-300">
                    Painting front cover...
                  </span>
                </div>
              ) : coverUrl ? (
                <Image
                  src={coverUrl}
                  alt="Front cover"
                  fill
                  className="object-cover"
                  unoptimized
                />
              ) : (
                <div className="absolute inset-0 flex items-center justify-center text-xs text-stone-400">
                  No front cover yet
                </div>
              )}

              {/* Title plaque overlay */}
              <div className="absolute top-5 inset-x-4 flex justify-center pointer-events-none">
                <div className="bg-[#faf6ee]/90 px-4 py-2.5 rounded shadow-sm text-center max-w-[90%]">
                  <p className="font-serif italic text-sm sm:text-lg leading-snug text-stone-900">
                    {title.trim() || "My Storybook"}
                  </p>
                </div>
              </div>

              {!isBusy && (
                <button
                  type="button"
                  onClick={() =>
                    setFixingTarget(fixingTarget === "front" ? null : "front")
                  }
                  className="absolute bottom-2 right-2 bg-black/60 hover:bg-black/80 text-white text-[11px] px-2.5 py-1 rounded-lg"
                >
                  {coverUrl ? "Fix front" : "Generate front"}
                </button>
              )}
            </div>
          </div>

          <div className="mt-2 grid grid-cols-[1fr_28px_1fr] sm:grid-cols-[1fr_36px_1fr] text-center text-[11px] text-stone-400">
            <span>Back cover</span>
            <span>Spine</span>
            <span>Front cover</span>
          </div>
        </div>
      </div>

      {/* Optional Fix Form for Front or Back */}
      {fixingTarget && !isBusy && (
        <div className="border-t border-gray-200 bg-gray-50 px-6 py-4 flex flex-col sm:flex-row gap-3 sm:items-end">
          <div className="flex-1">
            <label className="block text-xs text-gray-500 mb-1.5 font-medium">
              Direction for {fixingTarget} cover (optional)
            </label>
            <textarea
              value={correction}
              onChange={(e) => setCorrection(e.target.value)}
              placeholder={
                fixingTarget === "front"
                  ? "e.g. Show both of us walking along the harbor at sunset under the umbrella"
                  : "e.g. A quiet view of the Boston cobblestone street with warm streetlamps"
              }
              rows={2}
              className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>
          <div className="flex gap-2 pb-0.5">
            <button
              type="button"
              onClick={() => {
                setFixingTarget(null);
                setCorrection("");
              }}
              className="text-sm text-gray-400 hover:text-gray-600 px-3 py-2"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => handleGenerateCover(fixingTarget, correction)}
              className="bg-brand-600 text-white text-sm px-4 py-2 rounded-xl hover:bg-brand-700 transition-colors"
            >
              {fixingTarget === "front"
                ? coverUrl
                  ? "Regenerate front"
                  : "Generate front"
                : backCoverUrl
                  ? "Regenerate back"
                  : "Generate back"}
            </button>
          </div>
        </div>
      )}

      {/* Spine Color & Back Blurb Controls */}
      <div className="p-6 border-t border-gray-100 grid grid-cols-1 md:grid-cols-2 gap-6">
        <div>
          <label className="block text-xs font-medium text-gray-500 mb-2">
            Spine color
          </label>
          <div className="flex flex-wrap items-center gap-2">
            {swatches.map((swatch) => {
              const active =
                spineColor.toLowerCase() === swatch.hex.toLowerCase();
              return (
                <button
                  key={swatch.hex}
                  type="button"
                  title={swatch.label}
                  onClick={() => handlePickSpineColor(swatch.hex)}
                  className={`w-7 h-7 rounded-full border-2 transition-transform ${
                    active
                      ? "border-brand-600 scale-110"
                      : "border-white ring-1 ring-gray-300 hover:scale-105"
                  }`}
                  style={{ backgroundColor: swatch.hex }}
                />
              );
            })}
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label className="text-xs font-medium text-gray-500">
              Back cover blurb
            </label>
            {blurbDirty && (
              <button
                type="button"
                onClick={() => saveMeta({ backBlurb })}
                disabled={savingMeta}
                className="text-xs text-brand-600 hover:text-brand-700 font-medium"
              >
                Save blurb
              </button>
            )}
          </div>
          <textarea
            value={backBlurb}
            onChange={(e) => setBackBlurb(e.target.value)}
            onBlur={() => {
              if (blurbDirty) void saveMeta({ backBlurb });
            }}
            rows={2}
            placeholder="A short note or summary for the back cover (optional)..."
            className="w-full border border-gray-200 rounded-xl px-3 py-2 text-xs leading-relaxed resize-none focus:outline-none focus:ring-2 focus:ring-brand-500"
          />
        </div>
      </div>
    </section>
  );
}
