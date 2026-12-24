/**
 * Product size vs package size, kept separate everywhere they are shown:
 *   - Product dimensions: the item itself (itemLength/itemWidth/itemHeight, always cm).
 *   - Package dimensions: the shipping box (shippingLength/Width/Height in lengthUnit, default cm).
 *   - Shipping weight: shippingWeight in weightUnit (default g).
 */
type Num = number | string | { toString(): string } | null | undefined;
export type DimensionSource = {
  itemLength?: Num; itemWidth?: Num; itemHeight?: Num;
  shippingLength?: Num; shippingWidth?: Num; shippingHeight?: Num;
  shippingWeight?: Num; lengthUnit?: string | null; weightUnit?: string | null;
};

const value = (input: Num) => {
  if (input === null || input === undefined || input === "") return null;
  const number = Number(String(input));
  return Number.isFinite(number) && number > 0 ? number : null;
};
const tidy = (number: number) => String(Math.round(number * 100) / 100);
const triple = (a: Num, b: Num, c: Num, unit: string) => {
  const parts = [value(a), value(b), value(c)];
  if (parts.every((part) => part === null)) return null;
  return `${parts.map((part) => part === null ? "—" : tidy(part)).join(" × ")} ${unit}`;
};
const lengthUnit = (unit: string | null | undefined) => unit === "in" ? "in" : unit === "mm" ? "mm" : unit === "m" ? "m" : "cm";
const weightUnit = (unit: string | null | undefined) => unit === "kg" ? "kg" : unit === "lb" ? "lb" : unit === "oz" ? "oz" : "g";

export function productDimensions(source: DimensionSource) {
  return triple(source.itemLength, source.itemWidth, source.itemHeight, "cm");
}
export function packageDimensions(source: DimensionSource) {
  return triple(source.shippingLength, source.shippingWidth, source.shippingHeight, lengthUnit(source.lengthUnit));
}
export function shippingWeight(source: DimensionSource) {
  const weight = value(source.shippingWeight);
  return weight === null ? null : `${tidy(weight)} ${weightUnit(source.weightUnit)}`;
}

/** Labelled rows for display; rows without a value are left out. Labels are English keys for t(). */
export function dimensionRows(source: DimensionSource, options: { includePackage?: boolean } = {}) {
  const rows: Array<{ label: string; value: string }> = [];
  const item = productDimensions(source);
  if (item) rows.push({ label: "Product dimensions (L × W × H)", value: item });
  if (options.includePackage !== false) {
    const box = packageDimensions(source);
    if (box) rows.push({ label: "Package dimensions (L × W × H)", value: box });
    const weight = shippingWeight(source);
    if (weight) rows.push({ label: "Shipping weight", value: weight });
  }
  return rows;
}

/** One compact line for order and cart rows: "Product 20 × 10 × 5 cm · Package 25 × 15 × 8 cm · 500 g". */
export function dimensionSummary(source: DimensionSource, t: (text: string) => string = (text) => text, options: { includePackage?: boolean } = {}) {
  const parts: string[] = [];
  const item = productDimensions(source);
  if (item) parts.push(`${t("Product")}: ${item}`);
  if (options.includePackage !== false) {
    const box = packageDimensions(source);
    if (box) parts.push(`${t("Package")}: ${box}`);
    const weight = shippingWeight(source);
    if (weight) parts.push(`${t("Weight")}: ${weight}`);
  }
  return parts.join(" · ");
}
