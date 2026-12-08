import Stripe from "stripe";

export function getStripe() {
  return new Stripe(process.env.STRIPE_SECRET_KEY!, {
    apiVersion: "2025-02-24.acacia",
  });
}

// Digital Storybook (eBook) unlock fee — covers 12x 2K illustrations + covers + regenerations.
// Credited in full toward a hardcover print order.
export const EBOOK_PRICE_CENTS = 799; // $7.99

// Print cost: $15.51 (Lulu square hardcover, 24pp, premium color, glossy)
// Full hardcover price: $49.99 ($42.00 after $7.99 eBook credit)
export const STORYBOOK_PRICE_CENTS = 4999; // $49.99

export const DEFAULT_REGENERATION_LIMIT = 15;

export function getHardcoverPriceCents(ebookPaidCents?: number | null): number {
  const credit = Math.max(0, ebookPaidCents ?? 0);
  return Math.max(STORYBOOK_PRICE_CENTS - credit, 0);
}

export function formatPrice(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

export async function createPaymentIntent(
  orderId: string,
  amountCents: number = STORYBOOK_PRICE_CENTS,
) {
  return getStripe().paymentIntents.create({
    amount: amountCents,
    currency: "usd",
    metadata: { orderId },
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
