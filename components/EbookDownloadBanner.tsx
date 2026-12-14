"use client";

import { useCallback, useEffect, useRef, useState } from "react";

interface EbookDownloadBannerProps {
  projectId: string;
  projectTitle: string;
  autoDownload?: boolean;
}

type DownloadStatus = "idle" | "preparing" | "downloaded" | "error";

function fallbackFilename(title: string): string {
  const slug = title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return `${slug || "fablebound-storybook"}.pdf`;
}

function parseFilename(header: string | null, fallback: string): string {
  if (!header) return fallback;
  const match = header.match(/filename="?([^";]+)"?/i);
  return match?.[1] || fallback;
}

export default function EbookDownloadBanner({
  projectId,
  projectTitle,
  autoDownload = false,
}: EbookDownloadBannerProps) {
  const [status, setStatus] = useState<DownloadStatus>(
    autoDownload ? "preparing" : "idle",
  );
  const [error, setError] = useState<string | null>(null);
  const autoTriggeredRef = useRef(false);

  const triggerDownload = useCallback(async () => {
    setStatus("preparing");
    setError(null);

    try {
      const res = await fetch(`/api/projects/${projectId}/ebook-pdf`, {
        method: "GET",
        cache: "no-store",
      });

      if (!res.ok) {
        let message = "Could not generate your eBook PDF. Please try again.";
        try {
          const data = await res.json();
          if (typeof data?.error === "string") message = data.error;
        } catch {
          // Non-JSON error body
        }
        setError(message);
        setStatus("error");
        return;
      }

      const blob = await res.blob();
      const filename = parseFilename(
        res.headers.get("Content-Disposition"),
        fallbackFilename(projectTitle),
      );

      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);

      setStatus("downloaded");
    } catch {
      setError("Network error while downloading your PDF. Please try again.");
      setStatus("error");
    }
  }, [projectId, projectTitle]);

  useEffect(() => {
    if (!autoDownload || autoTriggeredRef.current) return;
    autoTriggeredRef.current = true;
    void triggerDownload();
  }, [autoDownload, triggerDownload]);

  if (status === "idle") {
    return (
      <div className="mb-8 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-stone-200 bg-paper px-5 py-4">
        <div>
          <p className="text-sm font-semibold text-ink">
            Want your digital copy too?
          </p>
          <p className="text-xs text-stone-500 mt-0.5">
            Download your side-by-side eBook PDF anytime — it&apos;s already
            included.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void triggerDownload()}
          className="inline-flex items-center gap-2 rounded-xl border border-stone-300 bg-paper px-4 py-2 text-sm font-medium text-ink hover:border-brand-400 hover:bg-brand-50 transition-colors"
        >
          <DownloadIcon />
          Download eBook PDF
        </button>
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className={`mb-8 flex flex-wrap items-center justify-between gap-4 rounded-2xl border px-5 py-4 ${
        status === "error"
          ? "border-red-200 bg-red-50/80"
          : "border-brand-200 bg-brand-50"
      }`}
    >
      <div className="flex items-center gap-3.5">
        {status === "preparing" && (
          <span
            aria-hidden="true"
            className="h-5 w-5 shrink-0 rounded-full border-2 border-brand-200 border-t-brand-600 animate-spin"
          />
        )}
        {status === "downloaded" && (
          <span
            aria-hidden="true"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-600 text-white"
          >
            <CheckIcon />
          </span>
        )}
        {status === "error" && (
          <span
            aria-hidden="true"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-red-600 text-white text-xs font-bold"
          >
            !
          </span>
        )}

        <div>
          {status === "preparing" && (
            <>
              <p className="text-sm font-semibold text-ink">
                Preparing your eBook PDF…
              </p>
              <p className="text-xs text-stone-600 mt-0.5">
                Bundling your cover and illustrated spreads into a side-by-side
                PDF. Your download will start in a moment.
              </p>
            </>
          )}
          {status === "downloaded" && (
            <>
              <p className="text-sm font-semibold text-ink">
                Your eBook PDF is downloading!
              </p>
              <p className="text-xs text-stone-600 mt-0.5">
                Check your downloads folder for your illustrated storybook.
              </p>
            </>
          )}
          {status === "error" && (
            <>
              <p className="text-sm font-semibold text-red-700">
                Download didn&apos;t complete
              </p>
              <p className="text-xs text-red-600 mt-0.5">{error}</p>
            </>
          )}
        </div>
      </div>

      {status !== "preparing" && (
        <button
          type="button"
          onClick={() => void triggerDownload()}
          className={`inline-flex items-center gap-2 rounded-xl border px-4 py-2 text-xs font-semibold transition-colors ${
            status === "error"
              ? "border-red-300 bg-paper text-red-700 hover:bg-red-50"
              : "border-brand-300 bg-paper text-brand-700 hover:bg-brand-100/60"
          }`}
        >
          <DownloadIcon />
          {status === "error" ? "Try again" : "Download again"}
        </button>
      )}
    </div>
  );
}

function DownloadIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      className="h-4 w-4 shrink-0"
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M10 3.5v9m0 0-3.25-3.25M10 12.5l3.25-3.25M4 15.5h12"
      />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 20 20"
      fill="currentColor"
      className="h-4 w-4 shrink-0"
    >
      <path
        fillRule="evenodd"
        d="M16.7 5.3a1 1 0 0 1 0 1.4l-7.5 7.5a1 1 0 0 1-1.4 0L3.3 9.7a1 1 0 1 1 1.4-1.4l3.8 3.79 6.8-6.8a1 1 0 0 1 1.4 0Z"
        clipRule="evenodd"
      />
    </svg>
  );
}
