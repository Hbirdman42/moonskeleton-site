import { NextResponse } from "next/server";
import Stripe from "stripe";
import {
  submitPrintifyOrder,
  type PrintifyLineItemInput,
} from "@/lib/printify";

function unpackPrintifyMetadata(
  metadata: Stripe.Metadata | null
): PrintifyLineItemInput[] {
  if (!metadata) return [];
  const chunks = Number(metadata.printify_chunks || "0");
  const items: PrintifyLineItemInput[] = [];
  for (let i = 0; i < chunks; i++) {
    const raw = metadata[`printify_items_${i}`];
    if (!raw) continue;
    const parsed = JSON.parse(raw) as Array<{
      p: string;
      v: number;
      q: number;
    }>;
    for (const entry of parsed) {
      items.push({
        product_id: entry.p,
        variant_id: entry.v,
        quantity: entry.q,
      });
    }
  }
  return items;
}

function splitName(fullName: string): { first: string; last: string } {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { first: "Customer", last: "-" };
  if (parts.length === 1) return { first: parts[0], last: "-" };
  return { first: parts[0], last: parts.slice(1).join(" ") };
}

export async function POST(request: Request) {
  const stripeSecret = process.env.STRIPE_SECRET_KEY;
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!stripeSecret || !webhookSecret) {
    return NextResponse.json(
      { error: "Webhook not configured" },
      { status: 503 }
    );
  }

  const signature = request.headers.get("stripe-signature");
  if (!signature) {
    return NextResponse.json({ error: "Missing signature" }, { status: 400 });
  }

  const rawBody = await request.text();
  const stripe = new Stripe(stripeSecret);

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(rawBody, signature, webhookSecret);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Invalid signature";
    return NextResponse.json({ error: message }, { status: 400 });
  }

  if (
    event.type === "checkout.session.completed" ||
    event.type === "checkout.session.async_payment_succeeded"
  ) {
    const session = event.data.object as Stripe.Checkout.Session;
    if (session.payment_status !== "paid") {
      return NextResponse.json({ received: true, skipped: "unpaid" });
    }

    const lineItems = unpackPrintifyMetadata(session.metadata);
    if (lineItems.length === 0) {
      return NextResponse.json({ received: true, skipped: "no_items" });
    }

    const shipping = session.collected_information?.shipping_details;
    const address = shipping?.address ?? session.customer_details?.address;
    const name =
      shipping?.name || session.customer_details?.name || "Customer";
    const email = session.customer_details?.email || "";
    const phone = session.customer_details?.phone || "";

    if (!address || !address.line1 || !address.city || !address.country) {
      console.error("Missing shipping address on Stripe session", session.id);
      return NextResponse.json(
        { error: "Missing shipping address" },
        { status: 400 }
      );
    }

    const { first, last } = splitName(name);

    const result = await submitPrintifyOrder({
      externalId: session.id,
      label: `MoonSkeleton #${session.id.slice(-8).toUpperCase()}`,
      lineItems,
      addressTo: {
        first_name: first,
        last_name: last,
        email,
        phone,
        country: address.country,
        region: address.state || "",
        address1: address.line1,
        address2: address.line2 || "",
        city: address.city,
        zip: address.postal_code || "",
      },
    });

    return NextResponse.json({
      received: true,
      printifyOrderId: result.id ?? null,
      alreadyExists: result.alreadyExists ?? false,
    });
  }

  return NextResponse.json({ received: true });
}
