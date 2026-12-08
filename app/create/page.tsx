"use client";

import { useState, useRef, useEffect, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { createSupabaseBrowserClient } from "@/lib/supabase";
import { resizeImageForUpload, batchFilesBySize } from "@/lib/image-resize";
import Image from "next/image";

interface Message {
  role: "user" | "assistant";
  text: string;
  photoUrls?: string[];
  readyPrompt?: boolean;
}

const GREETING =
  "Hey! Tell me about the trip or event you want to turn into a storybook. What happened, and what made it special?";
const RETURNING_GREETING =
  "Welcome back! What would you like to add or change about your story?";

export default function CreatePageWrapper() {
  return (
    <Suspense>
      <CreatePage />
    </Suspense>
  );
}

function CreatePage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const supabase = createSupabaseBrowserClient();

  const existingProjectId = searchParams.get("projectId");

  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [projectId, setProjectId] = useState<string | null>(existingProjectId);
  const [pendingPhotoIds, setPendingPhotoIds] = useState<string[]>([]);
  const [pendingPreviewUrls, setPendingPreviewUrls] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [thinking, setThinking] = useState(false);
  const [isReady, setIsReady] = useState(false);
  const [readyPromptDismissed, setReadyPromptDismissed] = useState(false);
  const [loading, setLoading] = useState(!!existingProjectId);
  const [error, setError] = useState<string | null>(null);

  const bottomRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Load existing conversation if projectId is provided
  useEffect(() => {
    if (!existingProjectId) {
      setMessages([{ role: "assistant", text: GREETING }]);
      return;
    }

    async function loadConversation() {
      const { data: project } = await supabase
        .from("projects")
        .select("conversation, title")
        .eq("id", existingProjectId)
        .single();

      if (project?.conversation?.length) {
        const loaded: Message[] = project.conversation.map(
          (m: { role: string; text: string }) => ({
            role: m.role as "user" | "assistant",
            text: m.text,
          }),
        );
        setMessages([
          ...loaded,
          { role: "assistant", text: RETURNING_GREETING },
        ]);
      } else {
        setMessages([{ role: "assistant", text: RETURNING_GREETING }]);
      }
      setLoading(false);
    }

    loadConversation();
  }, [existingProjectId]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, thinking]);

  async function handlePhotoSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (!files.length) return;

    let {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      const { data } = await supabase.auth.signInAnonymously();
      user = data.user;
    }
    if (!user) {
      setError("Failed to start session");
      return;
    }

    setUploading(true);
    setError(null);

    try {
      let pid = projectId;
      if (!pid) {
        const { data: project } = await supabase
          .from("projects")
          .insert({
            user_id: user.id,
            title: "My Storybook",
            description: "",
            status: "draft",
            conversation: [],
          })
          .select()
          .single();
        if (!project) {
          setError("Failed to start project");
          return;
        }
        pid = project.id;
        setProjectId(pid);
      }

      const resizedFiles = await Promise.all(
        files.map((f) => resizeImageForUpload(f)),
      );
      const batches = batchFilesBySize(resizedFiles);

      const uploadedIds: string[] = [];
      const previewUrls: string[] = [];

      for (const batch of batches) {
        const formData = new FormData();
        formData.append("projectId", pid!);
        batch.forEach((f) => formData.append("photos", f));

        const res = await fetch("/api/upload", {
          method: "POST",
          body: formData,
        });
        const text = await res.text();
        let data: { uploaded?: { id: string }[]; error?: string } = {};
        try {
          data = text ? JSON.parse(text) : {};
        } catch {
          // Non-JSON response (e.g. proxy 413/502)
        }

        if (!res.ok) {
          setError(data.error ?? `Upload failed (${res.status})`);
          return;
        }

        uploadedIds.push(...(data.uploaded ?? []).map((u) => u.id));
        previewUrls.push(...batch.map((f) => URL.createObjectURL(f)));
      }

      setPendingPhotoIds((prev) => [...prev, ...uploadedIds]);
      setPendingPreviewUrls((prev) => [...prev, ...previewUrls]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to upload photos");
    } finally {
      setUploading(false);
    }
  }

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    if (!input.trim() && !pendingPhotoIds.length) return;
    if (thinking) return;

    let {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      const { data } = await supabase.auth.signInAnonymously();
      user = data.user;
    }
    if (!user) {
      setError("Failed to start session");
      return;
    }

    setMessages((prev) => [
      ...prev,
      { role: "user", text: input, photoUrls: pendingPreviewUrls },
    ]);
    const photoIdsToSend = [...pendingPhotoIds];
    setInput("");
    setPendingPreviewUrls([]);
    setPendingPhotoIds([]);
    setThinking(true);
    setError(null);

    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        projectId,
        message: input,
        photoIds: photoIdsToSend,
      }),
    });

    const data = await res.json();
    setThinking(false);

    if (!res.ok) {
      setError(data.error ?? "Something went wrong");
      return;
    }
    if (!projectId) setProjectId(data.projectId);

    const becameReady = Boolean(data.isReady);
    if (becameReady) {
      setIsReady(true);
      setReadyPromptDismissed(false);
    }

    setMessages((prev) => [
      ...prev,
      { role: "assistant", text: data.reply, readyPrompt: becameReady },
    ]);
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend(e as any);
    }
  }

  async function handleRegenerate() {
    if (!projectId) return;
    await fetch("/api/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId }),
    });
    router.push(`/projects/${projectId}`);
  }

  if (loading) {
    return (
      <main className="flex flex-col h-screen max-w-2xl mx-auto items-center justify-center">
        <div className="w-8 h-8 border-4 border-brand-200 border-t-brand-600 rounded-full animate-spin" />
      </main>
    );
  }

  return (
    <main className="flex flex-col h-screen max-w-2xl mx-auto">
      {/* Header */}
      <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between gap-4">
        <div>
          <h1 className="font-semibold text-gray-900">
            {existingProjectId ? "Add more detail" : "Create a storybook"}
          </h1>
          <p className="text-xs text-gray-400 mt-0.5">
            Tell your story — we'll ask questions, then turn it into a printed
            book.
          </p>
        </div>
        {existingProjectId ? (
          <div className="flex gap-2">
            <button
              onClick={() => router.push(`/projects/${existingProjectId}`)}
              className="text-xs text-gray-500 hover:text-gray-700 px-3 py-1.5 rounded-lg border border-gray-200 hover:border-gray-300"
            >
              Back to book
            </button>
            <button
              onClick={handleRegenerate}
              className="text-xs bg-brand-600 text-white px-3 py-1.5 rounded-lg hover:bg-brand-700"
            >
              Regenerate
            </button>
          </div>
        ) : (
          isReady &&
          projectId && (
            <div className="relative inline-flex flex-shrink-0 group">
              <span
                aria-hidden="true"
                className="pointer-events-none absolute -inset-1 rounded-xl bg-gradient-to-r from-brand-500 via-fuchsia-500 to-brand-600 blur-md animate-glow-pulse group-hover:opacity-100 transition-opacity"
              />
              <button
                type="button"
                onClick={() => router.push(`/projects/${projectId}/characters`)}
                className="relative inline-flex items-center gap-1.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-medium px-3.5 py-2 shadow-sm transition-colors"
              >
                Generate storybook
                <svg
                  className="w-3.5 h-3.5"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M13 7l5 5m0 0l-5 5m5-5H6"
                  />
                </svg>
              </button>
            </div>
          )
        )}
      </div>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto px-6 py-6 space-y-4">
        {messages.map((msg, i) => (
          <div
            key={i}
            className={`flex ${msg.role === "user" ? "justify-end" : "justify-start"}`}
          >
            <div className="max-w-[80%] space-y-2">
              {msg.photoUrls?.length ? (
                <div className="grid grid-cols-3 gap-1.5">
                  {msg.photoUrls.map((url, j) => (
                    <div
                      key={j}
                      className="relative aspect-square rounded-lg overflow-hidden bg-gray-100"
                    >
                      <Image
                        src={url}
                        alt=""
                        fill
                        className="object-cover"
                        unoptimized
                      />
                    </div>
                  ))}
                </div>
              ) : null}
              {msg.text && (
                <div
                  className={`rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                    msg.role === "user"
                      ? "bg-brand-600 text-white rounded-tr-sm"
                      : "bg-gray-100 text-gray-800 rounded-tl-sm"
                  }`}
                >
                  {msg.text}
                </div>
              )}
              {msg.readyPrompt &&
                !readyPromptDismissed &&
                !existingProjectId &&
                projectId &&
                i === messages.length - 1 && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() =>
                        router.push(`/projects/${projectId}/characters`)
                      }
                      className="inline-flex items-center gap-1.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-medium px-3.5 py-2 transition-colors"
                    >
                      Yes, let&apos;s generate
                      <svg
                        className="w-3.5 h-3.5"
                        fill="none"
                        stroke="currentColor"
                        viewBox="0 0 24 24"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth={2}
                          d="M13 7l5 5m0 0l-5 5m5-5H6"
                        />
                      </svg>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setReadyPromptDismissed(true);
                        textareaRef.current?.focus();
                      }}
                      className="rounded-xl border border-gray-200 hover:border-gray-300 text-gray-600 hover:text-gray-800 text-xs font-medium px-3.5 py-2 transition-colors"
                    >
                      Add more detail
                    </button>
                  </div>
                )}
            </div>
          </div>
        ))}

        {thinking && (
          <div className="flex justify-start">
            <div className="bg-gray-100 rounded-2xl rounded-tl-sm px-4 py-3">
              <div className="flex gap-1 items-center h-4">
                <span className="w-1.5 h-1.5 bg-gray-400 rounded-full animate-bounce [animation-delay:0ms]" />
                <span className="w-1.5 h-1.5 bg-gray-400 rounded-full animate-bounce [animation-delay:150ms]" />
                <span className="w-1.5 h-1.5 bg-gray-400 rounded-full animate-bounce [animation-delay:300ms]" />
              </div>
            </div>
          </div>
        )}

        {error && <p className="text-center text-sm text-red-500">{error}</p>}
        <div ref={bottomRef} />
      </div>

      {/* Pending photo previews */}
      {pendingPreviewUrls.length > 0 && (
        <div className="px-6 flex gap-2 flex-wrap pb-2">
          {pendingPreviewUrls.map((url, i) => (
            <div
              key={i}
              className="relative w-14 h-14 rounded-lg overflow-hidden bg-gray-100"
            >
              <Image
                src={url}
                alt=""
                fill
                className="object-cover"
                unoptimized
              />
            </div>
          ))}
        </div>
      )}

      {/* Input */}
      <div className="px-6 py-4 border-t border-gray-100 space-y-2">
        <form onSubmit={handleSend} className="flex items-end gap-3">
          <textarea
            ref={textareaRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Tell your story..."
            rows={1}
            className="flex-1 resize-none border border-gray-200 rounded-2xl px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500 max-h-32 overflow-y-auto"
          />

          <button
            type="submit"
            disabled={
              thinking ||
              uploading ||
              (!input.trim() && !pendingPhotoIds.length)
            }
            className="flex-shrink-0 w-9 h-9 flex items-center justify-center rounded-full bg-brand-600 hover:bg-brand-700 text-white disabled:opacity-40 transition-colors"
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
                d="M5 12h14M12 5l7 7-7 7"
              />
            </svg>
          </button>
        </form>

        <input
          ref={fileInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          multiple
          className="hidden"
          onChange={handlePhotoSelect}
        />

        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={uploading}
          className="w-full flex items-center justify-center gap-2 py-2.5 rounded-2xl border border-gray-200 hover:border-gray-300 text-sm text-gray-500 hover:text-gray-700 font-medium disabled:opacity-40 transition-colors"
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
              d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z"
            />
          </svg>
          {uploading ? "Uploading..." : "Upload photos"}
        </button>
      </div>
    </main>
  );
}
