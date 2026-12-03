/**
 * Unit conversion utilities for shipping dimensions and weight.
 * Converts vendor-entered units to carrier-required units (CM for dimensions, grams for weight).
 */

export type DimensionUnit = "cm" | "ft" | "in";
export type WeightUnit = "g" | "kg" | "lb";

export function convertWeight(value: number, fromUnit: WeightUnit): number {
  switch (fromUnit) {
    case "g":
      return value;
    case "kg":
      return value * 1000;
    case "lb":
      return value * 453.592;
  }
}

export interface ShippingDimensions {
  length?: number;
  width?: number;
  height?: number;
  weight?: number;
  lengthUnit?: DimensionUnit;
  widthUnit?: DimensionUnit;
  heightUnit?: DimensionUnit;
  weightUnit?: WeightUnit;
}

