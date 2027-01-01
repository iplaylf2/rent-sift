export interface Platform {
  id: string;
  name: string;
  example: string;
  host: RegExp;
  city: (url: URL) => string;
  listUrl: (city: string) => string | undefined;
  login: { entry: string; listEntry?: string; onHomePage?: boolean; redirectPath?: string };
  listPath: RegExp;
  detailPath: RegExp;
  selectors: {
    card: string;
    link: string;
    price: string;
    details: string;
  };
}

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
    login: {
      entry: "span#home-login-btn",
      listEntry: "a#login-nav",
      onHomePage: true,
      redirectPath: "/user/login/",
    },
    ...cities({ ...shared, sz: "苏州" }, "https://hz.5i5j.com/smart/zufang/"),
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
    login: { entry: ".typeShowUser span.btn-login" },
    ...cities(
      { ...shared, sz: "深圳", su: "苏州", gz: "广州", cq: "重庆", xa: "西安" },
      "https://bj.lianjia.com/zufang/",
    ),
    host: /^[a-z0-9-]+\.lianjia\.com$/,
    listPath: /^\/(?:zufang|ditiezufang)(?:\/|$)/,
    detailPath: /^\/zufang\/[\w-]+\.html$/,
    selectors: {
      card: ".content__list--item--main",
      link: ".content__list--item--title a[href]",
      price: ".content__list--item-price",
      details: ".content__list--item--des, .content__list--item--bottom",
    },
  },
];

export function platformForOrigin(url: URL) {
  if (url.protocol !== "https:" || url.port || url.username || url.password) return undefined;
  return platforms.find((site) => site.host.test(url.hostname));
}

export function platformPage(url: URL) {
  const site = platformForOrigin(url);
  if (!site) return undefined;
  const path = url.pathname;
  if (site.detailPath.test(path)) return { site, url, kind: "detail" } as const;
  if (site.listPath.test(path)) return { site, url, kind: "list" } as const;
  if (path === site.login.redirectPath) return { site, url, kind: "login" } as const;
  if (site.login.onHomePage && path === "/") return { site, url, kind: "home" } as const;
  return { site, url, kind: "other" } as const;
}

export function savedDetail(input: string) {
  const url = URL.parse(input);
  if (!url || input !== url.origin + url.pathname) return undefined;
  const page = platformPage(url);
  return page?.kind === "detail" ? page : undefined;
}
