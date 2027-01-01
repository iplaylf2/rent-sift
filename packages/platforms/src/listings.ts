import type { Listing } from "@rent-sift/rentals";
import { bedroomCount, rentalType } from "@rent-sift/rentals/text";

import { matchesList, type Platform, platformForDetail } from "./platforms.ts";

type Card = { href: string; title: string; price: string; details: string };

function monthlyRent(price: string) {
  const amount = /^(\d+(?:,\d{3})*(?:\.\d+)?)\s*元\s*\/\s*月$/.exec(price.trim())?.[1];
  if (!amount) return null;
  const rent = Number(amount.replaceAll(",", ""));
  return Number.isFinite(rent) && rent > 0 ? rent : null;
}

export function listingReader(site: Platform, page: URL) {
  if (!matchesList(site, page)) return undefined;
  const city = site.city(page);
  function detailUrl(href: string) {
    const detail = URL.parse(href, page);
    if (detail?.origin !== page.origin || platformForDetail(detail) !== site) return undefined;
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
