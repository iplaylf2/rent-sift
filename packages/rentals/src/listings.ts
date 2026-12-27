export interface Platform {
  id: string;
  name: string;
  example: string;
  host: RegExp;
  city: (url: URL) => string;
  listPath: RegExp;
  detailPath: RegExp;
  selectors: {
    card: string;
    link: string;
    price: string;
    details: string;
  };
}

// "sz" identifies Suzhou on 5i5j and Shenzhen on Lianjia. Keep unmapped hosts separate.
function cities(names: Record<string, string>) {
  const codes = new Map(Object.entries(names));
  return (url: URL) => codes.get(url.hostname.split(".", 1)[0] ?? "") ?? url.hostname;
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

export const platforms: readonly Platform[] = [
  {
    id: "5i5j",
    name: "我爱我家",
    city: cities({ ...shared, sz: "苏州" }),
    example: "https://hz.5i5j.com/smart/zufang/",
    host: /^[a-z0-9-]+\.5i5j\.com$/,
    listPath: /^\/(?:smart\/zufang|zufang|zu)(?:\/|$)/,
    detailPath: /^\/zufang\/\d+\.html$/,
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
    city: cities({ ...shared, sz: "深圳", su: "苏州", gz: "广州", cq: "重庆", xa: "西安" }),
    example: "https://bj.lianjia.com/zufang/",
    host: /^[a-z0-9-]+\.lianjia\.com$/,
    listPath: /^\/zufang(?:\/|$)/,
    detailPath: /^\/zufang\/[\w-]+\.html$/,
    selectors: {
      card: ".content__list--item--main",
      link: ".content__list--item--title a[href]",
      price: ".content__list--item-price",
      details: ".content__list--item--des, .content__list--item--bottom",
    },
  },
];

export function platformFor(url: URL) {
  if (url.protocol !== "https:" || url.port || url.username || url.password) return undefined;
  return platforms.find(
    (site) =>
      site.host.test(url.hostname) &&
      site.listPath.test(url.pathname) &&
      !site.detailPath.test(url.pathname),
  );
}

export type Listing = {
  city: string;
  platform: string;
  url: string;
  title: string;
  monthlyRent: number | null;
  details: string;
};

interface Card {
  href: string;
  title: string;
  price: string;
  details: string;
}

export function parseListing(site: Platform, page: URL, card: Card): Listing | undefined {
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

  const title = card.title.replace(/\s+/g, " ").trim();
  if (!title) return undefined;

  // A range, daily rate or missing price must not turn into a cheap monthly rental.
  const price = /^(\d+(?:,\d{3})*(?:\.\d+)?)\s*元\s*\/\s*月$/.exec(card.price.trim());
  const amount = Number(price?.[1]?.replaceAll(",", ""));
  return {
    platform: site.id,
    city: site.city(detail),
    url: detail.origin + detail.pathname,
    title,
    monthlyRent: Number.isFinite(amount) && amount > 0 ? amount : null,
    details: card.details.replace(/\s+/g, " ").trim(),
  };
}

export interface Filters {
  maxRent?: number | undefined;
  keyword?: string | undefined;
}

export function sift(listings: Listing[], { maxRent, keyword }: Filters = {}) {
  const unique = new Map(listings.map((item) => [item.url, item]));
  return [...unique.values()].filter((item) => {
    if (maxRent !== undefined && (item.monthlyRent === null || item.monthlyRent > maxRent)) {
      return false;
    }
    return !keyword || item.title.includes(keyword) || item.details.includes(keyword);
  });
}
