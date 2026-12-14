import Stripe from "stripe";

export function getStripe() {
  return new Stripe(process.env.STRIPE_SECRET_KEY!, {
    apiVersion: "2025-02-24.acacia",
  });
}

// Digital Storybook (eBook) unlock fee — covers 12x 2K illustrations + covers + regenerations.
// Credited in full toward the first hardcover print order for a project.
export const EBOOK_PRICE_CENTS = 799; // $7.99

// Hardcover pricing & multi-copy bundles
// 1 copy: $59.99 + $8.99 shipping ($68.98 total; $60.99 after $7.99 eBook credit)
// 2 copies ("Keep one, gift one"): $99.00 + free shipping ($91.01 after credit)
// 3 copies ("Family Pack"): $135.00 + free shipping ($127.01 after credit)
// 4+ copies: $135.00 + $39.00 per additional copy + free shipping
export const STORYBOOK_PRICE_CENTS = 5999; // $59.99 single hardcover
export const HARDCOVER_SHIPPING_CENTS = 899; // $8.99 shipping for 1 copy; free on 2+
export const TWO_COPY_BUNDLE_CENTS = 9900; // $99.00
export const THREE_COPY_BUNDLE_CENTS = 13500; // $135.00
export const EXTRA_COPY_CENTS = 3900; // $39.00 per copy beyond 3
export const FREE_SHIPPING_MIN_QUANTITY = 2;
export const MAX_ORDER_QUANTITY = 10;

export const DEFAULT_REGENERATION_LIMIT = 15;

export interface HardcoverBundleOption {
  quantity: number;
  label: string;
  tagline: string;
  badge?: string;
}

export const HARDCOVER_BUNDLES: HardcoverBundleOption[] = [
  {
    quantity: 1,
    label: "1 Hardcover",
    tagline: "Single keepsake copy",
  },
  {
    quantity: 2,
    label: "2 Hardcovers",
    tagline: "Keep one, gift one",
    badge: "Most popular",
  },
  {
    quantity: 3,
    label: "3 Hardcovers",
    tagline: "Family pack",
    badge: "Best value",
  },
];

export interface HardcoverPricing {
  quantity: number;
  subtotalCents: number;
  regularSubtotalCents: number;
  bundleSavingsCents: number;
  shippingCents: number;
  freeShipping: boolean;
  ebookCreditCents: number;
  totalCents: number;
  perCopyCents: number;
}

export function clampOrderQuantity(quantity: number): number {
  if (!Number.isFinite(quantity)) return 1;
  return Math.min(MAX_ORDER_QUANTITY, Math.max(1, Math.floor(quantity)));
}

export function getHardcoverSubtotalCents(quantity: number): number {
  const qty = clampOrderQuantity(quantity);
  if (qty === 1) return STORYBOOK_PRICE_CENTS;
  if (qty === 2) return TWO_COPY_BUNDLE_CENTS;
  if (qty === 3) return THREE_COPY_BUNDLE_CENTS;
  return THREE_COPY_BUNDLE_CENTS + (qty - 3) * EXTRA_COPY_CENTS;
}

export function getHardcoverPricing({
  quantity = 1,
  ebookCreditCents = 0,
}: {
  quantity?: number;
  ebookCreditCents?: number | null;
} = {}): HardcoverPricing {
  const qty = clampOrderQuantity(quantity);
  const subtotalCents = getHardcoverSubtotalCents(qty);
  const regularSubtotalCents = qty * STORYBOOK_PRICE_CENTS;
  const bundleSavingsCents = Math.max(0, regularSubtotalCents - subtotalCents);
  const freeShipping = qty >= FREE_SHIPPING_MIN_QUANTITY;
  const shippingCents = freeShipping ? 0 : HARDCOVER_SHIPPING_CENTS;
  const appliedCredit = Math.min(
    Math.max(0, ebookCreditCents ?? 0),
    subtotalCents,
  );
  const totalCents = Math.max(0, subtotalCents + shippingCents - appliedCredit);

  return {
    quantity: qty,
    subtotalCents,
    regularSubtotalCents,
    bundleSavingsCents,
    shippingCents,
    freeShipping,
    ebookCreditCents: appliedCredit,
    totalCents,
    perCopyCents: Math.round(subtotalCents / qty),
  };
}

// Convenience helper for single-copy hardcover price (book only, after eBook credit, before shipping)
export function getHardcoverPriceCents(ebookPaidCents?: number | null): number {
  const credit = Math.max(0, ebookPaidCents ?? 0);
  return Math.max(STORYBOOK_PRICE_CENTS - credit, 0);
}

export function formatPrice(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

export async function createPaymentIntent(
  orderId: string,
  amountCents: number = STORYBOOK_PRICE_CENTS + HARDCOVER_SHIPPING_CENTS,
  details?: {
    quantity?: number;
    shippingCents?: number;
    title?: string;
    email?: string;
  },
) {
  const qty = clampOrderQuantity(details?.quantity ?? 1);
  return getStripe().paymentIntents.create({
    amount: amountCents,
    currency: "usd",
    ...(details?.email ? { receipt_email: details.email } : {}),
    description: details?.title
      ? `Fablebound Hardcover (${qty}×) — "${details.title}"`
      : `Fablebound Hardcover (${qty}×)`,
    metadata: {
      type: "hardcover_order",
      orderId,
      quantity: String(qty),
      shippingCents: String(details?.shippingCents ?? 0),
    },
  });
}

export async function createEbookPaymentIntent({
  projectId,
  userId,
  email,
  title,
}: {
  projectId: string;
  userId: string;
  email: string;
  title?: string;
}) {
  return getStripe().paymentIntents.create({
    amount: EBOOK_PRICE_CENTS,
    currency: "usd",
    receipt_email: email,
    description: title
      ? `Fablebound Digital Storybook — "${title}"`
      : "Fablebound Digital Storybook",
    automatic_payment_methods: { enabled: true },
    metadata: {
      type: "ebook_unlock",
      projectId,
      userId,
      email,
    },
  });
}
