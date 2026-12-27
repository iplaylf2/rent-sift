import { checkFilters, filterFields } from "@rent-sift/rentals";
import { type } from "arktype";

export const analysisFields = filterFields.merge({
  "+": "reject",
  "platform?": type("string > 0").describe("平台标识"),
  "starred?": "boolean",
  "reduced?": "boolean",
});

export const analysisFilters = analysisFields.narrow(checkFilters);
