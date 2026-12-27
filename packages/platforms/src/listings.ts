import { type Listing, listing } from "@rent-sift/rentals";

import { type Card, matchesList, type Platform } from "./platforms.ts";

export function listingReader(site: Platform, page: URL) {
  if (!matchesList(site, page)) return undefined;
  const city = site.city(page);
  return (card: Card): Listing | undefined => {
    const detail = URL.parse(card.href, page);
    if (
      detail?.origin !== page.origin ||
      detail.username ||
      detail.password ||
      !site.detailPath.test(detail.pathname)
    ) {
      return undefined;
    }
    const result = {
      ...site.readCard(card, city),
      platform: site.id,
      url: detail.origin + detail.pathname,
    };
    return listing.allows(result) ? result : undefined;
  };
}
