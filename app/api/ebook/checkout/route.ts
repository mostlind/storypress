export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import { createEbookCheckoutSession } from "@/lib/stripe";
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

  await supabase
    .from("projects")
    .update({ contact_email: email })
    .eq("id", projectId);

  const origin =
    req.headers.get("origin") ??
    process.env.NEXT_PUBLIC_APP_URL ??
    "http://localhost:3000";

  const session = await createEbookCheckoutSession({
    projectId,
    userId: user.id,
    email,
    origin,
    title: project.title,
  });

  if (!session.url) {
    return NextResponse.json(
      { error: "Failed to create Stripe Checkout session" },
      { status: 500 },
    );
  }

  return NextResponse.json({ url: session.url, sessionId: session.id });
}
