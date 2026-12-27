import * as z from "zod";

export type Listing = {
  city: string;
  platform: string;
  url: string;
  title: string;
  monthlyRent: number | null;
  details: string;
};

export const filters = z
  .strictObject({
    city: z.string().trim().min(1).optional().describe("城市名称，例如北京，不带市字后缀"),
    minRent: z.number().nonnegative().optional().describe("每月租金下限（元）"),
    maxRent: z.number().positive().optional().describe("每月租金上限（元）"),
    rentalType: z.enum(["整租", "合租"]).optional().describe("出租方式，排除未标明的房源"),
    bedrooms: z.int().positive().optional().describe("居室数量，例如二居室填 2，排除未标明的房源"),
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

export function rentalType(text: string) {
  const whole = text.includes("整租");
  const shared = text.includes("合租");
  if (whole === shared) return null;
  return whole ? "整租" : "合租";
}

export function bedroomCount(text: string) {
  const counts = new Set<number>();
  for (const match of text.matchAll(
    /(?<![\d零一二两三四五六七八九十])([1-9]\d*|[一二两三四五六七八九十])\s*(?:室|居室?)/gu,
  )) {
    const value = match[1]!;
    const count = Number(value) || "零一二三四五六七八九十".indexOf(value.replace("两", "二"));
    if (Number.isSafeInteger(count)) counts.add(count);
  }
  return counts.size === 1 ? (counts.values().next().value ?? null) : null;
}

export function sift(
  listings: Listing[],
  { city, minRent, maxRent, keyword, rentalType: type, bedrooms }: Filters = {},
) {
  const unique = new Map(listings.map((item) => [item.url, item]));
  return [...unique.values()].filter((item) => {
    if (city !== undefined && item.city !== city) return false;
    if (minRent !== undefined && (item.monthlyRent === null || item.monthlyRent < minRent))
      return false;
    if (maxRent !== undefined && (item.monthlyRent === null || item.monthlyRent > maxRent))
      return false;
    const text = `${item.title} ${item.details}`;
    if (type !== undefined && rentalType(text) !== type) return false;
    if (bedrooms !== undefined && bedroomCount(text) !== bedrooms) return false;
    return !keyword || item.title.includes(keyword) || item.details.includes(keyword);
  });
}
