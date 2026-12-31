import { unstable_cache } from "next/cache";
import type { ShopifyCollection, ShopifyProduct } from "./shopify";
import shopifyCatalog from "./shopify-catalog.json";

const PRINTIFY_API_BASE = "https://api.printify.com/v1";

interface ShopifyCatalogCollection {
  handle: string;
  title: string;
  description: string;
  image: string | null;
  products: string[];
}

interface ShopifyCatalogProduct {
  handle: string;
  title: string;
  images: string[];
}

interface ShopifyCatalog {
  collections: ShopifyCatalogCollection[];
  products: Record<string, ShopifyCatalogProduct>;
}

const CATALOG = shopifyCatalog as ShopifyCatalog;

interface PrintifyOptionValue {
  id: number;
  title: string;
}

interface PrintifyOption {
  name: string;
  type: string;
  values: PrintifyOptionValue[];
}

interface PrintifyVariant {
  id: number;
  sku: string;
  price: number; // cents
  title: string;
  is_enabled: boolean;
  is_available: boolean;
  options: number[];
}

interface PrintifyImage {
  src: string;
  variant_ids: number[];
  position: string;
  is_default: boolean;
  is_selected_for_publishing?: boolean;
}

interface PrintifyProduct {
  id: string;
  title: string;
  description: string;
  tags: string[];
  options: PrintifyOption[];
  variants: PrintifyVariant[];
  images: PrintifyImage[];
  visible?: boolean;
  is_deleted?: boolean;
  external?: {
    id?: string;
    handle?: string;
  } | null;
}

interface PrintifyProductsResponse {
  current_page: number;
  last_page: number;
  data: PrintifyProduct[];
}

export function getPrintifyConfig() {
  return {
    token: process.env.PRINTIFY_API_TOKEN || "",
    shopId: process.env.PRINTIFY_SHOP_ID || "",
  };
}

export function isPrintifyConfigured(): boolean {
  const { token, shopId } = getPrintifyConfig();
  return Boolean(token && shopId);
}

export function getPrintifyPopupBaseUrl(): string {
  return (
    process.env.NEXT_PUBLIC_PRINTIFY_POPUP_URL ||
    "https://moonskeleton.printify.me"
  ).replace(/\/+$/, "");
}

function slugify(title: string): string {
  return title
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function stripHtml(html: string): string {
  return html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}

function centsToAmount(cents: number): string {
  return (cents / 100).toFixed(2);
}

async function fetchAllPrintifyRawProducts(): Promise<PrintifyProduct[]> {
  const { token, shopId } = getPrintifyConfig();
  if (!token || !shopId) return [];

  const all: PrintifyProduct[] = [];
  let page = 1;
  let lastPage = 1;

  while (page <= lastPage) {
    const res = await fetch(
      `${PRINTIFY_API_BASE}/shops/${shopId}/products.json?limit=50&page=${page}`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
          "User-Agent": "moonskeleton-site",
        },
        cache: "no-store",
      }
    );

    if (!res.ok) {
      throw new Error(`Printify API error: ${res.status}`);
    }

    const json = (await res.json()) as PrintifyProductsResponse;
    all.push(...(json.data || []));
    lastPage = json.last_page || 1;
    page += 1;
  }

  return all;
}

function isActivePrintifyProduct(p: PrintifyProduct, slug: string): boolean {
  if (p.is_deleted) return false;
  // Include all curated MoonSkeleton catalog products as well as any newly published Pop-Up products.
  if (CATALOG.products[slug]) return true;
  if (p.visible === false) return false;
  const handle = p.external?.handle || "";
  return handle.includes("printify.me/");
}

