"use client";

import { useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { loadStripe } from "@stripe/stripe-js";
import {
  Elements,
  PaymentElement,
  useStripe,
  useElements,
} from "@stripe/react-stripe-js";
import { createSupabaseBrowserClient } from "@/lib/supabase";

const stripePromise = loadStripe(
  process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY!,
);

interface CharacterPreview {
  name: string;
  portraitUrl: string | null;
}

interface LockedStorybookPreviewProps {
  projectId: string;
  projectTitle: string;
  initialEmail?: string;
  characters: CharacterPreview[];
  checkoutCancelled?: boolean;
}

const PLACEHOLDER_SPREADS = [
  {
    page: 1,
    gradient: "from-amber-200 via-rose-200 to-indigo-300",
    lines: [
      "The morning sun spilled across the cobblestones as everyone gathered by the gate.",
      "Laughter echoed down the quiet street while the first warm breeze rolled in.",
      "Nobody knew yet that this afternoon would become the favorite story of the trip.",
    ],
  },
  {
    page: 2,
    gradient: "from-sky-200 via-emerald-200 to-amber-200",
    lines: [
      "Around the corner the whole valley opened up in soft layers of green and gold.",
      "We stopped on the wooden bridge to catch our breath and take it all in together.",
      "Even the clouds seemed to slow down for a moment over the water below.",
    ],
  },
  {
    page: 3,
    gradient: "from-purple-200 via-pink-200 to-orange-200",
    lines: [
      "By late afternoon the lantern lights flickered on one by one along the narrow lane.",
      "Warm bowls of soup steamed between us as we traded stories from earlier in the day.",
      "Outside, a gentle rain started tapping against the awning while we stayed cozy inside.",
    ],
  },
];

export default function LockedStorybookPreview({
  projectId,
  projectTitle,
  initialEmail = "",
  characters,
  checkoutCancelled = false,
}: LockedStorybookPreviewProps) {
  const router = useRouter();
  const supabase = createSupabaseBrowserClient();
  const [email, setEmail] = useState(initialEmail);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [clientSecret, setClientSecret] = useState<string | null>(null);
  const [paymentIntentId, setPaymentIntentId] = useState<string | null>(null);

  async function handleContinueToPayment(e: React.FormEvent) {
    e.preventDefault();
    const trimmedEmail = email.trim();
    if (!trimmedEmail) return;

    setLoading(true);
    setError(null);

    try {
      // Best-effort: attach email to anonymous Supabase account so they can return later
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (user && !user.email) {
        await supabase.auth.updateUser({ email: trimmedEmail }).catch(() => {});
      }

      const res = await fetch("/api/ebook/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId, email: trimmedEmail }),
      });
      const data = await res.json();

      if (!res.ok) {
        setError(data.error ?? "Could not start checkout. Please try again.");
        setLoading(false);
        return;
      }

      if (data.alreadyUnlocked) {
        router.refresh();
        return;
      }

      if (data.clientSecret && data.paymentIntentId) {
        setClientSecret(data.clientSecret);
        setPaymentIntentId(data.paymentIntentId);
        setLoading(false);
        return;
      }

      setError("Could not initialize payment. Please try again.");
      setLoading(false);
    } catch {
      setError("Something went wrong starting checkout. Please try again.");
      setLoading(false);
    }
  }

  return (
    <div className="relative min-h-screen">
      {/* Background: Blurred version of /projects/[id] */}
      <main
        aria-hidden="true"
        className="max-w-4xl mx-auto px-6 py-12 select-none pointer-events-none"
      >
        <div className="mb-8 flex items-start justify-between">
          <div>
            <h1 className="text-3xl font-bold text-ink mb-1 blur-[3px]">
              {projectTitle || "Your Storybook"}
            </h1>
            <p className="text-gray-500">
              12 illustrated pages + hardcover wrap
            </p>
          </div>
        </div>

        {/* Real character portraits if available */}
        {characters.length > 0 && (
          <div className="mb-8 flex items-center gap-3 overflow-hidden opacity-75">
            {characters.slice(0, 5).map((c, idx) => (
              <div
                key={idx}
                className="flex items-center gap-2 rounded-full border border-gray-200 bg-paper pr-3 p-1 shadow-sm"
              >
                <div className="relative w-8 h-8 rounded-full overflow-hidden bg-gray-100">
                  {c.portraitUrl ? (
                    <Image
                      src={c.portraitUrl}
                      alt={c.name}
                      fill
                      className="object-cover"
                      unoptimized
                    />
                  ) : (
                    <div className="w-full h-full bg-brand-100" />
                  )}
                </div>
                <span className="text-xs font-medium text-gray-700">
                  {c.name}
                </span>
              </div>
            ))}
          </div>
        )}

        {/* Heavily blurred storybook spreads */}
        <div className="space-y-6">
          {PLACEHOLDER_SPREADS.map((spread) => (
            <div
              key={spread.page}
              className="rounded-xl overflow-hidden border border-gray-200 bg-paper"
            >
              <div className="grid grid-cols-2 aspect-[2/1]">
                {/* Left: blurred text page */}
                <div className="bg-[#faf8f5] flex flex-col justify-center px-8 py-8 border-r border-gray-200">
                  <p className="text-xs text-gray-400 mb-4 font-mono">
                    {spread.page}
                  </p>
                  <div className="space-y-2.5 blur-[6px] opacity-70">
                    {spread.lines.map((line, idx) => (
                      <p
                        key={idx}
                        className="text-gray-800 leading-relaxed text-sm"
                      >
                        {line}
                      </p>
                    ))}
                  </div>
                </div>
                {/* Right: heavily blurred painterly illustration placeholder */}
                <div className="relative overflow-hidden bg-stone-100">
                  <div
                    className={`absolute -inset-6 bg-gradient-to-br ${spread.gradient} blur-2xl opacity-90`}
                  />
                  <div className="absolute inset-8 rounded-full bg-paper/30 blur-3xl" />
                  <div className="absolute bottom-6 left-8 right-8 h-16 rounded-full bg-stone-900/15 blur-2xl" />
                </div>
              </div>
            </div>
          ))}
        </div>
      </main>

      {/* Frosted Unlock Modal */}
      <div className="fixed inset-0 z-40 flex items-center justify-center p-4 bg-paper/55 backdrop-blur-[4px] overflow-y-auto">
        <div className="w-full max-w-md rounded-3xl border border-stone-200 bg-paper shadow-2xl shadow-stone-900/15 overflow-hidden my-auto">
          {/* Top accent bar */}
          <div className="bg-brand-600 px-6 py-4 text-white flex items-center justify-between">
            <div>
              <p className="text-[11px] font-medium uppercase tracking-[0.2em] text-brand-100">
                Digital Storybook
              </p>
              <h2 className="text-lg font-semibold leading-snug">
                Unlock &amp; illustrate your book
              </h2>
            </div>
            <div className="text-right">
              <p className="text-2xl font-bold leading-none">$7.99</p>
              <p className="text-[11px] text-brand-100 mt-0.5">one-time</p>
            </div>
          </div>

          <div className="p-6 space-y-5">
            {checkoutCancelled && !clientSecret && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800">
                Checkout was canceled — you haven&apos;t been charged.
              </div>
            )}

            {clientSecret && paymentIntentId ? (
              <div className="space-y-4">
                <div className="flex items-center justify-between rounded-xl bg-[#faf8f5] border border-stone-200/80 px-3.5 py-2.5 text-xs">
                  <span className="text-stone-600 truncate">
                    Receipt to{" "}
                    <strong className="font-medium text-ink">
                      {email}
                    </strong>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setClientSecret(null);
                      setPaymentIntentId(null);
                      setError(null);
                    }}
                    className="ml-3 shrink-0 font-medium text-brand-600 hover:text-brand-700"
                  >
                    Change
                  </button>
                </div>

                <Elements
                  stripe={stripePromise}
                  options={{
                    clientSecret,
                    appearance: {
                      theme: "stripe",
                      variables: { colorPrimary: "#40653a" },
                    },
                  }}
                >
                  <EmbeddedUnlockPaymentForm
                    projectId={projectId}
                    paymentIntentId={paymentIntentId}
                  />
                </Elements>
              </div>
            ) : (
              <>
                {/* Cast portraits row inside modal */}
                {characters.some((c) => c.portraitUrl) && (
                  <div className="flex items-center gap-3 rounded-2xl bg-[#faf8f5] border border-stone-200/80 p-3">
                    <div className="flex -space-x-2 overflow-hidden">
                      {characters
                        .filter((c) => c.portraitUrl)
                        .slice(0, 4)
                        .map((c, idx) => (
                          <div
                            key={idx}
                            className="relative w-10 h-10 rounded-full overflow-hidden ring-2 ring-white bg-stone-100"
                          >
                            <Image
                              src={c.portraitUrl!}
                              alt={c.name}
                              fill
                              className="object-cover"
                              unoptimized
                            />
                          </div>
                        ))}
                    </div>
                    <p className="text-xs text-stone-600 leading-relaxed">
                      Your cast is ready! Unlock to write and illustrate all 12
                      pages &amp; cover art.
                    </p>
                  </div>
                )}

                <ul className="space-y-2.5 text-sm text-stone-700">
                  <li className="flex items-start gap-2.5">
                    <CheckIcon />
                    <span>
                      12 original full-bleed illustrations + custom story
                    </span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <CheckIcon />
                    <span>
                      Custom front, back &amp; spine hardcover wrap art
                    </span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <CheckIcon />
                    <span>
                      Edit any text + up to 15 illustration regenerations
                      included
                    </span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <CheckIcon />
                    <span>
                      <strong className="font-semibold text-ink">
                        $7.99 credited toward your first hardcover
                      </strong>{" "}
                      ($52.00 + shipping instead of $59.99 — or free shipping on
                      2+ copies)
                    </span>
                  </li>
                </ul>

                <form
                  onSubmit={handleContinueToPayment}
                  className="space-y-3 pt-1"
                >
                  <div>
                    <label className="block text-xs font-medium text-stone-600 mb-1.5">
                      Email — for your receipt &amp; saved storybook link
                    </label>
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@example.com"
                      className="w-full rounded-xl border border-stone-300 px-3.5 py-2.5 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-brand-500"
                    />
                  </div>

                  {error && <p className="text-xs text-red-600">{error}</p>}

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full rounded-xl bg-cta hover:bg-cta-hover text-white py-3 text-sm font-semibold shadow-md shadow-cta/30 disabled:opacity-50 transition-colors"
                  >
                    {loading
                      ? "Loading payment..."
                      : "Continue to payment — $7.99"}
                  </button>
                </form>
              </>
            )}

            <div className="flex items-center justify-between pt-1 text-xs text-stone-400">
              <Link
                href={`/projects/${projectId}/characters`}
                className="hover:text-stone-700 transition-colors"
              >
                ← Back to cast &amp; portraits
              </Link>
              <span>Secured by Stripe</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function EmbeddedUnlockPaymentForm({
  projectId,
  paymentIntentId,
}: {
  projectId: string;
  paymentIntentId: string;
}) {
  const stripe = useStripe();
  const elements = useElements();
  const router = useRouter();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!stripe || !elements) return;

    setSubmitting(true);
    setError(null);

    const { error: stripeError, paymentIntent } = await stripe.confirmPayment({
      elements,
      confirmParams: {
        return_url: `${window.location.origin}/projects/${projectId}?checkout=success`,
      },
      redirect: "if_required",
    });

    if (stripeError) {
      setError(stripeError.message ?? "Payment failed. Please try again.");
      setSubmitting(false);
      return;
    }

    const confirmedId = paymentIntent?.id ?? paymentIntentId;
    const confirmRes = await fetch("/api/ebook/confirm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId, paymentIntentId: confirmedId }),
    });

    if (!confirmRes.ok) {
      const data = await confirmRes.json().catch(() => ({}));
      setError(
        data.error ??
          "Payment succeeded, but starting generation failed. Please refresh.",
      );
      setSubmitting(false);
      return;
    }

    router.refresh();
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {error && <p className="text-xs text-red-600">{error}</p>}

      <PaymentElement />

      <button
        type="submit"
        disabled={submitting || !stripe}
        className="w-full rounded-xl bg-cta hover:bg-cta-hover text-white py-3 text-sm font-semibold shadow-md shadow-cta/30 disabled:opacity-50 transition-colors"
      >
        {submitting ? "Unlocking your storybook..." : "Pay $7.99 & generate"}
      </button>
    </form>
  );
}

function CheckIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 20 20"
      className="mt-0.5 h-4 w-4 shrink-0 text-brand-600"
      fill="currentColor"
    >
      <path
        fillRule="evenodd"
        d="M16.7 5.3a1 1 0 0 1 0 1.4l-7.5 7.5a1 1 0 0 1-1.4 0L3.3 9.7a1 1 0 1 1 1.4-1.4l3.8 3.79 6.8-6.8a1 1 0 0 1 1.4 0Z"
        clipRule="evenodd"
      />
    </svg>
  );
}
