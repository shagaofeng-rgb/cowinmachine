"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ComponentProps } from "react";

export function QuoteLink(props: Omit<ComponentProps<typeof Link>, "href">) {
  const path = usePathname();
  // Only the path travels with the link. The quote page and API resolve the model independently.
  const selection = /^\/products\/[a-z0-9-]+(?:\/[a-z0-9-]+)?$/.test(path)
    ? "?" + new URLSearchParams({ productUrl: path }) : "";
  return <Link {...props} href={"/request-a-quote" + selection} prefetch={false} />;
}
