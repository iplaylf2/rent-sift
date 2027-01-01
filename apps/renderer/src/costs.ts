type Fees = {
  monthlyFee?: number;
  brokerFee?: number;
  deposit?: number;
  paymentMonths?: number;
};

// Work in fen so a quoted fee is not rounded down during comparison.
export function costs(rent: number | null, fees: Fees = {}) {
  const { monthlyFee, brokerFee, deposit, paymentMonths } = fees;
  const unknown = { monthly: null, annual: null, upfront: null };
  if (rent === null || (monthlyFee === undefined && brokerFee === undefined)) return unknown;

  const monthly = Math.round(rent * 100) + Math.round((monthlyFee ?? 0) * 100);
  const broker = Math.round((brokerFee ?? 0) * 100);
  const totals = {
    annual: (monthly * 12 + broker) / 100,
    upfront:
      deposit === undefined || paymentMonths === undefined
        ? null
        : (monthly * paymentMonths + Math.round(deposit * 100) + broker) / 100,
  };
  if (monthlyFee === undefined || brokerFee === undefined) {
    return {
      ...unknown,
      monthly: monthlyFee === undefined ? null : monthly / 100,
      minimum: totals,
    };
  }
  return { monthly: monthly / 100, ...totals };
}
