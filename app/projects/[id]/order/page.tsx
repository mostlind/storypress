import Link from "next/link";
import Image from "next/image";
import { notFound, redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase-server";
import EbookDownloadBanner from "@/components/EbookDownloadBanner";
import OrderForm from "@/components/OrderForm";
import { DEFAULT_SPINE_COLOR } from "@/lib/pdf";
import {
  HARDCOVER_SHIPPING_CENTS,
  STORYBOOK_PRICE_CENTS,
  THREE_COPY_BUNDLE_CENTS,
  TWO_COPY_BUNDLE_CENTS,
  formatPrice,
  getHardcoverPricing,
} from "@/lib/stripe";
import type { ShippingAddress, StoryBeat } from "@/types";

const HARDCOVER_PERKS = [
  '8.5" × 8.5" square hardcover with glossy custom wrap cover',
  "24 heavyweight full-color pages (12 illustrated spreads)",
  "Your custom title printed cleanly along the spine",
  "Printed by a professional bookbinder & shipped in 5–7 business days",
];

interface ExistingOrderRow {
  id: string;
  status: string;
  amount_cents: number;
  quantity?: number | null;
  shipping_address?: ShippingAddress | null;
  created_at: string;
}

export default async function ProjectOrderPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ download?: string }>;
}) {
  const { id } = await params;
  const { download } = await searchParams;
  const autoDownload = download === "1" || download === "true";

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

  // Only allow once the storybook is unlocked and finished generating
  const isAvailable =
    (project.ebook_unlocked || project.status !== "draft") &&
    !["draft", "generating", "generating_images", "failed"].includes(
      project.status,
    );

  if (!isAvailable) {
    redirect(`/projects/${project.id}`);
  }

  const [{ data: storybook }, { data: existingOrdersData }] = await Promise.all(
    [
      supabase
        .from("storybooks")
        .select("beats, cover_image_path, back_cover_image_path, spine_color")
        .eq("project_id", project.id)
        .single(),
      supabase
        .from("orders")
        .select("*")
        .eq("project_id", project.id)
        .in("status", [
          "paid",
          "submitted_to_printer",
          "printing",
          "shipped",
          "delivered",
        ])
        .order("created_at", { ascending: false }),
    ],
  );

  const beats: StoryBeat[] = storybook?.beats ?? [];
  const existingOrders: ExistingOrderRow[] =
    (existingOrdersData as ExistingOrderRow[] | null) ?? [];
  const hasPriorPaidOrder = existingOrders.length > 0;

  // Sign the front cover + first 3 beat illustrations for the visual keepsake preview
  const previewPaths = [
    storybook?.cover_image_path,
    ...beats.slice(0, 3).map((b) => b.image_path),
  ].filter(Boolean) as string[];

  const signedUrlMap = new Map<string, string>();
  if (previewPaths.length) {
    const { data: signedUrls } = await supabase.storage
      .from("storybooks")
      .createSignedUrls(previewPaths, 3600);
    signedUrls?.forEach((entry, i) => {
      if (entry.signedUrl) signedUrlMap.set(previewPaths[i], entry.signedUrl);
    });
  }

  const coverUrl = storybook?.cover_image_path
    ? (signedUrlMap.get(storybook.cover_image_path) ?? null)
    : null;
  const spineColor = storybook?.spine_color ?? DEFAULT_SPINE_COLOR;
  const spreadThumbs = beats
    .slice(0, 3)
    .map((b) => (b.image_path ? (signedUrlMap.get(b.image_path) ?? null) : null))
    .filter(Boolean) as string[];

  // $7.99 eBook credit applies once, on the first hardcover order
  const eligibleCreditCents = hasPriorPaidOrder
    ? 0
    : (project.ebook_paid_cents ?? 0);
  const singleCopyPricing = getHardcoverPricing({
    quantity: 1,
    ebookCreditCents: eligibleCreditCents,
  });

  return (
    <div className="min-h-screen bg-cream text-ink">
      <div className="max-w-5xl mx-auto px-6 py-10">
        {/* Top Navigation */}
        <div className="mb-8 flex items-center justify-between gap-4">
          <Link
            href={`/projects/${project.id}`}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-stone-600 hover:text-ink transition-colors"
          >
            <span aria-hidden="true">←</span> Back to edit storybook
          </Link>
          <Link
            href="/dashboard"
            className="text-sm text-stone-500 hover:text-ink"
          >
            My storybooks
          </Link>
        </div>

        {/* Immediate PDF Download Status / On-demand Button */}
        <EbookDownloadBanner
          projectId={project.id}
          projectTitle={project.title}
          autoDownload={autoDownload}
        />

        {/* Main 2-column Hardcover Keepsake Pitch + Checkout */}
        <div className="grid grid-cols-1 lg:grid-cols-[1.05fr_440px] gap-10 items-start">
          {/* Left column: Visual keepsake showcase */}
          <div className="space-y-7">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.2em] text-brand-600">
                {autoDownload
                  ? "Hold your story in your hands"
                  : hasPriorPaidOrder
                    ? "Order additional copies"
                    : "Printed hardcover edition"}
              </p>
              <h1 className="mt-2 text-3xl sm:text-4xl font-bold tracking-tight text-ink leading-tight">
                Turn{" "}
                <span className="font-serif italic font-normal text-brand-700">
                  {project.title}
                </span>{" "}
                into a real hardcover book
              </h1>
              <p className="mt-3 text-base text-stone-600 leading-relaxed">
                {eligibleCreditCents > 0 ? (
                  <>
                    Your{" "}
                    <strong className="font-semibold text-ink">
                      {formatPrice(eligibleCreditCents)} Digital Storybook fee
                      is already credited
                    </strong>{" "}
                    toward your print order — starting at{" "}
                    <strong className="font-semibold text-ink">
                      {formatPrice(singleCopyPricing.totalCents)}
                    </strong>{" "}
                    for 1 copy (including shipping), or bundle 2+ copies for{" "}
                    <strong className="font-semibold text-brand-700">
                      free shipping &amp; bundle savings
                    </strong>
                    .
                  </>
                ) : (
                  <>
                    Order glossy 8.5&quot; × 8.5&quot; hardcover copies starting
                    at{" "}
                    <strong className="font-semibold text-ink">
                      {formatPrice(STORYBOOK_PRICE_CENTS)}
                    </strong>{" "}
                    + {formatPrice(HARDCOVER_SHIPPING_CENTS)} shipping, or save
                    with{" "}
                    <strong className="font-semibold text-brand-700">
                      free shipping on 2+ copies
                    </strong>
                    .
                  </>
                )}
              </p>
            </div>

            {/* Physical Hardcover Book Mockup using the user's real cover & spine */}
            <div className="rounded-3xl border border-stone-200/90 bg-gradient-to-br from-[#f6f1e7] via-[#faf7f1] to-[#efe7d8] p-7 sm:p-10 shadow-inner">
              <div className="mx-auto max-w-[320px]">
                <div className="relative flex rounded-r-md rounded-l-[3px] shadow-[0_24px_45px_-16px_rgba(59,41,28,0.42),0_4px_12px_-2px_rgba(59,41,28,0.18)] overflow-hidden ring-1 ring-black/10">
                  {/* Spine edge */}
                  <div
                    className="relative w-6 sm:w-7 shrink-0 flex items-center justify-center overflow-hidden"
                    style={{ backgroundColor: spineColor }}
                  >
                    <div
                      aria-hidden="true"
                      className="absolute inset-y-0 right-0 w-1.5 bg-gradient-to-l from-black/30 to-transparent"
                    />
                    <div
                      aria-hidden="true"
                      className="absolute inset-y-0 left-0 w-1 bg-gradient-to-r from-white/25 to-transparent"
                    />
                    <span
                      className="relative font-serif italic text-[9px] tracking-wide text-[#faf6ee]/95 whitespace-nowrap"
                      style={{
                        writingMode: "vertical-rl",
                        textOrientation: "mixed",
                      }}
                    >
                      {project.title}
                    </span>
                  </div>

                  {/* Front cover */}
                  <div className="relative flex-1 aspect-square bg-[#faf6ee] overflow-hidden">
                    {coverUrl ? (
                      <Image
                        src={coverUrl}
                        alt={`Front cover of ${project.title}`}
                        fill
                        className="object-cover"
                        unoptimized
                      />
                    ) : (
                      <div className="absolute inset-0 flex items-center justify-center bg-[#faf6ee]" />
                    )}

                    {/* Hinge crease shadow */}
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-y-0 left-0 w-3 bg-gradient-to-r from-black/20 via-black/5 to-transparent"
                    />
                    {/* Glossy sheen */}
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 bg-gradient-to-tr from-transparent via-white/5 to-white/20"
                    />

                    {/* Title plaque matching BookCoverEditor & PDF */}
                    <div className="absolute top-5 inset-x-4 flex justify-center pointer-events-none">
                      <div className="bg-[#faf6ee]/92 px-3.5 py-2 rounded shadow-sm text-center max-w-[92%]">
                        <p className="font-serif italic text-sm sm:text-base leading-snug text-ink">
                          {project.title}
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* Subtle paper page edge on the right */}
                  <div
                    aria-hidden="true"
                    className="w-1.5 shrink-0 bg-gradient-to-r from-stone-200 via-[#fbf9f5] to-stone-300 border-l border-stone-300/60"
                  />
                </div>
              </div>

              {/* Tiny real spread strip */}
              {spreadThumbs.length > 0 && (
                <div className="mt-7 flex items-center justify-center gap-2.5">
                  {spreadThumbs.map((url, idx) => (
                    <div
                      key={idx}
                      className="relative h-12 w-24 rounded-md overflow-hidden border border-stone-300/80 shadow-sm bg-[#faf8f5] grid grid-cols-2"
                    >
                      <div className="flex flex-col justify-center gap-1 px-2 border-r border-stone-200/80">
                        <div className="h-1 w-full rounded bg-stone-300/80" />
                        <div className="h-1 w-4/5 rounded bg-stone-300/70" />
                        <div className="h-1 w-3/5 rounded bg-stone-300/60" />
                      </div>
                      <div className="relative h-full w-full">
                        <Image
                          src={url}
                          alt={`Storybook illustration preview ${idx + 1}`}
                          fill
                          className="object-cover"
                          unoptimized
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Specs & bundle savings summary */}
            <div className="rounded-2xl border border-stone-200 bg-paper p-6 space-y-5">
              <ul className="space-y-2.5 text-sm text-stone-700">
                {HARDCOVER_PERKS.map((perk) => (
                  <li key={perk} className="flex items-start gap-2.5">
                    <svg
                      aria-hidden="true"
                      viewBox="0 0 20 20"
                      className="mt-0.5 h-4 w-4 shrink-0 text-brand-600"
                      fill="currentColor"
                    >
                      <path
                        fillRule="evenodd"
                        d="M16.7 5.3a1 1 0 0 1 0 1.4l-7.5 7.5a1 1 0 0 1-1.4 0L3.3 9.7a1 1 0 1 1 1.4-1.4l3.8 3.79 6.8-6.8a1 1 0 0 1 1.4 0Z"
                        clipRule="evenodd"
                      />
                    </svg>
                    <span>{perk}</span>
                  </li>
                ))}
              </ul>

              <div className="border-t border-stone-100 pt-4 space-y-2 text-sm">
                <p className="text-xs font-semibold uppercase tracking-wider text-brand-700">
                  Gift bundles · Free shipping on 2+ copies
                </p>
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="rounded-xl bg-cream border border-stone-200/70 px-2.5 py-2">
                    <p className="text-xs text-stone-500">1 copy</p>
                    <p className="text-sm font-bold text-ink">
                      {formatPrice(STORYBOOK_PRICE_CENTS)}
                    </p>
                    <p className="text-[11px] text-stone-500">
                      +{formatPrice(HARDCOVER_SHIPPING_CENTS)} ship
                    </p>
                  </div>
                  <div className="rounded-xl bg-brand-50/70 border border-brand-200 px-2.5 py-2">
                    <p className="text-xs font-medium text-brand-700">
                      2 copies
                    </p>
                    <p className="text-sm font-bold text-ink">
                      {formatPrice(TWO_COPY_BUNDLE_CENTS)}
                    </p>
                    <p className="text-[11px] font-medium text-brand-700">
                      Free shipping
                    </p>
                  </div>
                  <div className="rounded-xl bg-cream border border-stone-200/70 px-2.5 py-2">
                    <p className="text-xs text-stone-500">3 copies</p>
                    <p className="text-sm font-bold text-ink">
                      {formatPrice(THREE_COPY_BUNDLE_CENTS)}
                    </p>
                    <p className="text-[11px] font-medium text-brand-700">
                      Free shipping
                    </p>
                  </div>
                </div>
              </div>
            </div>

            {/* Existing orders list (if user already placed one or more orders) */}
            {existingOrders.length > 0 && (
              <div className="rounded-2xl border border-brand-200 bg-paper p-6 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-bold text-ink">
                    Your placed{" "}
                    {existingOrders.length === 1 ? "order" : "orders"}
                  </h2>
                  <span className="inline-flex items-center rounded-full bg-brand-50 border border-brand-200 px-2.5 py-0.5 text-xs font-semibold text-brand-700">
                    {existingOrders.length}{" "}
                    {existingOrders.length === 1 ? "order" : "orders"}
                  </span>
                </div>
                <div className="space-y-3">
                  {existingOrders.map((ord) => {
                    const qty = ord.quantity ?? 1;
                    return (
                      <div
                        key={ord.id}
                        className="rounded-xl bg-cream border border-stone-200/80 p-3.5 text-xs text-stone-600 space-y-1"
                      >
                        <div className="flex items-center justify-between font-semibold text-ink">
                          <span>
                            {qty} {qty === 1 ? "Hardcover" : "Hardcovers"} ·{" "}
                            {formatPrice(ord.amount_cents)}
                          </span>
                          <span className="capitalize text-brand-700">
                            {ord.status.replace(/_/g, " ")}
                          </span>
                        </div>
                        {ord.shipping_address && (
                          <p>
                            {ord.shipping_address.name} —{" "}
                            {ord.shipping_address.line1}
                            {ord.shipping_address.line2
                              ? `, ${ord.shipping_address.line2}`
                              : ""}
                            , {ord.shipping_address.city},{" "}
                            {ord.shipping_address.state}{" "}
                            {ord.shipping_address.postal_code}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Right column: Bundle selector, Shipping & Stripe Checkout */}
          <aside className="rounded-2xl border border-stone-200 bg-paper p-6 sm:p-7 shadow-sm lg:sticky lg:top-8">
            <h2 className="text-xl font-bold text-ink mb-1">
              {hasPriorPaidOrder
                ? "Order more copies"
                : "Order your hardcover"}
            </h2>
            <p className="text-sm text-stone-500 mb-5">
              {hasPriorPaidOrder
                ? "Send extra copies to family, friends, or anyone in the story."
                : "Pick your bundle and enter your shipping address."}
            </p>
            <OrderForm
              projectId={project.id}
              ebookPaidCents={eligibleCreditCents}
              initialEmail={project.contact_email ?? user.email ?? ""}
              isReorder={hasPriorPaidOrder}
            />
          </aside>
        </div>
      </div>
    </div>
  );
}
