import * as z from "zod";

const rentalType = z.enum(["整租", "合租"]);
const bedrooms = z.int().positive();

const rental = z.strictObject({
  city: z.string().min(1),
  title: z.string().min(1),
  details: z.string(),
  monthlyRent: z.number().positive().nullable(),
  rentalType: rentalType.nullable(),
  bedrooms: bedrooms.nullable(),
});

export const listing = rental.extend({
  platform: z.string().min(1),
  url: z.url({ protocol: /^https$/ }),
});

export type Rental = z.output<typeof rental>;
export type Listing = z.output<typeof listing>;

export const filters = z
  .strictObject({
    city: z.string().trim().min(1).optional().describe("城市名称，例如北京，不带市字后缀"),
    minRent: z.number().nonnegative().optional().describe("每月租金下限（元）"),
    maxRent: z.number().positive().optional().describe("每月租金上限（元）"),
    rentalType: rentalType.optional().describe("出租方式，排除未标明的房源"),
    bedrooms: bedrooms.optional().describe("居室数量，例如二居室填 2，排除未标明的房源"),
    keyword: z.string().trim().min(1).optional().describe("标题或房源描述必须包含的连续文字"),
  })
  .refine(
    ({ minRent, maxRent }) => minRent === undefined || maxRent === undefined || minRent <= maxRent,
    { message: "月租下限不能高于上限", path: ["maxRent"] },
  );

export const preferences = z
  .strictObject({
    filters,
    publicTransit: z
      .array(
        z.strictObject({
          destination: z.string().trim().min(1),
          priority: z
            .int()
            .positive()
            .optional()
            .describe("给已排序的目的地编号，1 最重要，留空表示未参与排序"),
          maxMinutes: z.int().positive().optional(),
          maxTransfers: z.int().nonnegative().optional(),
        }),
      )
      .min(1)
      .optional()
      .describe("公共交通目的地和单程要求，供后续评估，不按地名过滤房源"),
    notes: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe("留给用户和 Agent 的其他找房偏好，不自动筛选"),
  })
  .refine(
    ({ filters: query, publicTransit, notes }) =>
      !!notes || !!publicTransit || Object.values(query).some((value) => value !== undefined),
    {
      message: "请至少填写一项找房条件",
    },
  );

export type Filters = z.output<typeof filters>;
export type Preferences = z.output<typeof preferences>;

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
