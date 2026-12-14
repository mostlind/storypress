export const dynamic = "force-dynamic";
import { NextRequest, NextResponse } from "next/server";
import {
  createSupabaseServerClient,
  createSupabaseServiceClient,
} from "@/lib/supabase-server";
import {
  createPaymentIntent,
  getHardcoverPricing,
  MAX_ORDER_QUANTITY,
} from "@/lib/stripe";
import { z } from "zod";

const ORDERABLE_PROJECT_STATUSES = new Set([
  "ready",
  "ordered",
  "printing",
  "shipped",
]);

const PAID_ORDER_STATUSES = [
  "paid",
  "submitted_to_printer",
  "printing",
  "shipped",
  "delivered",
];

const CreateOrderSchema = z.object({
  projectId: z.string().uuid(),
  quantity: z.coerce
    .number()
    .int("Quantity must be a whole number.")
    .min(1, "Select at least 1 copy.")
    .max(MAX_ORDER_QUANTITY, `Maximum ${MAX_ORDER_QUANTITY} copies per order.`)
    .default(1),
  email: z.string().trim().email("Please enter a valid email address."),
  shippingAddress: z
    .object({
      name: z.string().trim().min(1, "Recipient name is required."),
      phone: z.string().trim().min(7, "Please enter a valid phone number."),
      line1: z.string().trim().min(1, "Street address is required."),
      line2: z.string().trim().optional(),
      city: z.string().trim().min(1, "City is required."),
      state: z.string().trim().min(1, "State is required."),
      postal_code: z.string().trim().min(3, "Postal code is required."),
      country: z
        .string()
        .trim()
        .toUpperCase()
        .length(2, "Country must be a 2-letter code."),
    })
    .superRefine((addr, ctx) => {
      if (addr.country === "US" && !/^[A-Za-z]{2}$/.test(addr.state)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["state"],
          message: "Use a 2-letter US state code (e.g. CO, CA, NY).",
        });
      }
    }),
});

export async function POST(req: NextRequest) {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json();
  const parsed = CreateOrderSchema.safeParse(body);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0]?.message ?? "Invalid order details.";
    return NextResponse.json({ error: firstIssue }, { status: 400 });
  }

  const {
    projectId,
    quantity,
    email,
    shippingAddress: rawAddress,
  } = parsed.data;
  const shippingAddress = {
    ...rawAddress,
    state:
      rawAddress.country === "US"
        ? rawAddress.state.toUpperCase()
        : rawAddress.state,
  };

  // Verify project is ready (or already ordered for reorders) and owned by the caller
  const { data: project } = await supabase
    .from("projects")
    .select("id, title, status, ebook_paid_cents")
    .eq("id", projectId)
    .eq("user_id", user.id)
    .single();

  if (!project)
    return NextResponse.json({ error: "Project not found" }, { status: 404 });
  if (!ORDERABLE_PROJECT_STATUSES.has(project.status)) {
    return NextResponse.json(
      { error: "Storybook is not ready yet" },
      { status: 409 },
    );
  }

  // Get storybook
  const { data: storybook } = await supabase
    .from("storybooks")
    .select("id")
    .eq("project_id", projectId)
    .eq("status", "ready")
    .single();

  if (!storybook)
    return NextResponse.json({ error: "Storybook not found" }, { status: 404 });

  // Apply the $7.99 Digital Storybook credit once, on the first paid hardcover order
  const service = createSupabaseServiceClient();
  const { data: priorPaidOrder } = await service
    .from("orders")
    .select("id")
    .eq("project_id", projectId)
    .in("status", PAID_ORDER_STATUSES)
    .limit(1)
    .maybeSingle();

  const eligibleEbookCreditCents = priorPaidOrder
    ? 0
    : (project.ebook_paid_cents ?? 0);

  const pricing = getHardcoverPricing({
    quantity,
    ebookCreditCents: eligibleEbookCreditCents,
  });

  // Create order record via service role (orders table is read-only for clients)
  const { data: order, error: insertError } = await service
    .from("orders")
    .insert({
      project_id: projectId,
      storybook_id: storybook.id,
      user_id: user.id,
      contact_email: email,
      status: "pending",
      shipping_address: shippingAddress,
      quantity: pricing.quantity,
      shipping_cents: pricing.shippingCents,
      amount_cents: pricing.totalCents,
    })
    .select()
    .single();

  if (insertError || !order) {
    console.error("[orders] Failed to create order:", insertError);
    return NextResponse.json(
      { error: "Failed to create order" },
      { status: 500 },
    );
  }

  // Create Stripe payment intent
  const paymentIntent = await createPaymentIntent(
    order.id,
    pricing.totalCents,
    {
      quantity: pricing.quantity,
      shippingCents: pricing.shippingCents,
      title: project.title,
      email,
    },
  );

  await service
    .from("orders")
    .update({ stripe_payment_intent_id: paymentIntent.id })
    .eq("id", order.id);

  return NextResponse.json({
    orderId: order.id,
    clientSecret: paymentIntent.client_secret,
    amountCents: pricing.totalCents,
    quantity: pricing.quantity,
    shippingCents: pricing.shippingCents,
    subtotalCents: pricing.subtotalCents,
    ebookCreditCents: pricing.ebookCreditCents,
  });
}
