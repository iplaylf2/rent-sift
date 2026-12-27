import { type Listing, type Rental, listing } from "@rent-sift/rentals";
import { bedroomCount, rentalType } from "@rent-sift/rentals/text";

export interface Platform {
  id: string;
  name: string;
  example: string;
  host: RegExp;
  city: (url: URL) => string;
  listUrl: (city: string) => string | undefined;
  listPath: RegExp;
  detailPath: RegExp;
  selectors: {
    card: string;
    link: string;
    price: string;
    details: string;
  };
  readCard: (card: Card, city: string) => Rental | undefined;
}

// "sz" identifies Suzhou on 5i5j and Shenzhen on Lianjia. Keep unmapped hosts separate.
function cities(names: Record<string, string>, example: string) {
  const codes = new Map(Object.entries(names));
  const byName = new Map([...codes].map(([code, city]) => [city, code]));
  return {
    example,
    city: (url: URL) => codes.get(url.hostname.replace(/\..*$/, "")) ?? url.hostname,
    listUrl(city: string) {
      const code = byName.get(city);
      if (!code) return undefined;
      const url = new URL(example);
      url.hostname = url.hostname.replace(/^[^.]+/, code);
      return url.href;
    },
  };
}

const shared = {
  bj: "北京",
  sh: "上海",
  hz: "杭州",
  nj: "南京",
  tj: "天津",
  cd: "成都",
  wh: "武汉",
  wx: "无锡",
  ty: "太原",
  cs: "长沙",
  qd: "青岛",
  zz: "郑州",
  hf: "合肥",
};

export const platforms: readonly [Platform, ...Platform[]] = [
  {
    id: "5i5j",
    name: "我爱我家",
    ...cities({ ...shared, sz: "苏州" }, "https://hz.5i5j.com/smart/zufang/"),
    host: /^[a-z0-9-]+\.5i5j\.com$/,
    listPath: /^\/(?:smart\/zufang|zufang|zu)(?:\/|$)/,
    detailPath: /^\/zufang\/\d+\.html$/,
    readCard: readTextCard,
    selectors: {
      card: ".listCon, li:has(> .detailsPriceFn)",
      link: ".listTit a[href], a[href]:has(> .news)",
      price: ".jia .redC, .detailsPriceFn .price",
      details: ".listX > p:nth-of-type(-n+2), .listTag, .detailsPriceFn .details",
    },
  },
  {
    id: "lianjia",
    name: "链家",
    ...cities(
      { ...shared, sz: "深圳", su: "苏州", gz: "广州", cq: "重庆", xa: "西安" },
      "https://bj.lianjia.com/zufang/",
    ),
    host: /^[a-z0-9-]+\.lianjia\.com$/,
    listPath: /^\/zufang(?:\/|$)/,
    detailPath: /^\/zufang\/[\w-]+\.html$/,
    readCard: readTextCard,
    selectors: {
      card: ".content__list--item--main",
      link: ".content__list--item--title a[href]",
      price: ".content__list--item-price",
      details: ".content__list--item--des, .content__list--item--bottom",
    },
  },
];

export function matchesList(site: Platform, url: URL) {
  return (
    url.protocol === "https:" &&
    !url.port &&
    !url.username &&
    !url.password &&
    site.host.test(url.hostname) &&
    site.listPath.test(url.pathname) &&
    !site.detailPath.test(url.pathname)
  );
}

export function platformFor(url: URL) {
  return platforms.find((site) => matchesList(site, url));
}

interface Card {
  href: string;
  title: string;
  price: string;
  details: string;
}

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
  return listing.safeParse({ ...rental, platform: site.id, url: detail.origin + detail.pathname })
    .data;
}

function readTextCard(card: Card, city: string): Rental | undefined {
  const title = card.title.replace(/\s+/g, " ").trim();
  if (!title) return undefined;
  const details = card.details.replace(/\s+/g, " ").trim();
  const text = `${title} ${details}`;
  const price = /^(\d+(?:,\d{3})*(?:\.\d+)?)\s*元\s*\/\s*月$/.exec(card.price.trim());
  const amount = Number(price?.[1]?.replaceAll(",", ""));
  return {
    city,
    title,
    monthlyRent: Number.isFinite(amount) && amount > 0 ? amount : null,
    details,
    rentalType: rentalType(text),
    bedrooms: bedroomCount(text),
  };
}
