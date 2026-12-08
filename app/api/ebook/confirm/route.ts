export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import { getStripe, EBOOK_PRICE_CENTS } from "@/lib/stripe";
import { unlockProjectAndEnqueue } from "@/lib/ebook";

export async function POST(req: NextRequest) {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { projectId, paymentIntentId } = (await req.json()) as {
    projectId?: string;
    paymentIntentId?: string;
  };

  if (!projectId || !paymentIntentId) {
    return NextResponse.json(
      { error: "Missing projectId or paymentIntentId" },
      { status: 400 },
    );
  }

  const { data: project } = await supabase
    .from("projects")
    .select("id, ebook_unlocked, status")
    .eq("id", projectId)
    .eq("user_id", user.id)
    .single();

  if (!project) {
    return NextResponse.json({ error: "Project not found" }, { status: 404 });
  }

  const paymentIntent =
    await getStripe().paymentIntents.retrieve(paymentIntentId);

  if (
    paymentIntent.metadata?.type !== "ebook_unlock" ||
    paymentIntent.metadata?.projectId !== projectId
  ) {
    return NextResponse.json(
      { error: "Payment does not match project" },
      { status: 400 },
    );
  }

  if (paymentIntent.status !== "succeeded") {
    return NextResponse.json(
      { error: "Payment has not completed yet" },
      { status: 402 },
    );
  }

  const result = await unlockProjectAndEnqueue({
    projectId,
    userId: user.id,
    paidCents: paymentIntent.amount_received || EBOOK_PRICE_CENTS,
    paymentIntentId: paymentIntent.id,
    email: paymentIntent.receipt_email ?? paymentIntent.metadata?.email ?? null,
  });

  return NextResponse.json(result);
}
