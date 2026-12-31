import Link from "next/link";

const POPUP_STORE_URL =
  process.env.NEXT_PUBLIC_PRINTIFY_POPUP_URL ||
  "https://moonskeleton.printify.me";

export default function CartPage() {
  return (
    <div className="mx-auto max-w-3xl px-6 py-20 text-center">
      <h1 className="text-3xl md:text-5xl font-bold tracking-tight text-foreground font-sans mb-4">
        Checkout on Printify
      </h1>
      <p className="text-muted mb-8">
        Cart and checkout are handled directly through our MoonSkeleton Printify
        Pop-Up Store.
      </p>
      <div className="flex flex-wrap items-center justify-center gap-4">
        <a
          href={POPUP_STORE_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-block px-8 py-3 rounded-lg bg-accent-dim text-white font-semibold hover:bg-accent transition-colors text-sm"
        >
          Open Printify Store &rarr;
        </a>
        <Link
          href="/collections"
          className="inline-block px-8 py-3 rounded-lg border border-border text-foreground font-semibold hover:border-accent hover:text-accent transition-colors text-sm"
        >
          Browse Collections
        </Link>
      </div>
    </div>
  );
}
