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

export async function createEbookCheckoutSession({
  projectId,
  userId,
  email,
  origin,
  title,
}: {
  projectId: string;
  userId: string;
  email: string;
  origin: string;
  title?: string;
}) {
  return getStripe().checkout.sessions.create({
    mode: "payment",
    customer_email: email,
    line_items: [
      {
        price_data: {
          currency: "usd",
          unit_amount: EBOOK_PRICE_CENTS,
          product_data: {
            name: "Fablebound Digital Storybook",
            description: title
              ? `"${title}" — 12 illustrated pages + cover art ($7.99 credited toward hardcover print)`
              : "12 illustrated pages + cover art ($7.99 credited toward hardcover print)",
          },
        },
        quantity: 1,
      },
    ],
    metadata: {
      type: "ebook_unlock",
      projectId,
      userId,
      email,
    },
    success_url: `${origin}/projects/${projectId}?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${origin}/projects/${projectId}?checkout=cancelled`,
  });
}
