import {
  getCollections as shopifyGetCollections,
  getCollectionByHandle as shopifyGetCollectionByHandle,
  getProductByHandle as shopifyGetProductByHandle,
  getAllProducts as shopifyGetAllProducts,
  type ShopifyProduct,
  type ShopifyCollection,
} from "./shopify";
import {
  isPrintifyConfigured,
  getPrintifyCollections,
  getPrintifyCollectionByHandle,
  getPrintifyProductByHandle,
  getPrintifyAllProducts,
} from "./printify";
import { MOCK_COLLECTIONS, MOCK_PRODUCTS } from "./mock-data";

const isShopifyConfigured =
  process.env.NEXT_PUBLIC_SHOPIFY_STORE_DOMAIN &&
  process.env.NEXT_PUBLIC_SHOPIFY_STOREFRONT_TOKEN;

export async function getCollections(): Promise<ShopifyCollection[]> {
  if (isPrintifyConfigured()) return getPrintifyCollections();
  if (isShopifyConfigured) return shopifyGetCollections();
  return MOCK_COLLECTIONS;
}

export async function getCollectionByHandle(
  handle: string
): Promise<ShopifyCollection | null> {
  if (isPrintifyConfigured()) return getPrintifyCollectionByHandle(handle);
  if (isShopifyConfigured) return shopifyGetCollectionByHandle(handle);
  return MOCK_COLLECTIONS.find((c) => c.handle === handle) ?? null;
}

export async function getProductByHandle(
  handle: string
): Promise<ShopifyProduct | null> {
  if (isPrintifyConfigured()) return getPrintifyProductByHandle(handle);
  if (isShopifyConfigured) return shopifyGetProductByHandle(handle);
  return MOCK_PRODUCTS.find((p) => p.handle === handle) ?? null;
}

export async function getAllProducts(): Promise<ShopifyProduct[]> {
  if (isPrintifyConfigured()) return getPrintifyAllProducts();
  if (isShopifyConfigured) return shopifyGetAllProducts();
  return MOCK_PRODUCTS;
}
