import { createSupabaseServiceClient } from "@/lib/supabase-server";
import { getGenerateStorybookQueue } from "@/lib/queue";
import { EBOOK_PRICE_CENTS } from "@/lib/stripe";

export async function unlockProjectAndEnqueue({
  projectId,
  userId,
  paidCents = EBOOK_PRICE_CENTS,
  paymentIntentId,
  sessionId,
  email,
}: {
  projectId: string;
  userId: string;
  paidCents?: number;
  paymentIntentId?: string | null;
  sessionId?: string | null;
  email?: string | null;
}): Promise<{ unlocked: boolean; enqueued: boolean }> {
  const supabase = createSupabaseServiceClient();

  const { data: project } = await supabase
    .from("projects")
    .select("id, user_id, status, ebook_unlocked")
    .eq("id", projectId)
    .single();

  if (!project) {
    return { unlocked: false, enqueued: false };
  }

  // Idempotency: if already unlocked and no longer draft, don't re-enqueue
  if (project.ebook_unlocked && project.status !== "draft") {
    return { unlocked: true, enqueued: false };
  }

  const shouldEnqueue = project.status === "draft";

  const updates: Record<string, unknown> = {
    ebook_unlocked: true,
    ebook_paid_cents: paidCents,
  };
  if (paymentIntentId) updates.ebook_stripe_payment_intent_id = paymentIntentId;
  if (sessionId) updates.ebook_stripe_session_id = sessionId;
  if (email) updates.contact_email = email;
  if (shouldEnqueue) updates.status = "generating";

  await supabase.from("projects").update(updates).eq("id", projectId);

  if (shouldEnqueue) {
    await getGenerateStorybookQueue().add(
      "generate",
      { projectId, userId: userId || project.user_id },
      { jobId: `generate-${projectId}` },
    );
  }

  return { unlocked: true, enqueued: shouldEnqueue };
}
