import { MARKET_CURRENCY, MARKET_LOCALE } from "@/lib/market";

const formatters = new Map<string, Intl.NumberFormat>();

function formatterFor(currency: string) {
  const code = currency.toUpperCase();
  let formatter = formatters.get(code);
  if (!formatter) {
    formatter = new Intl.NumberFormat(MARKET_LOCALE, {
      style: "currency",
      currency: code,
      // Taka is shown with the ৳ sign rather than "BDT".
      currencyDisplay: code === "BDT" ? "narrowSymbol" : "symbol",
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });
    formatters.set(code, formatter);
  }
  return formatter;
}

/** Format an amount in the marketplace currency (BDT by default), e.g. "৳1,250.00". */
export function formatCurrency(amount: number, currency: string = MARKET_CURRENCY) {
  return formatterFor(currency).format(amount);
}
