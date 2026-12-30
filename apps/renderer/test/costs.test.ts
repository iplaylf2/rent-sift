import { expect, test } from "vitest";

import { costs } from "../src/costs.ts";

test("deposits affect cash due, commissions affect cash and annual cost", () => {
  expect(
    costs(3200, { monthlyFee: 250.08, brokerFee: 0, deposit: 3200, paymentMonths: 3 }),
  ).toEqual({
    monthly: 3450.08,
    annual: 41400.96,
    upfront: 13550.24,
  });
  expect(costs(3200, { monthlyFee: 0, brokerFee: 3200, deposit: 3200, paymentMonths: 1 })).toEqual({
    monthly: 3200,
    annual: 41600,
    upfront: 9600,
  });
});

test("unknown charges never become zero", () => {
  const unknown = { monthly: null, annual: null, upfront: null };
  expect(costs(null, { monthlyFee: 0, brokerFee: 0 })).toEqual(unknown);
  expect(costs(3200)).toEqual(unknown);
  expect(costs(3200, { monthlyFee: 0 })).toEqual({
    ...unknown,
    monthly: 3200,
    minimum: { annual: 38400, upfront: null },
  });
  expect(costs(3200, { monthlyFee: 0, brokerFee: 0 })).toEqual({
    monthly: 3200,
    annual: 38400,
    upfront: null,
  });
});

test("partial quotes show a lower bound without entering the full cost ranking", () => {
  expect(costs(3000, { monthlyFee: 300.12, deposit: 3000, paymentMonths: 1 })).toEqual({
    monthly: 3300.12,
    annual: null,
    upfront: null,
    minimum: { annual: 39601.44, upfront: 6300.12 },
  });
  expect(costs(3000, { brokerFee: 3000, deposit: 3000, paymentMonths: 3 })).toEqual({
    monthly: null,
    annual: null,
    upfront: null,
    minimum: { annual: 39000, upfront: 15000 },
  });
});
