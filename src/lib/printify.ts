import { unstable_cache } from "next/cache";
import type { ShopifyCollection, ShopifyProduct } from "./shopify";

const PRINTIFY_API_BASE = "https://api.printify.com/v1";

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

function getPrintifyConfig() {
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

function isPublishedPopupProduct(p: PrintifyProduct): boolean {
  if (p.is_deleted) return false;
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

  // Prefer default / selected-for-publishing mockups first and deduplicate by URL.
  const sortedRawImages = [...(p.images || [])].sort((a, b) => {
    const aScore = (a.is_default ? 2 : 0) + (a.is_selected_for_publishing ? 1 : 0);
    const bScore = (b.is_default ? 2 : 0) + (b.is_selected_for_publishing ? 1 : 0);
    return bScore - aScore;
  });

  const seenUrls = new Set<string>();
  const imageNodes: Array<{
    url: string;
    altText: string | null;
    width: number;
    height: number;
  }> = [];

  for (const img of sortedRawImages) {
    if (!img.src || seenUrls.has(img.src)) continue;
    seenUrls.add(img.src);
    imageNodes.push({
      url: img.src,
      altText: p.title.trim(),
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
              altText: `${p.title.trim()} - ${v.title}`,
              width: 1024,
              height: 1024,
            }
          : imageNodes[0] ?? null,
      },
    };
  });

  const cleanTitle = p.title.trim();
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

const getMappedPrintifyProducts = unstable_cache(
  async (): Promise<TaggedProduct[]> => {
    const raw = await fetchAllPrintifyRawProducts();
    const published = raw.filter(isPublishedPopupProduct);

    const usedHandles = new Set<string>();
    const results: TaggedProduct[] = [];

    for (const p of published) {
      let handle = slugify(p.title) || p.id;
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
  },
  ["printify-mapped-products"],
  { revalidate: 120 }
);

const BLANKET_RE = /\b(blanket|throw)\b/i;
const GIZZ_RE =
  /(gizz|kglw|lizard\s*wizard|rattlesnake|nonagon|gila\s*monster|fig\s*wasp|rats\s*nest|road\s*train|\bstu\b|sea\s*w[ti]+ch|ate\s*the\s*wrong)/i;
const ORIGINALS_RE =
  /(moon\s*skeleton|cosmic|sacred\s*geometry|alien\s*metal|original)/i;

export async function getPrintifyAllProducts(): Promise<ShopifyProduct[]> {
  const items = await getMappedPrintifyProducts();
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

  const gizzGear = items
    .filter((i) => GIZZ_RE.test(i.searchText))
    .map((i) => i.product);
  const blankets = items
    .filter((i) => BLANKET_RE.test(i.searchText))
    .map((i) => i.product);
  const originals = items
    .filter(
      (i) => ORIGINALS_RE.test(i.searchText) || !GIZZ_RE.test(i.searchText)
    )
    .map((i) => i.product);

  const definitions: Array<{
    id: string;
    title: string;
    handle: string;
    description: string;
    products: ShopifyProduct[];
    preferThumbnail?: (product: ShopifyProduct) => boolean;
  }> = [
    {
      id: "printify-collection-gizz-gear",
      title: "Gizz Gear",
      handle: "gizz-gear",
      description: "King Gizzard & the Lizard Wizard inspired merch",
      products: gizzGear,
      preferThumbnail: (p) => /\b(shirt|tee)\b/i.test(p.title),
    },
    {
      id: "printify-collection-originals",
      title: "Moon Skeleton Originals",
      handle: "moon-skeleton-originals",
      description: "Original designs by Moon Skeleton",
      products: originals,
      preferThumbnail: (p) =>
        /moon\s*skeleton/i.test(p.title) || !BLANKET_RE.test(p.title),
    },
    {
      id: "printify-collection-blankets",
      title: "Big Ass Blankets",
      handle: "big-ass-blankets",
      description: "Large woven blankets with psychedelic designs",
      products: blankets,
    },
  ];

  const usedThumbnailUrls = new Set<string>();

  return definitions.map((def) => {
    const getImg = (p: ShopifyProduct) => p.images.edges[0]?.node ?? null;
    const chosen =
      (def.preferThumbnail
        ? def.products.find((p) => {
            const img = getImg(p);
            return (
              img &&
              !usedThumbnailUrls.has(img.url) &&
              def.preferThumbnail!(p)
            );
          })
        : undefined) ??
      def.products.find((p) => {
        const img = getImg(p);
        return img && !usedThumbnailUrls.has(img.url);
      }) ??
      def.products[0];

    const image = chosen ? getImg(chosen) : null;
    if (image) usedThumbnailUrls.add(image.url);

    return {
      id: def.id,
      title: def.title,
      handle: def.handle,
      description: def.description,
      image,
      products: {
        edges: def.products.map((node) => ({ node })),
      },
    };
  });
}

const COLLECTION_HANDLE_ALIASES: Record<string, string> = {
  "moon-skeleton-original-designs": "moon-skeleton-originals",
};

export async function getPrintifyCollectionByHandle(
  handle: string
): Promise<ShopifyCollection | null> {
  const canonicalHandle = COLLECTION_HANDLE_ALIASES[handle] ?? handle;
  const collections = await getPrintifyCollections();
  return collections.find((c) => c.handle === canonicalHandle) ?? null;
}
