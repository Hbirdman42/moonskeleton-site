import { NextResponse } from "next/server";
import Stripe from "stripe";
import {
  calculatePrintifyStandardShipping,
  getPrintifyAllProductsFresh,
  type PrintifyLineItemInput,
} from "@/lib/printify";

interface CheckoutItemRequest {
  productId?: string;
  productHandle?: string;
  variantId: string;
  quantity: number;
}

const ALLOWED_COUNTRIES: Stripe.Checkout.SessionCreateParams.ShippingAddressCollection.AllowedCountry[] =
  [
    "US",
    "CA",
    "GB",
    "AU",
    "NZ",
    "DE",
    "FR",
    "NL",
    "ES",
    "IT",
    "IE",
    "SE",
    "NO",
    "DK",
    "FI",
    "BE",
    "AT",
    "CH",
    "PT",
    "JP",
  ];

const DEFAULT_SITE_ORIGIN = "https://www.moonskeleton.com";

function getAllowedOrigins(): Set<string> {
  const allowed = new Set<string>([
    "https://www.moonskeleton.com",
    "https://moonskeleton.com",
  ]);
  for (const host of [process.env.VERCEL_URL, process.env.VERCEL_BRANCH_URL]) {
    if (host) {
      allowed.add(
        `https://${host.replace(/^https?:\/\//, "").replace(/\/+$/, "")}`
      );
    }
  }
  return allowed;
}

function getSiteOrigin(request: Request): string {
  if (process.env.NEXT_PUBLIC_SITE_URL) {
    return process.env.NEXT_PUBLIC_SITE_URL.replace(/\/+$/, "");
  }
  const originHeader = request.headers.get("origin");
  if (originHeader) {
    try {
      const parsed = new URL(originHeader);
      const normalized = parsed.origin;
      if (getAllowedOrigins().has(normalized)) {
        return normalized;
      }
      if (
        process.env.NODE_ENV !== "production" &&
        (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1") &&
        (parsed.protocol === "http:" || parsed.protocol === "https:")
      ) {
        return normalized;
      }
    } catch {
      // ignore malformed origin header
    }
  }
  return DEFAULT_SITE_ORIGIN;
}

function toAbsoluteUrl(url: string | null | undefined, origin: string): string | null {
  if (!url) return null;
  if (/^https?:\/\//.test(url)) return url;
  if (url.startsWith("/")) return `${origin}${url}`;
  return null;
}

function packPrintifyMetadata(
  items: PrintifyLineItemInput[]
): Record<string, string> {
  const compact = items.map((i) => ({
    p: i.product_id,
    v: i.variant_id,
    q: i.quantity,
  }));
  const metadata: Record<string, string> = {};
  const chunkSize = 8;
  for (let i = 0; i < compact.length; i += chunkSize) {
    const chunkIdx = Math.floor(i / chunkSize);
    metadata[`printify_items_${chunkIdx}`] = JSON.stringify(
      compact.slice(i, i + chunkSize)
    );
  }
  metadata.printify_chunks = String(Math.ceil(compact.length / chunkSize));
  return metadata;
}

export async function POST(request: Request) {
  const stripeSecret = process.env.STRIPE_SECRET_KEY;
  if (!stripeSecret) {
    return NextResponse.json(
      { error: "Stripe checkout is not configured yet." },
      { status: 503 }
    );
  }

  let body: { items?: CheckoutItemRequest[]; source?: "cart" | "buy_now" };
  try {
    body = (await request.json()) as {
      items?: CheckoutItemRequest[];
      source?: "cart" | "buy_now";
    };
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const checkoutSource = body.source === "buy_now" ? "buy_now" : "cart";

  const requestedItems = body.items;
  if (!Array.isArray(requestedItems) || requestedItems.length === 0) {
    return NextResponse.json({ error: "Your cart is empty." }, { status: 400 });
  }
  if (requestedItems.length > 25) {
    return NextResponse.json(
      { error: "Too many items in cart." },
      { status: 400 }
    );
  }

  const products = await getPrintifyAllProductsFresh();
  const origin = getSiteOrigin(request);

  const lineItems: Stripe.Checkout.SessionCreateParams.LineItem[] = [];
  const printifyItems: PrintifyLineItemInput[] = [];
  let totalQuantity = 0;

  for (const reqItem of requestedItems) {
    const qty = Number(reqItem.quantity);
    if (!Number.isInteger(qty) || qty < 1 || qty > 50) {
      return NextResponse.json(
        { error: "Invalid item quantity." },
        { status: 400 }
      );
    }

    const product = products.find(
      (p) =>
        (reqItem.productId && p.id === reqItem.productId) ||
        (reqItem.productHandle && p.handle === reqItem.productHandle)
    );
    if (!product) {
      return NextResponse.json(
        { error: "One or more items in your cart are no longer available." },
        { status: 400 }
      );
    }

    const variant = product.variants.edges.find(
      (e) => e.node.id === String(reqItem.variantId)
    )?.node;
    if (!variant || !variant.availableForSale) {
      return NextResponse.json(
        { error: `${product.title} is currently unavailable in that option.` },
        { status: 400 }
      );
    }

    const numericVariantId = Number(variant.id);
    if (!Number.isInteger(numericVariantId)) {
      return NextResponse.json(
        { error: "Invalid product variant." },
        { status: 400 }
      );
    }

    const unitAmount = Math.round(parseFloat(variant.price.amount) * 100);
    if (!Number.isFinite(unitAmount) || unitAmount <= 0) {
      return NextResponse.json(
        { error: "Invalid product price." },
        { status: 400 }
      );
    }

    const variantLabel = variant.selectedOptions
      .map((o) => o.value)
      .join(" / ");
    const primaryImg = toAbsoluteUrl(
      product.images.edges[0]?.node.url ?? variant.image?.url,
      origin
    );

    lineItems.push({
      quantity: qty,
      price_data: {
        currency: "usd",
        unit_amount: unitAmount,
        product_data: {
          name: product.title,
          description: variantLabel || undefined,
          images: primaryImg ? [primaryImg] : undefined,
        },
      },
    });

    printifyItems.push({
      product_id: product.id,
      variant_id: numericVariantId,
      quantity: qty,
    });
    totalQuantity += qty;
  }

  // Query Printify's real standard shipping quote; fall back to flat rate if unavailable.
  const quotedShipping = await calculatePrintifyStandardShipping(printifyItems);
  const shippingCents =
    quotedShipping !== null && quotedShipping >= 0
      ? quotedShipping
      : 499 + Math.max(0, totalQuantity - 1) * 200;

  const stripe = new Stripe(stripeSecret);

  const session = await stripe.checkout.sessions.create({
    mode: "payment",
    line_items: lineItems,
    allow_promotion_codes: true,
    shipping_address_collection: {
      allowed_countries: ALLOWED_COUNTRIES,
    },
    shipping_options: [
      {
        shipping_rate_data: {
          type: "fixed_amount",
          fixed_amount: {
            amount: shippingCents,
            currency: "usd",
          },
          display_name: "Standard Shipping",
          delivery_estimate: {
            minimum: { unit: "business_day", value: 5 },
            maximum: { unit: "business_day", value: 10 },
          },
        },
      },
    ],
    phone_number_collection: { enabled: true },
    metadata: packPrintifyMetadata(printifyItems),
    success_url: `${origin}/checkout/success?session_id={CHECKOUT_SESSION_ID}&source=${checkoutSource}`,
    cancel_url: `${origin}/cart`,
  });

  return NextResponse.json({ url: session.url });
}
