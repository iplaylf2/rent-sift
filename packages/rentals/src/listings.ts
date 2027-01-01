import { type, type Traversal } from "arktype";

import { rentalTypes } from "./text.ts";

const rentalTypeSchema = type.enumerated(...rentalTypes);
export const count = type("number.integer >= 0 & number.safe");
export const rent = type("number > 0 & number.safe");
export const positiveInt = type("number.integer > 0 & number.safe");
const text = type(/\S/).pipe(type("string.trim"));

const rental = type({
  city: "string > 0",
  title: type(/\S/),
  details: "string",
  monthlyRent: rent.or("null"),
  rentalType: rentalTypeSchema.or("null"),
  bedrooms: positiveInt.or("null"),
});

export const listing = rental.merge({
  "+": "reject",
  platform: "string > 0",
  url: type.string.narrow((url) => URL.parse(url)?.protocol === "https:"),
});

export type Rental = typeof rental.infer;
export type Listing = typeof listing.infer;

export const filterFields = type({
  "+": "reject",
  "city?": text.describe("城市名，省略「市」"),
  "minRent?": type("number >= 0").describe("挂牌月租下限（含，元）"),
  "maxRent?": type("number > 0").describe("挂牌月租上限（含，元），不含服务费和中介费"),
  "rentalType?": rentalTypeSchema,
  "bedrooms?": positiveInt,
  "keyword?": text.describe("标题或描述中的连续文字"),
});

export type Filters = typeof filterFields.infer;

const rangeError = "月租下限不能高于上限";

function validRange({ minRent, maxRent }: Filters) {
  return minRent === undefined || maxRent === undefined || minRent <= maxRent;
}

export function checkFilters(query: Filters, ctx: Traversal) {
  if (Array.isArray(query)) return ctx.mustBe("an object");
  return validRange(query) || ctx.reject({ message: rangeError, relativePath: ["maxRent"] });
}

export function mergeFilters<T extends Filters>(query: T, saved?: Filters) {
  const applied = { ...saved, ...query };
  if (!validRange(applied)) throw new RangeError(rangeError);
  return applied;
}

export const filters = filterFields.filter(checkFilters);

const trip = type({
  "+": "reject",
  destination: text.configure({ message: "请填写通勤目的地或移除该项。" }),
  "priority?": positiveInt.describe("1 最重要，留空不排序"),
  "maxMinutes?": positiveInt,
  "maxTransfers?": count,
});

export const preferences = type({
  "+": "reject",
  filters,
  "publicTransit?": trip.array().atLeastLength(1).describe("单程公共交通要求，仅供评估"),
  "notes?": text.describe("其他偏好，不参与筛选"),
}).filter(
  ({ filters: query, publicTransit, notes }, ctx) =>
    !!notes ||
    !!publicTransit ||
    Object.keys(query).length > 0 ||
    ctx.reject({ message: "请至少填写一项找房条件" }),
);

export type Preferences = typeof preferences.infer;

export function matches(
  item: Rental,
  { city, rentalType, bedrooms, minRent, maxRent, keyword }: Filters,
) {
  if (city !== undefined && item.city !== city) return false;
  if (rentalType !== undefined && item.rentalType !== rentalType) return false;
  if (bedrooms !== undefined && item.bedrooms !== bedrooms) return false;
  if (keyword && !item.title.includes(keyword) && !item.details.includes(keyword)) return false;
  if (item.monthlyRent === null) return minRent === undefined && maxRent === undefined;
  return (
    (minRent === undefined || item.monthlyRent >= minRent) &&
    (maxRent === undefined || item.monthlyRent <= maxRent)
  );
}

export function listingsByUrl(items: Listing[]) {
  return new Map(items.map((item) => [item.url, item]));
}
