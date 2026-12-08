"use client";

import { useState } from "react";
import { loadStripe } from "@stripe/stripe-js";
import {
  Elements,
  PaymentElement,
  useStripe,
  useElements,
} from "@stripe/react-stripe-js";
import { createSupabaseBrowserClient } from "@/lib/supabase";
import { formatPrice, getHardcoverPriceCents } from "@/lib/stripe";
import type { ShippingAddress } from "@/types";

const stripePromise = loadStripe(
  process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY!,
);

// ── Step 1: Shipping + email form ────────────────────────────────────────────

export default function OrderForm({
  projectId,
  ebookPaidCents = 0,
  initialEmail = "",
}: {
  projectId: string;
  ebookPaidCents?: number;
  initialEmail?: string;
}) {
  const hardcoverPriceCents = getHardcoverPriceCents(ebookPaidCents);
  const priceLabel = formatPrice(hardcoverPriceCents);

  const [email, setEmail] = useState(initialEmail);
  const [address, setAddress] = useState<ShippingAddress>({
    name: "",
    phone: "",
    line1: "",
    line2: "",
    city: "",
    state: "",
    postal_code: "",
    country: "US",
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [clientSecret, setClientSecret] = useState<string | null>(null);
  const [amountCents, setAmountCents] = useState<number>(hardcoverPriceCents);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);

    const res = await fetch("/api/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId, email, shippingAddress: address }),
    });

    const data = await res.json();
    if (!res.ok) {
      setError(data.error ?? "Failed to create order");
      setLoading(false);
      return;
    }

    if (typeof data.amountCents === "number") {
      setAmountCents(data.amountCents);
    }
    setClientSecret(data.clientSecret);
    setLoading(false);
  }

  if (clientSecret) {
    return (
      <Elements
        stripe={stripePromise}
        options={{
          clientSecret,
          appearance: {
            theme: "stripe",
            variables: { colorPrimary: "#9333ea" },
          },
        }}
      >
        <PaymentForm clientSecret={clientSecret} amountCents={amountCents} />
      </Elements>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4 max-w-md">
      {error && <p className="text-red-600 text-sm">{error}</p>}

      {ebookPaidCents > 0 && (
        <div className="rounded-xl border border-brand-200 bg-brand-50 px-4 py-2.5 text-xs text-brand-700">
          Your {formatPrice(ebookPaidCents)} Digital Storybook fee is credited
          toward this hardcover ({priceLabel} instead of $49.99).
        </div>
      )}

      <div>
        <label className="block text-sm font-medium text-gray-700 mb-1">
          Email — for order confirmation
        </label>
        <input
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
          placeholder="you@example.com"
          className="w-full border border-gray-300 rounded-lg px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
        />
      </div>

      {(
        [
          "name",
          "phone",
          "line1",
          "line2",
          "city",
          "state",
          "postal_code",
        ] as const
      ).map((field) => (
        <div key={field}>
          <label className="block text-sm font-medium text-gray-700 mb-1 capitalize">
            {field.replace("_", " ")}
            {field === "line2"
              ? " (optional)"
              : field === "postal_code"
                ? " (zip)"
                : ""}
          </label>
          <input
            value={address[field] ?? ""}
            onChange={(e) =>
              setAddress((a) => ({ ...a, [field]: e.target.value }))
            }
            required={field !== "line2"}
            className="w-full border border-gray-300 rounded-lg px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
          />
        </div>
      ))}

      <button
        type="submit"
        disabled={loading}
        className="w-full bg-brand-600 text-white py-3 rounded-lg font-medium hover:bg-brand-700 disabled:opacity-50"
      >
        {loading ? "Processing..." : `Continue to payment — ${priceLabel}`}
      </button>
    </form>
  );
}

// ── Step 2: Stripe payment form ───────────────────────────────────────────────

function PaymentForm({
  clientSecret,
  amountCents,
}: {
  clientSecret: string;
  amountCents: number;
}) {
  const stripe = useStripe();
  const elements = useElements();
  const supabase = createSupabaseBrowserClient();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [succeeded, setSucceeded] = useState(false);
  const [saveEmail, setSaveEmail] = useState("");
  const [saveSent, setSaveSent] = useState(false);
  const [saveMode, setSaveMode] = useState<"create" | "login">("create");
  const [saveError, setSaveError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!stripe || !elements) return;

    setLoading(true);
    setError(null);

    const { error: stripeError } = await stripe.confirmPayment({
      elements,
      confirmParams: {
        return_url: `${window.location.origin}/orders/confirmation`,
      },
      redirect: "if_required",
    });

    if (stripeError) {
      setError(stripeError.message ?? "Payment failed");
      setLoading(false);
      return;
    }

    setSucceeded(true);
    setLoading(false);
  }

  async function handleSaveAccount(e: React.FormEvent) {
    e.preventDefault();
    setSaveError(null);
    const { error } = await supabase.auth.updateUser({ email: saveEmail });
    if (error) {
      if (
        error.message.toLowerCase().includes("already registered") ||
        error.message.toLowerCase().includes("already been registered") ||
        error.code === "email_exists"
      ) {
        // Email already has an account — send a magic link instead
        const { error: otpError } = await supabase.auth.signInWithOtp({
          email: saveEmail,
        });
        if (otpError) {
          setSaveError(otpError.message);
        } else {
          setSaveMode("login");
          setSaveSent(true);
        }
      } else {
        setSaveError(error.message);
      }
    } else {
      setSaveMode("create");
      setSaveSent(true);
    }
  }

  if (succeeded) {
    return (
      <div className="space-y-6 max-w-md">
        <div className="p-6 bg-green-50 rounded-xl text-green-700">
          <p className="font-semibold text-lg mb-1">Order placed!</p>
          <p className="text-sm text-green-600">
            You'll receive a confirmation email when your book ships. It usually
            takes 5–7 business days.
          </p>
        </div>

        {!saveSent ? (
          <div className="p-6 border border-gray-200 rounded-xl">
            <p className="font-medium mb-1">Save your storybook</p>
            <p className="text-sm text-gray-500 mb-4">
              Enter your email to create an account and access your storybook
              anytime.
            </p>
            <form onSubmit={handleSaveAccount} className="space-y-3">
              {saveError && <p className="text-red-600 text-sm">{saveError}</p>}
              <input
                type="email"
                value={saveEmail}
                onChange={(e) => setSaveEmail(e.target.value)}
                placeholder="you@example.com"
                required
                className="w-full border border-gray-300 rounded-lg px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
              />
              <button
                type="submit"
                className="w-full bg-brand-600 text-white py-2.5 rounded-lg text-sm font-medium hover:bg-brand-700"
              >
                Save my account
              </button>
            </form>
          </div>
        ) : (
          <div className="p-6 border border-gray-200 rounded-xl text-sm text-gray-600">
            {saveMode === "login"
              ? "That email already has an account — check your inbox for a sign-in link."
              : "Check your email — we sent a link to confirm your account."}
          </div>
        )}
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4 max-w-md">
      {error && <p className="text-red-600 text-sm">{error}</p>}

      <PaymentElement />

      <button
        type="submit"
        disabled={loading || !stripe}
        className="w-full bg-brand-600 text-white py-3 rounded-lg font-medium hover:bg-brand-700 disabled:opacity-50"
      >
        {loading ? "Processing..." : `Pay ${formatPrice(amountCents)}`}
      </button>
    </form>
  );
}
