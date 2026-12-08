import { createSupabaseServerClient } from "@/lib/supabase-server";
import { redirect, notFound } from "next/navigation";
import OrderForm from "@/components/OrderForm";
import GeneratingView from "@/components/GeneratingView";
import RegenerateButton from "@/components/RegenerateButton";
import StorybookBeats from "@/components/StorybookBeats";
import BookCoverEditor from "@/components/BookCoverEditor";
import LockedStorybookPreview from "@/components/LockedStorybookPreview";
import CheckoutConfirmHandler from "@/components/CheckoutConfirmHandler";
import { DEFAULT_SPINE_COLOR } from "@/lib/pdf";
import { formatPrice, getHardcoverPriceCents } from "@/lib/stripe";
import type { StoryBeat } from "@/types";

export default async function ProjectPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{
    checkout?: string;
    payment_intent?: string;
  }>;
}) {
  const { id } = await params;
  const { checkout, payment_intent: paymentIntentId } = await searchParams;
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: project } = await supabase
    .from("projects")
    .select("*")
    .eq("id", id)
    .eq("user_id", user.id)
    .single();

  if (!project) notFound();

  // Confirm redirect-based Stripe payments on return (also handled idempotently by webhook)
  if (checkout === "success" && paymentIntentId && !project.ebook_unlocked) {
    return (
      <CheckoutConfirmHandler
        projectId={project.id}
        paymentIntentId={paymentIntentId}
      />
    );
  }

  // Locked preview: show blurred storybook + $7.99 unlock modal before generating illustrations
  if (!project.ebook_unlocked && project.status === "draft") {
    const { data: characterRows } = await supabase
      .from("characters")
      .select("name, portrait_path")
      .eq("project_id", project.id)
      .order("display_order");

    const portraitPaths = (characterRows ?? [])
      .map((c) => c.portrait_path)
      .filter(Boolean) as string[];

    const portraitUrlMap = new Map<string, string>();
    if (portraitPaths.length) {
      const { data: signedPortraits } = await supabase.storage
        .from("portraits")
        .createSignedUrls(portraitPaths, 3600);
      signedPortraits?.forEach((entry, i) => {
        if (entry.signedUrl) {
          portraitUrlMap.set(portraitPaths[i], entry.signedUrl);
        }
      });
    }

    const characters = (characterRows ?? []).map((c) => ({
      name: c.name,
      portraitUrl: c.portrait_path
        ? (portraitUrlMap.get(c.portrait_path) ?? null)
        : null,
    }));

    return (
      <LockedStorybookPreview
        projectId={project.id}
        projectTitle={project.title}
        initialEmail={project.contact_email ?? user.email ?? ""}
        characters={characters}
        checkoutCancelled={checkout === "cancelled"}
      />
    );
  }

  if (
    project.status === "generating" ||
    project.status === "generating_images"
  ) {
    const label =
      project.status === "generating_images"
        ? "Illustrating your story..."
        : "Writing your story...";
    return <GeneratingView label={label} />;
  }

  if (project.status === "failed") {
    return (
      <main className="max-w-xl mx-auto px-6 py-24 text-center">
        <h1 className="text-2xl font-bold mb-2 text-red-600">
          Generation failed
        </h1>
        <p className="text-gray-500 mb-6">
          Something went wrong. Check the worker logs for details.
        </p>
        <a href="/create" className="text-brand-600 hover:underline text-sm">
          Start a new storybook
        </a>
      </main>
    );
  }

  const { data: storybook } = await supabase
    .from("storybooks")
    .select("*")
    .eq("project_id", project.id)
    .single();

  // Generate signed URLs for all beat images + front/back covers
  const beats: StoryBeat[] = storybook?.beats ?? [];
  const imagePaths = [
    ...beats.map((b) => b.image_path),
    storybook?.cover_image_path,
    storybook?.back_cover_image_path,
  ].filter(Boolean) as string[];

  const signedUrlMap = new Map<string, string>();
  if (imagePaths.length) {
    const { data: signedUrls } = await supabase.storage
      .from("storybooks")
      .createSignedUrls(imagePaths, 3600);

    signedUrls?.forEach((entry, i) => {
      if (entry.signedUrl) signedUrlMap.set(imagePaths[i], entry.signedUrl);
    });
  }

  const coverUrl = storybook?.cover_image_path
    ? (signedUrlMap.get(storybook.cover_image_path) ?? null)
    : null;
  const backCoverUrl = storybook?.back_cover_image_path
    ? (signedUrlMap.get(storybook.back_cover_image_path) ?? null)
    : null;

  return (
    <main className="max-w-4xl mx-auto px-6 py-12">
      <div className="mb-10 flex items-start justify-between">
        <div>
          <h1 className="text-3xl font-bold mb-1">{project.title}</h1>
          <p className="text-gray-500">{beats.length} pages</p>
        </div>
        <a
          href={`/create?projectId=${project.id}`}
          className="text-sm text-brand-600 hover:underline mt-1"
        >
          Add detail / regenerate
        </a>
      </div>

      {beats.length === 0 && <RegenerateButton projectId={project.id} />}

      <StorybookBeats
        projectId={project.id}
        initialBeats={beats.map((beat) => ({
          ...beat,
          signedUrl: beat.image_path
            ? (signedUrlMap.get(beat.image_path) ?? null)
            : null,
        }))}
      />

      {storybook && (
        <div className="mt-12">
          <BookCoverEditor
            projectId={project.id}
            initialTitle={project.title}
            initialCoverUrl={coverUrl}
            initialBackCoverUrl={backCoverUrl}
            initialBackBlurb={storybook.back_blurb ?? ""}
            initialSpineColor={storybook.spine_color ?? DEFAULT_SPINE_COLOR}
          />
        </div>
      )}

      {project.status === "ready" && (
        <div className="border-t border-gray-200 mt-12 pt-10">
          <h2 className="text-2xl font-bold mb-2">Order your printed book</h2>
          <p className="text-gray-500 mb-6">
            {project.ebook_paid_cents > 0 ? (
              <>
                We&apos;ll print and ship a hardcover book directly to you —{" "}
                <strong className="font-semibold text-gray-800">
                  {formatPrice(
                    getHardcoverPriceCents(project.ebook_paid_cents),
                  )}
                </strong>{" "}
                including shipping (your {formatPrice(project.ebook_paid_cents)}{" "}
                eBook fee is credited toward the $49.99 hardcover).
              </>
            ) : (
              "We'll print and ship a hardcover book directly to you — $49.99 including shipping."
            )}
          </p>
          <OrderForm
            projectId={project.id}
            ebookPaidCents={project.ebook_paid_cents ?? 0}
            initialEmail={project.contact_email ?? user.email ?? ""}
          />
        </div>
      )}
    </main>
  );
}
