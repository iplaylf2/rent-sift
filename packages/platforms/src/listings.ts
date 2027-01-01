import type { Listing } from "@rent-sift/rentals";
import { bedroomCount, rentalType } from "@rent-sift/rentals/text";

import { platformPage } from "./platforms.ts";

type Card = { href: string; title: string; price: string; details: string };

function monthlyRent(price: string) {
  const amount = /^(\d+(?:,\d{3})*(?:\.\d+)?)\s*元\s*\/\s*月$/.exec(price.trim())?.[1];
  if (!amount) return null;
  const rent = Number(amount.replaceAll(",", ""));
  return Number.isFinite(rent) && rent > 0 ? rent : null;
}

type ListPage = Extract<ReturnType<typeof platformPage>, { kind: "list" }>;

export function listingReader({ site, url: page }: ListPage) {
  const city = site.city(page);
  function detailUrl(href: string) {
    const detail = URL.parse(href, page);
    if (detail?.origin !== page.origin || platformPage(detail)?.kind !== "detail") return undefined;
    return detail.origin + detail.pathname;
  }
  function read(card: Card): Listing | undefined {
    const url = detailUrl(card.href);
    if (!url) return undefined;
    const title = card.title.replace(/\s+/g, " ").trim();
    if (!title) return undefined;
    const details = card.details.replace(/\s+/g, " ").trim();
    const text = title + " " + details;
    return {
      city,
      title,
      details,
      monthlyRent: monthlyRent(card.price),
      rentalType: rentalType(text),
      bedrooms: bedroomCount(text),
      platform: site.id,
      url,
    };
  }
  return { detailUrl, read };
}
