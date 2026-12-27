import { filters } from "@rent-sift/rentals";
import * as z from "zod";

export const analysisFilters = filters.safeExtend({
  platform: z.string().min(1).optional().describe("平台标识"),
  starred: z.boolean().optional(),
  reduced: z.boolean().optional(),
});
