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
import {
  EXTRA_COPY_CENTS,
  HARDCOVER_BUNDLES,
  MAX_ORDER_QUANTITY,
  formatPrice,
  getHardcoverPricing,
} from "@/lib/stripe";
import type { ShippingAddress } from "@/types";

const stripePromise = loadStripe(
  process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY!,
);

// ── Step 1: Bundle selector + shipping + email form ──────────────────────────

export default function OrderForm({
  projectId,
  ebookPaidCents = 0,
  initialEmail = "",
  isReorder = false,
}: {
  projectId: string;
  ebookPaidCents?: number;
  initialEmail?: string;
  isReorder?: boolean;
}) {
  const [quantity, setQuantity] = useState<number>(1);
  const [showCustomQty, setShowCustomQty] = useState(false);

  const pricing = getHardcoverPricing({
    quantity,
    ebookCreditCents: ebookPaidCents,
  });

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
  const [confirmedTotalCents, setConfirmedTotalCents] = useState<number>(
    pricing.totalCents,
  );
  const [confirmedQuantity, setConfirmedQuantity] = useState<number>(1);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);

    const res = await fetch("/api/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        projectId,
        quantity,
        email,
        shippingAddress: address,
      }),
    });

    const data = await res.json();
    if (!res.ok) {
      setError(
        typeof data.error === "string"
          ? data.error
          : "Please check your shipping details and try again.",
      );
      setLoading(false);
      return;
    }

    setConfirmedTotalCents(
      typeof data.amountCents === "number"
        ? data.amountCents
        : pricing.totalCents,
    );
    setConfirmedQuantity(
      typeof data.quantity === "number" ? data.quantity : quantity,
    );
    setClientSecret(data.clientSecret);
    setLoading(false);
  }

  if (clientSecret) {
    const confirmedPricing = getHardcoverPricing({
      quantity: confirmedQuantity,
      ebookCreditCents: ebookPaidCents,
    });

    return (
      <div className="space-y-4 max-w-md">
        <div className="flex items-center justify-between gap-3 rounded-xl border border-stone-200 bg-cream px-4 py-3 text-xs">
          <div>
            <p className="font-semibold text-ink">
              {confirmedQuantity}{" "}
              {confirmedQuantity === 1 ? "Hardcover" : "Hardcovers"} ·{" "}
              {confirmedPricing.freeShipping
                ? "Free shipping"
                : `${formatPrice(confirmedPricing.shippingCents)} shipping`}
            </p>
            <p className="text-stone-500 mt-0.5 truncate">
              Ships to {address.name}, {address.city}, {address.state}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setClientSecret(null);
              setError(null);
            }}
            className="shrink-0 font-medium text-brand-600 hover:text-brand-700"
          >
            Edit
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
          <PaymentForm
            clientSecret={clientSecret}
            amountCents={confirmedTotalCents}
            quantity={confirmedQuantity}
          />
        </Elements>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5 max-w-md">
      {error && <p className="text-red-600 text-sm">{error}</p>}

      {/* Bundle / quantity selector */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <label className="block text-sm font-semibold text-ink">
            Choose your copies
          </label>
          <span className="text-xs font-medium text-brand-700">
            Free shipping on 2+
          </span>
        </div>

        <div
          role="radiogroup"
          aria-label="Number of hardcover copies"
          className="space-y-2"
        >
          {HARDCOVER_BUNDLES.map((bundle) => {
            const optionPricing = getHardcoverPricing({
              quantity: bundle.quantity,
              ebookCreditCents: 0,
            });
            const isSelected = quantity === bundle.quantity && !showCustomQty;

            return (
              <button
                key={bundle.quantity}
                type="button"
                role="radio"
                aria-checked={isSelected}
                onClick={() => {
                  setQuantity(bundle.quantity);
                  setShowCustomQty(false);
                }}
                className={`w-full text-left rounded-xl border p-3.5 transition-all ${
                  isSelected
                    ? "border-brand-600 bg-brand-50/70 ring-1 ring-brand-600"
                    : "border-stone-200 bg-paper hover:border-stone-300"
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5">
                    <span
                      aria-hidden="true"
                      className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                        isSelected
                          ? "border-brand-600 bg-brand-600"
                          : "border-stone-300 bg-white"
                      }`}
                    >
                      {isSelected && (
                        <span className="h-1.5 w-1.5 rounded-full bg-white" />
                      )}
                    </span>
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-sm font-semibold text-ink">
                          {bundle.label}
                        </span>
                        {bundle.badge && (
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                              bundle.quantity === 2
                                ? "bg-brand-600 text-white"
                                : "bg-amber-100 text-amber-800"
                            }`}
                          >
                            {bundle.badge}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-stone-500 mt-0.5">
                        {bundle.tagline}
                        {optionPricing.freeShipping ? (
                          <span className="text-brand-700 font-medium">
                            {" "}
                            · Free shipping
                          </span>
                        ) : (
                          <span>
                            {" "}
                            · +{formatPrice(optionPricing.shippingCents)}{" "}
                            shipping
                          </span>
                        )}
                      </p>
                    </div>
                  </div>

                  <div className="text-right shrink-0">
                    <div className="flex items-baseline justify-end gap-1.5">
                      {optionPricing.bundleSavingsCents > 0 && (
                        <span className="text-xs text-stone-400 line-through">
                          {formatPrice(optionPricing.regularSubtotalCents)}
                        </span>
                      )}
                      <span className="text-sm font-bold text-ink">
                        {formatPrice(optionPricing.subtotalCents)}
                      </span>
                    </div>
                    {bundle.quantity > 1 && (
                      <p className="text-[11px] text-brand-700 font-medium">
                        {formatPrice(optionPricing.perCopyCents)}/book
                      </p>
                    )}
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        {/* Optional 4–10 copies stepper */}
        <div className="pt-0.5">
          {!showCustomQty ? (
            <button
              type="button"
              onClick={() => {
                setShowCustomQty(true);
                if (quantity < 4) setQuantity(4);
              }}
              className="text-xs font-medium text-brand-700 hover:text-brand-800 underline underline-offset-2"
            >
              Need 4 or more copies? ({formatPrice(EXTRA_COPY_CENTS)} each
              additional + free shipping)
            </button>
          ) : (
            <div className="flex items-center justify-between rounded-xl border border-brand-600 bg-brand-50/70 px-3.5 py-2.5">
              <div>
                <p className="text-xs font-semibold text-ink">
                  Custom quantity (4–{MAX_ORDER_QUANTITY} copies)
                </p>
                <p className="text-[11px] text-brand-700">
                  {formatPrice(pricing.perCopyCents)}/book · Free shipping
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  aria-label="Decrease copies"
                  onClick={() => {
                    if (quantity <= 4) {
                      setQuantity(3);
                      setShowCustomQty(false);
                    } else {
                      setQuantity(quantity - 1);
                    }
                  }}
                  className="flex h-7 w-7 items-center justify-center rounded-lg border border-stone-300 bg-white text-sm font-semibold text-ink hover:bg-stone-50"
                >
                  −
                </button>
                <span className="w-6 text-center text-sm font-bold text-ink">
                  {quantity}
                </span>
                <button
                  type="button"
                  aria-label="Increase copies"
                  disabled={quantity >= MAX_ORDER_QUANTITY}
                  onClick={() =>
                    setQuantity(Math.min(MAX_ORDER_QUANTITY, quantity + 1))
                  }
                  className="flex h-7 w-7 items-center justify-center rounded-lg border border-stone-300 bg-white text-sm font-semibold text-ink hover:bg-stone-50 disabled:opacity-40"
                >
                  +
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Live Order Summary */}
      <div className="rounded-xl border border-stone-200 bg-cream p-4 space-y-1.5 text-sm">
        <div className="flex items-center justify-between text-stone-700">
          <span>
            {pricing.quantity}{" "}
            {pricing.quantity === 1 ? "Hardcover" : "Hardcovers"}
          </span>
          <span className="flex items-center gap-1.5">
            {pricing.bundleSavingsCents > 0 && (
              <span className="text-xs text-stone-400 line-through">
                {formatPrice(pricing.regularSubtotalCents)}
              </span>
            )}
            <span className="font-medium text-ink">
              {formatPrice(pricing.subtotalCents)}
            </span>
          </span>
        </div>

        <div className="flex items-center justify-between text-stone-600">
          <span>Shipping</span>
          {pricing.freeShipping ? (
            <span className="font-semibold text-brand-700">FREE</span>
          ) : (
            <span>{formatPrice(pricing.shippingCents)}</span>
          )}
        </div>

        {pricing.ebookCreditCents > 0 && (
          <div className="flex items-center justify-between text-brand-700 font-medium">
            <span>Digital Storybook credit</span>
            <span>-{formatPrice(pricing.ebookCreditCents)}</span>
          </div>
        )}

        <div className="flex items-center justify-between pt-2 border-t border-stone-200/80 text-base font-bold text-ink">
          <span>Total</span>
          <span>{formatPrice(pricing.totalCents)}</span>
        </div>

        {isReorder && (
          <p className="text-[11px] text-stone-500 pt-1">
            Your $7.99 Digital Storybook credit was applied to your first print
            order.
          </p>
        )}
      </div>

      {/* Shipping Details */}
      <div className="space-y-3.5">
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
            {
              field: "name",
              label: "Full name",
              autoComplete: "name",
              placeholder: "Jane Doe",
            },
            {
              field: "phone",
              label: "Phone",
              autoComplete: "tel",
              placeholder: "(555) 123-4567",
            },
            {
              field: "line1",
              label: "Street address",
              autoComplete: "address-line1",
              placeholder: "123 Main St",
            },
            {
              field: "line2",
              label: "Apt, suite, etc. (optional)",
              autoComplete: "address-line2",
              placeholder: "Apt 4B",
            },
            {
              field: "city",
              label: "City",
              autoComplete: "address-level2",
              placeholder: "Denver",
            },
            {
              field: "state",
              label: "State (2-letter US code)",
              autoComplete: "address-level1",
              placeholder: "CO",
            },
            {
              field: "postal_code",
              label: "ZIP / Postal code",
              autoComplete: "postal-code",
              placeholder: "80202",
            },
          ] as const
        ).map(({ field, label, autoComplete, placeholder }) => (
          <div key={field}>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              {label}
            </label>
            <input
              value={address[field] ?? ""}
              onChange={(e) => {
                const raw = e.target.value;
                const nextVal =
                  field === "state"
                    ? raw.replace(/[^a-zA-Z]/g, "").slice(0, 2).toUpperCase()
                    : raw;
                setAddress((a) => ({ ...a, [field]: nextVal }));
              }}
              required={field !== "line2"}
              autoComplete={autoComplete}
              placeholder={placeholder}
              maxLength={field === "state" ? 2 : undefined}
              pattern={field === "state" ? "[A-Za-z]{2}" : undefined}
              title={
                field === "state"
                  ? "Enter a 2-letter US state code (e.g. CO, CA, NY)"
                  : undefined
              }
              className="w-full border border-gray-300 rounded-lg px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>
        ))}
      </div>

      <button
        type="submit"
        disabled={loading}
        className="w-full bg-cta text-white py-3 rounded-lg font-medium hover:bg-cta-hover disabled:opacity-50"
      >
        {loading
          ? "Processing..."
          : `Continue to payment — ${formatPrice(pricing.totalCents)}`}
      </button>
    </form>
  );
}

// ── Step 2: Stripe payment form ───────────────────────────────────────────────

function PaymentForm({
  clientSecret,
  amountCents,
  quantity,
}: {
  clientSecret: string;
  amountCents: number;
  quantity: number;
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
            {quantity === 1
              ? "You'll receive a confirmation email when your book ships. It usually takes 5–7 business days."
              : `Your ${quantity} hardcover copies are queued for printing. You'll receive a confirmation email when they ship (usually 5–7 business days).`}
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
                className="w-full bg-cta text-white py-2.5 rounded-lg text-sm font-medium hover:bg-cta-hover"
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
        className="w-full bg-cta text-white py-3 rounded-lg font-medium hover:bg-cta-hover disabled:opacity-50"
      >
        {loading ? "Processing..." : `Pay ${formatPrice(amountCents)}`}
      </button>
    </form>
  );
}
