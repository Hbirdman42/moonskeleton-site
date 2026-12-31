"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useCart } from "@/lib/cart-context";

export default function CheckoutSuccessPage() {
  const { clear } = useCart();

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("source") === "cart") {
      clear();
    }
  }, [clear]);

  return (
    <div className="mx-auto max-w-2xl px-6 py-24 text-center space-y-6">
      <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-accent-dim/20 border border-accent text-accent text-2xl">
        &#10003;
      </div>
      <h1 className="text-3xl md:text-5xl font-bold tracking-tight text-foreground font-sans">
        Order Confirmed
      </h1>
      <p className="text-muted text-lg">
        Thanks for supporting MoonSkeleton! Your order has been received and
        sent to production. You&rsquo;ll get an email with tracking as soon as
        it ships.
      </p>
      <div className="pt-4">
        <Link
          href="/collections"
          className="inline-block px-8 py-3 rounded-lg bg-accent-dim text-white font-semibold hover:bg-accent transition-colors text-sm"
        >
          Back to Collections
        </Link>
      </div>
    </div>
  );
}
