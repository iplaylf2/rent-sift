import { type, type Traversal } from "arktype";

const rentalType = type("'整租' | '合租'");
const positiveInt = type("number.integer > 0 & number.safe");
const text = type("string > 0 |> string.trim |> string > 0");

const rental = type({
  "+": "reject",
  city: "string > 0",
  title: "string > 0",
  details: "string",
  monthlyRent: "number > 0 | null",
  rentalType: rentalType.or("null"),
  bedrooms: positiveInt.or("null"),
});

export const listing = rental.merge({
  "+": "reject",
  platform: "string > 0",
  url: type("string.url").narrow((url) => URL.parse(url)?.protocol === "https:"),
});

export type Rental = typeof rental.infer;
export type Listing = typeof listing.infer;

export const filterFields = type({
  "+": "reject",
  "city?": text.describe("城市名称，例如北京，不带市字后缀"),
  "minRent?": type("number >= 0").describe("每月租金下限（元）"),
  "maxRent?": type("number > 0").describe("每月租金上限（元）"),
  "rentalType?": rentalType.describe("出租方式，排除未标明的房源"),
  "bedrooms?": positiveInt.describe("居室数量，例如二居室填 2，排除未标明的房源"),
  "keyword?": text.describe("标题或房源描述必须包含的连续文字"),
});

export type Filters = typeof filterFields.infer;

export function checkFilters(query: Filters, ctx: Traversal) {
  if (Array.isArray(query)) return ctx.mustBe("an object");
  const { minRent, maxRent } = query;
  return (
    minRent === undefined ||
    maxRent === undefined ||
    minRent <= maxRent ||
    ctx.reject({ message: "月租下限不能高于上限", path: ["maxRent"] })
  );
}

export const filters = filterFields.narrow(checkFilters);

const trip = type({
  "+": "reject",
  destination: text,
  "priority?": positiveInt.describe("给已排序的目的地编号，1 最重要，留空表示未参与排序"),
  "maxMinutes?": positiveInt,
  "maxTransfers?": "number.integer >= 0 & number.safe",
});

export const preferences = type({
  "+": "reject",
  filters,
  "publicTransit?": trip
    .array()
    .atLeastLength(1)
    .describe("公共交通目的地和单程要求，供后续评估，不按地名过滤房源"),
  "notes?": text.describe("留给用户和 Agent 的其他找房偏好，不自动筛选"),
}).narrow(
  ({ filters: query, publicTransit, notes }, ctx) =>
    !!notes ||
    !!publicTransit ||
    Object.keys(query).length > 0 ||
    ctx.reject({ message: "请至少填写一项找房条件" }),
);

export type Preferences = typeof preferences.infer;

export function matches(item: Rental, query: Filters) {
  if (query.city !== undefined && item.city !== query.city) return false;
  if (query.rentalType !== undefined && item.rentalType !== query.rentalType) return false;
  if (query.bedrooms !== undefined && item.bedrooms !== query.bedrooms) return false;
  if (
    query.minRent !== undefined &&
    (item.monthlyRent === null || item.monthlyRent < query.minRent)
  )
    return false;
  if (
    query.maxRent !== undefined &&
    (item.monthlyRent === null || item.monthlyRent > query.maxRent)
  )
    return false;
  return (
    !query.keyword || item.title.includes(query.keyword) || item.details.includes(query.keyword)
  );
}

export function uniqueListings(listings: Listing[]) {
  return [...new Map(listings.map((item) => [item.url, item])).values()];
}
