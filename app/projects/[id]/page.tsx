import Link from "next/link";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import { redirect, notFound } from "next/navigation";
import GeneratingView from "@/components/GeneratingView";
import RegenerateButton from "@/components/RegenerateButton";
import StorybookBeats from "@/components/StorybookBeats";
import BookCoverEditor from "@/components/BookCoverEditor";
import LockedStorybookPreview from "@/components/LockedStorybookPreview";
import CheckoutConfirmHandler from "@/components/CheckoutConfirmHandler";
import { DEFAULT_SPINE_COLOR } from "@/lib/pdf";
import {
  HARDCOVER_SHIPPING_CENTS,
  STORYBOOK_PRICE_CENTS,
  THREE_COPY_BUNDLE_CENTS,
  TWO_COPY_BUNDLE_CENTS,
  formatPrice,
  getHardcoverPricing,
} from "@/lib/stripe";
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

  const ebookPaidCents = project.ebook_paid_cents ?? 0;
  const canOrderHardcover = ["ready", "ordered", "printing", "shipped"].includes(
    project.status,
  );
  const isReorder = project.status !== "ready";
  const singleCopyPricing = getHardcoverPricing({
    quantity: 1,
    ebookCreditCents: isReorder ? 0 : ebookPaidCents,
  });
  const hardcoverCtaLabel = isReorder
    ? "Order more copies"
    : `Order hardcover — ${formatPrice(singleCopyPricing.totalCents)}`;

  return (
    <main className="max-w-4xl mx-auto px-6 py-12">
      <div className="mb-10 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold mb-1">{project.title}</h1>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-gray-500">
            <span>{beats.length} spreads</span>
            <span aria-hidden="true" className="text-gray-300">
              ·
            </span>
            <Link
              href={`/create?projectId=${project.id}`}
              className="text-brand-600 hover:underline"
            >
              Add detail / regenerate
            </Link>
          </div>
        </div>

        {beats.length > 0 && (
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <Link
              href={`/projects/${project.id}/order?download=1`}
              className="inline-flex items-center gap-2 rounded-xl border border-stone-300 bg-paper px-4 py-2.5 text-sm font-medium text-ink hover:border-brand-400 hover:bg-brand-50 transition-colors"
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 20 20"
                fill="none"
                stroke="currentColor"
                strokeWidth={1.8}
                className="h-4 w-4 shrink-0"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M10 3.5v9m0 0-3.25-3.25M10 12.5l3.25-3.25M4 15.5h12"
                />
              </svg>
              Download eBook PDF
            </Link>
            {canOrderHardcover && (
              <Link
                href={`/projects/${project.id}/order`}
                className="inline-flex items-center rounded-xl bg-cta px-4 py-2.5 text-sm font-medium text-white hover:bg-cta-hover transition-colors"
              >
                {hardcoverCtaLabel}
              </Link>
            )}
          </div>
        )}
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

      {beats.length > 0 && (
        <section className="mt-12 rounded-2xl border border-stone-200 bg-cream p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-6">
          <div className="space-y-1.5 max-w-xl">
            <h2 className="text-xl font-bold text-ink">
              Happy with your storybook?
            </h2>
            <p className="text-sm text-stone-600 leading-relaxed">
              {canOrderHardcover ? (
                !isReorder && ebookPaidCents > 0 ? (
                  <>
                    Download your side-by-side eBook PDF right away, or print a
                    glossy hardcover for{" "}
                    <strong className="font-semibold text-ink">
                      {formatPrice(singleCopyPricing.totalCents)}
                    </strong>{" "}
                    (includes {formatPrice(HARDCOVER_SHIPPING_CENTS)} shipping;
                    your {formatPrice(ebookPaidCents)} eBook fee is credited
                    toward the {formatPrice(STORYBOOK_PRICE_CENTS)} hardcover).
                    Bundle 2 for {formatPrice(TWO_COPY_BUNDLE_CENTS)} or 3 for{" "}
                    {formatPrice(THREE_COPY_BUNDLE_CENTS)} with free shipping.
                  </>
                ) : (
                  <>
                    Download your side-by-side eBook PDF right away, or order
                    glossy 8.5&quot; × 8.5&quot; hardcover copies starting at{" "}
                    {formatPrice(STORYBOOK_PRICE_CENTS)} +{" "}
                    {formatPrice(HARDCOVER_SHIPPING_CENTS)} shipping — or bundle
                    2 for {formatPrice(TWO_COPY_BUNDLE_CENTS)} / 3 for{" "}
                    {formatPrice(THREE_COPY_BUNDLE_CENTS)} with free shipping.
                  </>
                )
              ) : (
                "Download your latest side-by-side eBook PDF anytime, including all of your edits and cover art."
              )}
            </p>
          </div>

          <div className="flex flex-col sm:flex-row gap-3 shrink-0">
            <Link
              href={`/projects/${project.id}/order?download=1`}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-stone-300 bg-paper px-5 py-3 text-sm font-semibold text-ink hover:border-brand-400 hover:bg-brand-50 transition-colors"
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 20 20"
                fill="none"
                stroke="currentColor"
                strokeWidth={1.8}
                className="h-4 w-4 shrink-0"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M10 3.5v9m0 0-3.25-3.25M10 12.5l3.25-3.25M4 15.5h12"
                />
              </svg>
              Download eBook PDF
            </Link>
            {canOrderHardcover && (
              <Link
                href={`/projects/${project.id}/order`}
                className="inline-flex items-center justify-center rounded-xl bg-cta px-5 py-3 text-sm font-semibold text-white hover:bg-cta-hover transition-colors"
              >
                {hardcoverCtaLabel}
              </Link>
            )}
          </div>
        </section>
      )}
    </main>
  );
}
