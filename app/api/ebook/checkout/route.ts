export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import {
  createSupabaseServerClient,
  createSupabaseServiceClient,
} from "@/lib/supabase-server";
import { createEbookPaymentIntent, EBOOK_PRICE_CENTS } from "@/lib/stripe";
import { z } from "zod";

const CheckoutSchema = z.object({
  projectId: z.string().uuid(),
  email: z.string().email(),
});

export async function POST(req: NextRequest) {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json();
  const parsed = CheckoutSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Please enter a valid email address." },
      { status: 400 },
    );
  }

  const { projectId, email } = parsed.data;

  const { data: project } = await supabase
    .from("projects")
    .select("id, title, status, ebook_unlocked")
    .eq("id", projectId)
    .eq("user_id", user.id)
    .single();

  if (!project) {
    return NextResponse.json({ error: "Project not found" }, { status: 404 });
  }

  if (project.ebook_unlocked) {
    return NextResponse.json({ alreadyUnlocked: true });
  }

  const paymentIntent = await createEbookPaymentIntent({
    projectId,
    userId: user.id,
    email,
    title: project.title,
  });

  if (!paymentIntent.client_secret) {
    return NextResponse.json(
      { error: "Failed to initialize payment" },
      { status: 500 },
    );
  }

  const serviceSupabase = createSupabaseServiceClient();
  const { error: updateError } = await serviceSupabase
    .from("projects")
    .update({
      contact_email: email,
      ebook_stripe_payment_intent_id: paymentIntent.id,
    })
    .eq("id", projectId);

  if (updateError) {
    console.error("[ebook/checkout] Failed to save payment intent:", updateError);
    return NextResponse.json(
      { error: "Failed to save payment session" },
      { status: 500 },
    );
  }

  return NextResponse.json({
    clientSecret: paymentIntent.client_secret,
    paymentIntentId: paymentIntent.id,
    amountCents: EBOOK_PRICE_CENTS,
  });
}
