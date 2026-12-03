export type DimensionUnit = "cm" | "ft" | "in";
export type WeightUnit = "g" | "kg" | "lb";

export const DIMENSION_UNITS = {
  cm: { label: "Centimeter", abbr: "cm" },
  ft: { label: "Feet", abbr: "ft" },
  in: { label: "Inch", abbr: "in" }
} as const;

export const WEIGHT_UNITS = {
  g: { label: "Gram", abbr: "g" },
  kg: { label: "Kilogram", abbr: "kg" },
  lb: { label: "Pound", abbr: "lb" }
} as const;

export function convertDimensionToCentimeters(value: number, unit: DimensionUnit): number {
  switch (unit) {
    case "cm":
      return value;
    case "ft":
      return value * 30.48;
    case "in":
      return value * 2.54;
    default:
      return value;
  }
}

export function convertWeightToGrams(value: number, unit: WeightUnit): number {
  switch (unit) {
    case "g":
      return value;
    case "kg":
      return value * 1000;
    case "lb":
      return value * 453.592;
    default:
      return value;
  }
}

export function convertDimensionFromCentimeters(value: number, toUnit: DimensionUnit): number {
  switch (toUnit) {
    case "cm":
      return value;
    case "ft":
      return value / 30.48;
    case "in":
      return value / 2.54;
    default:
      return value;
  }
}

export function convertWeightFromGrams(value: number, toUnit: WeightUnit): number {
  switch (toUnit) {
    case "g":
      return value;
    case "kg":
      return value / 1000;
    case "lb":
      return value / 453.592;
    default:
      return value;
  }
}

export function getShippingDimensionsInCm(
  length?: number | null,
  lengthUnit?: string | null,
  width?: number | null,
  widthUnit?: string | null,
  height?: number | null,
  heightUnit?: string | null
): { length?: number; width?: number; height?: number } {
  const result: { length?: number; width?: number; height?: number } = {};
  
  if (length !== null && length !== undefined) {
    result.length = convertDimensionToCentimeters(length, (lengthUnit as DimensionUnit) || "cm");
  }
  
  if (width !== null && width !== undefined) {
    result.width = convertDimensionToCentimeters(width, (widthUnit as DimensionUnit) || "cm");
  }
  
  if (height !== null && height !== undefined) {
    result.height = convertDimensionToCentimeters(height, (heightUnit as DimensionUnit) || "cm");
  }
  
  return result;
}

export function getShippingWeightInGrams(
  weight?: number | null,
  unit?: string | null
): number | undefined {
  if (weight === null || weight === undefined) return undefined;
  return convertWeightToGrams(weight, (unit as WeightUnit) || "g");
}
