type Fees = {
  monthlyFee?: number;
  brokerFee?: number;
  deposit?: number;
  paymentMonths?: number;
};

// Work in fen so a quoted fee is not rounded down during comparison.
export function costs(rent: number | null, fees: Fees = {}) {
  const { monthlyFee, brokerFee, deposit, paymentMonths } = fees;
  const monthly =
    rent === null || monthlyFee === undefined
      ? null
      : Math.round(rent * 100) + Math.round(monthlyFee * 100);
  const broker = brokerFee === undefined ? null : Math.round(brokerFee * 100);
  return {
    monthly: monthly === null ? null : monthly / 100,
    annual: monthly === null || broker === null ? null : (monthly * 12 + broker) / 100,
    upfront:
      monthly === null || broker === null || deposit === undefined || paymentMonths === undefined
        ? null
        : (monthly * paymentMonths + Math.round(deposit * 100) + broker) / 100,
  };
}
