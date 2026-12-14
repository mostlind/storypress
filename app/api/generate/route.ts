export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import {
  createSupabaseServerClient,
  createSupabaseServiceClient,
} from "@/lib/supabase-server";
import { getGenerateStorybookQueue } from "@/lib/queue";
import {
  claimFullGenerationSlot,
  MAX_FULL_BOOK_GENERATIONS,
} from "@/lib/quotas";

export async function POST(req: NextRequest) {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { projectId } = await req.json();
  if (!projectId)
    return NextResponse.json({ error: "Missing projectId" }, { status: 400 });

  // Verify project belongs to user and eBook is unlocked
  const { data: project } = await supabase
    .from("projects")
    .select("id, status, ebook_unlocked")
    .eq("id", projectId)
    .eq("user_id", user.id)
    .single();

  if (!project)
    return NextResponse.json({ error: "Project not found" }, { status: 404 });

  if (!project.ebook_unlocked) {
    return NextResponse.json(
      {
        error:
          "Unlock your Digital Storybook ($7.99) to generate illustrations.",
        requiresPayment: true,
      },
      { status: 402 },
    );
  }

  const claim = await claimFullGenerationSlot(
    projectId,
    MAX_FULL_BOOK_GENERATIONS,
  );
  if (!claim.ok) {
    if (claim.reason === "already_generating") {
      return NextResponse.json(
        { error: "Your storybook is already generating." },
        { status: 409 },
      );
    }
    if (claim.reason === "locked") {
      return NextResponse.json(
        {
          error:
            "Unlock your Digital Storybook ($7.99) to generate illustrations.",
          requiresPayment: true,
        },
        { status: 402 },
      );
    }
    return NextResponse.json(
      {
        error: `You've reached the maximum of ${MAX_FULL_BOOK_GENERATIONS} full storybook generations for this book. You can still regenerate individual pages and covers.`,
      },
      { status: 429 },
    );
  }

  try {
    await getGenerateStorybookQueue().add(
      "generate",
      {
        projectId,
        userId: user.id,
      },
      { jobId: `generate-${projectId}-run-${claim.runCount}` },
    );
  } catch (err) {
    // Restore previous status if Redis enqueue fails
    const service = createSupabaseServiceClient();
    await service
      .from("projects")
      .update({ status: project.status })
      .eq("id", projectId);
    console.error("[generate] Failed to enqueue storybook job:", err);
    return NextResponse.json(
      { error: "Could not queue storybook generation. Please try again." },
      { status: 500 },
    );
  }

  return NextResponse.json({ queued: true });
}
