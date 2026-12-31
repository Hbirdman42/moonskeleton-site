"use client";

import { createContext, useContext, useMemo, useSyncExternalStore } from "react";

export interface CartItem {
  productId?: string;
  variantId: string;
  productHandle: string;
  productTitle: string;
  variantTitle: string;
  price: { amount: string; currencyCode: string };
  image: string | null;
  quantity: number;
}

export function getCartItemKey(
  item: Pick<CartItem, "productId" | "variantId">
): string {
  return item.productId
    ? `${item.productId}:${item.variantId}`
    : item.variantId;
}

interface CartContextValue {
  items: CartItem[];
  itemCount: number;
  subtotal: number;
  currencyCode: string;
  addItem: (item: Omit<CartItem, "quantity">, quantity?: number) => void;
  removeItem: (itemKey: string) => void;
  updateQuantity: (itemKey: string, quantity: number) => void;
  clear: () => void;
  mounted: boolean;
}

const STORAGE_KEY = "moonskeleton-cart";
const EMPTY: CartItem[] = [];

/* ----------------------------- external store ----------------------------- */

let items: CartItem[] = EMPTY;
let initialized = false;
let listeners: Array<() => void> = [];
let storageListening = false;
let storageWritable = true;

function readFromStorage(): CartItem[] | null {
  if (typeof window === "undefined") return null;
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (!stored) return EMPTY;
    const parsed = JSON.parse(stored);
    return Array.isArray(parsed) ? (parsed as CartItem[]) : null;
  } catch {
    return null;
  }
}

function loadOnce() {
  if (initialized) return;
  initialized = true;
  const stored = readFromStorage();
  if (stored !== null) items = stored;
}

function syncFromStorage() {
  initialized = true;
  if (!storageWritable) return;
  const stored = readFromStorage();
  if (stored !== null) items = stored;
}

function handleStorageEvent(event: StorageEvent) {
  if (event.key !== STORAGE_KEY && event.key !== null) return;
  const stored = readFromStorage();
  if (stored !== null) {
    items = stored;
    for (const l of listeners) l();
  }
}

function persist() {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
    storageWritable = true;
  } catch {
    storageWritable = false;
  }
}

function emit() {
  persist();
  for (const l of listeners) l();
}

function subscribe(listener: () => void) {
  listeners.push(listener);
  if (typeof window !== "undefined" && !storageListening) {
    window.addEventListener("storage", handleStorageEvent);
    storageListening = true;
  }
  return () => {
    listeners = listeners.filter((l) => l !== listener);
    if (
      typeof window !== "undefined" &&
      storageListening &&
      listeners.length === 0
    ) {
      window.removeEventListener("storage", handleStorageEvent);
      storageListening = false;
    }
  };
}

function getSnapshot(): CartItem[] {
  loadOnce();
  return items;
}

function getServerSnapshot(): CartItem[] {
  return EMPTY;
}

function getMountedSnapshot() {
  return true;
}

function getMountedServerSnapshot() {
  return false;
}

function addItem(item: Omit<CartItem, "quantity">, quantity = 1) {
  syncFromStorage();
  const key = getCartItemKey(item);
  const existing = items.find((i) => getCartItemKey(i) === key);
  items = existing
    ? items.map((i) =>
        getCartItemKey(i) === key ? { ...i, quantity: i.quantity + quantity } : i
      )
    : [...items, { ...item, quantity }];
  emit();
}

function removeItem(itemKey: string) {
  syncFromStorage();
  items = items.filter((i) => getCartItemKey(i) !== itemKey);
  emit();
}

function updateQuantity(itemKey: string, quantity: number) {
  syncFromStorage();
  items =
    quantity <= 0
      ? items.filter((i) => getCartItemKey(i) !== itemKey)
      : items.map((i) =>
          getCartItemKey(i) === itemKey ? { ...i, quantity } : i
        );
  emit();
}

function clear() {
  initialized = true;
  items = EMPTY;
  emit();
}

/* ------------------------------- React API -------------------------------- */

const CartContext = createContext<CartContextValue | null>(null);

export function CartProvider({ children }: { children: React.ReactNode }) {
  const currentItems = useSyncExternalStore(
    subscribe,
    getSnapshot,
    getServerSnapshot
  );
  const mounted = useSyncExternalStore(
    subscribe,
    getMountedSnapshot,
    getMountedServerSnapshot
  );

  const value = useMemo<CartContextValue>(() => {
    const itemCount = currentItems.reduce((sum, i) => sum + i.quantity, 0);
    const subtotal = currentItems.reduce(
      (sum, i) => sum + parseFloat(i.price.amount) * i.quantity,
      0
    );
    const currencyCode = currentItems[0]?.price.currencyCode || "USD";
    return {
      items: currentItems,
      itemCount,
      subtotal,
      currencyCode,
      addItem,
      removeItem,
      updateQuantity,
      clear,
      mounted,
    };
  }, [currentItems, mounted]);

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart() {
  const ctx = useContext(CartContext);
  if (!ctx) {
    throw new Error("useCart must be used within a CartProvider");
  }
  return ctx;
}
