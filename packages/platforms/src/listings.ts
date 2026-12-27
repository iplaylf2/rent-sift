import { type Listing, listing } from "@rent-sift/rentals";

import { type Card, matchesList, type Platform } from "./platforms.ts";

export function parseListing(site: Platform, page: URL, card: Card): Listing | undefined {
  if (!matchesList(site, page)) return undefined;
  const detail = URL.parse(card.href, page);
  if (
    !detail ||
    detail.origin !== page.origin ||
    detail.username ||
    detail.password ||
    !site.detailPath.test(detail.pathname)
  ) {
    return undefined;
  }

  const rental = site.readCard(card, site.city(detail));
  if (!rental) return undefined;
  const result = { ...rental, platform: site.id, url: detail.origin + detail.pathname };
  return listing.allows(result) ? result : undefined;
}
