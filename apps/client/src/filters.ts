import * as z from "zod";

export const filters = z.strictObject({
  maxRent: z
    .number()
    .positive()
    .optional()
    .describe("每月租金上限（元），指定后排除租金不明的房源"),
  keyword: z.string().trim().min(1).optional().describe("标题或房源描述包含的文字"),
});

export const analysisFilters = filters.extend({
  minRent: z.number().nonnegative().optional(),
  city: z
    .string()
    .min(1)
    .optional()
    .describe("房源库中的城市名称，例如杭州。未识别城市使用站点域名"),
  platform: z.string().min(1).optional().describe("平台标识"),
  starred: z.boolean().optional(),
  reduced: z.boolean().optional(),
});
