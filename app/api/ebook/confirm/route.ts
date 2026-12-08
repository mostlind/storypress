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

  const { projectId, sessionId } = (await req.json()) as {
    projectId?: string;
    sessionId?: string;
  };

  if (!projectId || !sessionId) {
    return NextResponse.json(
      { error: "Missing projectId or sessionId" },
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

  const session = await getStripe().checkout.sessions.retrieve(sessionId);

  if (
    session.metadata?.type !== "ebook_unlock" ||
    session.metadata?.projectId !== projectId
  ) {
    return NextResponse.json(
      { error: "Checkout session does not match project" },
      { status: 400 },
    );
  }

  if (session.payment_status !== "paid") {
    return NextResponse.json(
      { error: "Payment has not completed yet" },
      { status: 402 },
    );
  }

  const paymentIntentId =
    typeof session.payment_intent === "string"
      ? session.payment_intent
      : (session.payment_intent?.id ?? null);

  const result = await unlockProjectAndEnqueue({
    projectId,
    userId: user.id,
    paidCents: session.amount_total ?? EBOOK_PRICE_CENTS,
    paymentIntentId,
    sessionId: session.id,
    email: session.customer_details?.email ?? session.customer_email ?? null,
  });

  return NextResponse.json(result);
}
