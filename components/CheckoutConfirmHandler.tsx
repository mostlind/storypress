"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

export default function CheckoutConfirmHandler({
  projectId,
  paymentIntentId,
}: {
  projectId: string;
  paymentIntentId: string;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function confirm() {
      try {
        const res = await fetch("/api/ebook/confirm", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ projectId, paymentIntentId }),
        });
        const data = await res.json();
        if (!res.ok) {
          if (!cancelled) {
            setError(data.error ?? "Could not confirm payment.");
          }
          return;
        }
        if (!cancelled) {
          router.replace(`/projects/${projectId}`);
          router.refresh();
        }
      } catch {
        if (!cancelled) {
          setError("Could not confirm payment. Please refresh the page.");
        }
      }
    }

    void confirm();
    return () => {
      cancelled = true;
    };
  }, [projectId, paymentIntentId, router]);

  return (
    <main className="flex flex-col h-screen items-center justify-center gap-4 px-6 text-center">
      {error ? (
        <>
          <p className="text-red-600 text-sm font-medium">{error}</p>
          <button
            type="button"
            onClick={() => router.replace(`/projects/${projectId}`)}
            className="text-sm text-brand-600 hover:underline"
          >
            Continue to project
          </button>
        </>
      ) : (
        <>
          <div className="w-8 h-8 border-4 border-brand-200 border-t-brand-600 rounded-full animate-spin" />
          <p className="text-sm text-gray-600 font-medium">
            Payment received — starting your storybook...
          </p>
        </>
      )}
    </main>
  );
}
