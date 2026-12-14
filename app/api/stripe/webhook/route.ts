export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { getStripe, EBOOK_PRICE_CENTS } from "@/lib/stripe";
import { createSupabaseServiceClient } from "@/lib/supabase-server";
import { getGeneratePdfQueue } from "@/lib/queue";
import { unlockProjectAndEnqueue } from "@/lib/ebook";
import Stripe from "stripe";

export async function POST(req: NextRequest) {
  const body = await req.text();
  const signature = req.headers.get("stripe-signature")!;

  let event: Stripe.Event;
  try {
    event = getStripe().webhooks.constructEvent(
      body,
      signature,
      process.env.STRIPE_WEBHOOK_SECRET!,
    );
  } catch {
    return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
  }

  const supabase = createSupabaseServiceClient();

  if (event.type === "checkout.session.completed") {
    const session = event.data.object as Stripe.Checkout.Session;
    if (
      session.metadata?.type === "ebook_unlock" &&
      session.payment_status === "paid" &&
      session.metadata?.projectId
    ) {
      const paymentIntentId =
        typeof session.payment_intent === "string"
          ? session.payment_intent
          : (session.payment_intent?.id ?? null);

      await unlockProjectAndEnqueue({
        projectId: session.metadata.projectId,
        userId: session.metadata.userId ?? "",
        paidCents: session.amount_total ?? EBOOK_PRICE_CENTS,
        paymentIntentId,
        sessionId: session.id,
        email:
          session.customer_details?.email ?? session.customer_email ?? null,
      });
    }
  }

  if (event.type === "payment_intent.succeeded") {
    const paymentIntent = event.data.object as Stripe.PaymentIntent;

    if (
      paymentIntent.metadata.type === "ebook_unlock" &&
      paymentIntent.metadata.projectId
    ) {
      await unlockProjectAndEnqueue({
        projectId: paymentIntent.metadata.projectId,
        userId: paymentIntent.metadata.userId ?? "",
        paidCents: paymentIntent.amount_received || EBOOK_PRICE_CENTS,
        paymentIntentId: paymentIntent.id,
        email:
          paymentIntent.receipt_email ?? paymentIntent.metadata.email ?? null,
      });
    }

    const orderId = paymentIntent.metadata.orderId;

    if (orderId) {
      // Idempotently transition pending -> paid so Stripe webhook retries never
      // enqueue duplicate print submissions or double-order from Lulu.
      const { data: order } = await supabase
        .from("orders")
        .update({ status: "paid" })
        .eq("id", orderId)
        .eq("status", "pending")
        .select("storybook_id, project_id")
        .maybeSingle();

      if (order) {
        await supabase
          .from("projects")
          .update({ status: "ordered" })
          .eq("id", order.project_id)
          .eq("status", "ready");

        // Enqueue PDF generation (deduplicated by orderId), then print submission
        await getGeneratePdfQueue().add(
          "generate-pdf",
          {
            storybookId: order.storybook_id,
            projectId: order.project_id,
            orderId,
          },
          { jobId: `generate-pdf-${orderId}` },
        );
      }
    }
  }

  if (event.type === "payment_intent.payment_failed") {
    const paymentIntent = event.data.object as Stripe.PaymentIntent;
    await supabase
      .from("orders")
      .update({ status: "failed" })
      .eq("stripe_payment_intent_id", paymentIntent.id);
  }

  return NextResponse.json({ received: true });
}