function mapPrintifyProduct(
  p: PrintifyProduct,
  handle: string
): ShopifyProduct | null {
  const enabledVariants = (p.variants || []).filter((v) => v.is_enabled);
  if (enabledVariants.length === 0) return null;

  const catalogOverride = CATALOG.products[handle];
  const cleanTitle = catalogOverride?.title || p.title.trim();

  const usedOptionValueIds = new Set<number>();
  for (const v of enabledVariants) {
    for (const id of v.options || []) {
      usedOptionValueIds.add(id);
    }
  }

  const valueIdToOption = new Map<number, { name: string; value: string }>();
  const options: Array<{ name: string; values: string[] }> = [];

  for (const opt of p.options || []) {
    const values: string[] = [];
    for (const val of opt.values || []) {
      if (usedOptionValueIds.has(val.id)) {
        valueIdToOption.set(val.id, { name: opt.name, value: val.title });
        if (!values.includes(val.title)) {
          values.push(val.title);
        }
      }
    }
    if (values.length > 0) {
      options.push({ name: opt.name, values });
    }
  }

  // Prefer custom lifestyle mockups (CloudFront) and default/selected mockups from Printify.
  const sortedRawImages = [...(p.images || [])].sort((a, b) => {
    const aCustom = a.src?.includes("cloudfront.net") ? 4 : 0;
    const bCustom = b.src?.includes("cloudfront.net") ? 4 : 0;
    const aScore =
      aCustom +
      (a.is_default ? 2 : 0) +
      (a.is_selected_for_publishing ? 1 : 0);
    const bScore =
      bCustom +
      (b.is_default ? 2 : 0) +
      (b.is_selected_for_publishing ? 1 : 0);
    return bScore - aScore;
  });

  const seenUrls = new Set<string>();
  const imageNodes: Array<{
    url: string;
    altText: string | null;
    width: number;
    height: number;
  }> = [];

  // Put saved MoonSkeleton lifestyle mockups first so product cards and galleries
  // keep their original look.
  if (catalogOverride?.images?.length) {
    for (const localUrl of catalogOverride.images) {
      if (seenUrls.has(localUrl)) continue;
      seenUrls.add(localUrl);
      imageNodes.push({
        url: localUrl,
        altText: cleanTitle,
        width: 1024,
        height: 1024,
      });
    }
  }

  // Append Printify variant mockups (used when switching color options).
  for (const img of sortedRawImages) {
    if (!img.src || seenUrls.has(img.src)) continue;
    seenUrls.add(img.src);
    imageNodes.push({
      url: img.src,
      altText: cleanTitle,
      width: 1024,
      height: 1024,
    });
  }

  const prices = enabledVariants.map((v) => v.price);
  const minPrice = Math.min(...prices);
  const maxPrice = Math.max(...prices);

  const variantEdges = enabledVariants.map((v) => {
    const matchedImage = sortedRawImages.find(
      (img) => img.variant_ids && img.variant_ids.includes(v.id)
    );
    const selectedOptions = (v.options || [])
      .map((id) => valueIdToOption.get(id))
      .filter((o): o is { name: string; value: string } => Boolean(o));

    return {
      node: {
        id: String(v.id),
        title: v.title,
        availableForSale: v.is_available !== false,
        price: { amount: centsToAmount(v.price), currencyCode: "USD" },
        selectedOptions,
        image: matchedImage
          ? {
              url: matchedImage.src,
              altText: `${cleanTitle} - ${v.title}`,
              width: 1024,
              height: 1024,
            }
          : imageNodes[0] ?? null,
      },
    };
  });

  const descriptionHtml = p.description || "";
  const description = stripHtml(descriptionHtml);
  const buyUrl = p.external?.handle || getPrintifyPopupBaseUrl();

  return {
    id: p.id,
    title: cleanTitle,
    handle,
    description,
    descriptionHtml,
    buyUrl,
    priceRange: {
      minVariantPrice: { amount: centsToAmount(minPrice), currencyCode: "USD" },
      maxVariantPrice: { amount: centsToAmount(maxPrice), currencyCode: "USD" },
    },
    images: {
      edges: imageNodes.map((node) => ({ node })),
    },
    variants: {
      edges: variantEdges,
    },
    options,
  };
}

interface TaggedProduct {
  product: ShopifyProduct;
  searchText: string;
}

async function fetchMappedPrintifyProducts(): Promise<TaggedProduct[]> {
  const raw = await fetchAllPrintifyRawProducts();

  const usedHandles = new Set<string>();
  const results: TaggedProduct[] = [];

  for (const p of raw) {
    const baseSlug = slugify(p.title) || p.id;
    if (!isActivePrintifyProduct(p, baseSlug)) continue;

    let handle = baseSlug;
    if (usedHandles.has(handle)) {
      handle = `${handle}-${p.id.slice(-4)}`;
    }
    usedHandles.add(handle);

    const mapped = mapPrintifyProduct(p, handle);
    if (!mapped) continue;

    const searchText = `${p.title} ${(p.tags || []).join(" ")}`.toLowerCase();
    results.push({ product: mapped, searchText });
  }

  return results;
}

const getMappedPrintifyProducts = unstable_cache(
  fetchMappedPrintifyProducts,
  ["printify-mapped-products-v2"],
  { revalidate: 120 }
);

const BLANKET_RE = /\b(blanket|throw)\b/i;
const GIZZ_RE =
  /(gizz|kglw|lizard\s*wizard|rattlesnake|nonagon|gila\s*monster|fig\s*wasp|rats\s*nest|road\s*train|\bstu\b|sea\s*w[ti]+ch|ate\s*the\s*wrong)/i;

export async function getPrintifyAllProducts(): Promise<ShopifyProduct[]> {
  const items = await getMappedPrintifyProducts();
  return items.map((i) => i.product);
}

export async function getPrintifyAllProductsFresh(): Promise<ShopifyProduct[]> {
  const items = await fetchMappedPrintifyProducts();
  return items.map((i) => i.product);
}

export async function getPrintifyProductByHandle(
  handle: string
): Promise<ShopifyProduct | null> {
  const items = await getMappedPrintifyProducts();
  return items.find((i) => i.product.handle === handle)?.product ?? null;
}

export async function getPrintifyCollections(): Promise<ShopifyCollection[]> {
  const items = await getMappedPrintifyProducts();
  const byHandle = new Map(items.map((i) => [i.product.handle, i]));
  const curatedHandles = new Set(
    CATALOG.collections.flatMap((c) => c.products)
  );

  // Any newly added Printify products not in the curated Shopify catalog are
  // auto-assigned into the matching collection so new products show up automatically.
  const extraItems = items.filter((i) => !curatedHandles.has(i.product.handle));

  return CATALOG.collections.map((col) => {
    const products: ShopifyProduct[] = [];
    for (const h of col.products) {
      const found = byHandle.get(h);
      if (found) products.push(found.product);
    }

    for (const extra of extraItems) {
      if (col.handle === "big-ass-blankets" && BLANKET_RE.test(extra.searchText)) {
        products.push(extra.product);
      } else if (
        col.handle === "gizz-gear" &&
        GIZZ_RE.test(extra.searchText) &&
        !BLANKET_RE.test(extra.searchText)
      ) {
        products.push(extra.product);
      } else if (
        col.handle === "moon-skeleton-original-designs" &&
        !GIZZ_RE.test(extra.searchText) &&
        !BLANKET_RE.test(extra.searchText)
      ) {
        products.push(extra.product);
      }
    }

    const image = col.image
      ? {
          url: col.image,
          altText: col.title,
          width: 1024,
          height: 1024,
        }
      : products[0]?.images.edges[0]?.node ?? null;

    return {
      id: `printify-collection-${col.handle}`,
      title: col.title,
      handle: col.handle,
      description: col.description,
      image,
      products: {
        edges: products.map((node) => ({ node })),
      },
    };
  });
}

const COLLECTION_HANDLE_ALIASES: Record<string, string> = {
  "moon-skeleton-originals": "moon-skeleton-original-designs",
};

export async function getPrintifyCollectionByHandle(
  handle: string
): Promise<ShopifyCollection | null> {
  const canonicalHandle = COLLECTION_HANDLE_ALIASES[handle] ?? handle;
  const collections = await getPrintifyCollections();
  return collections.find((c) => c.handle === canonicalHandle) ?? null;
}

export interface PrintifyLineItemInput {
  product_id: string;
  variant_id: number;
  quantity: number;
}

export interface PrintifyAddressTo {
  first_name: string;
  last_name: string;
  email: string;
  phone?: string;
  country: string;
  region?: string;
  address1: string;
  address2?: string;
  city: string;
  zip: string;
}

export async function calculatePrintifyStandardShipping(
  lineItems: PrintifyLineItemInput[]
): Promise<number | null> {
  const { token, shopId } = getPrintifyConfig();
  if (!token || !shopId || lineItems.length === 0) return null;

  try {
    const res = await fetch(
      `${PRINTIFY_API_BASE}/shops/${shopId}/orders/shipping.json`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          "User-Agent": "moonskeleton-site",
        },
        body: JSON.stringify({
          line_items: lineItems,
          address_to: {
            first_name: "Customer",
            last_name: "Estimate",
            country: "US",
            region: "CO",
            address1: "1600 Broadway",
            city: "Denver",
            zip: "80202",
          },
        }),
        cache: "no-store",
      }
    );

    if (!res.ok) return null;
    const json = (await res.json()) as { standard?: number };
    return typeof json.standard === "number" ? json.standard : null;
  } catch {
    return null;
  }
}

export async function submitPrintifyOrder(params: {
  externalId: string;
  label: string;
  lineItems: PrintifyLineItemInput[];
  addressTo: PrintifyAddressTo;
}): Promise<{ id?: string; alreadyExists?: boolean }> {
  const { token, shopId } = getPrintifyConfig();
  if (!token || !shopId) {
    throw new Error("Printify is not configured");
  }

  const res = await fetch(`${PRINTIFY_API_BASE}/shops/${shopId}/orders.json`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "User-Agent": "moonskeleton-site",
    },
    body: JSON.stringify({
      external_id: params.externalId,
      label: params.label,
      line_items: params.lineItems,
      shipping_method: 1,
      send_shipping_notification: true,
      address_to: params.addressTo,
    }),
    cache: "no-store",
  });

  if (res.ok) {
    const json = (await res.json()) as { id?: string };
    return { id: json.id };
  }

  const errText = await res.text();
  // Printify returns 400/422 if an order with this external_id was already created.
  if (
    errText.toLowerCase().includes("external_id") &&
    (errText.toLowerCase().includes("already") ||
      errText.toLowerCase().includes("taken") ||
      errText.toLowerCase().includes("unique"))
  ) {
    return { alreadyExists: true };
  }

  throw new Error(`Printify order error (${res.status}): ${errText}`);
}
