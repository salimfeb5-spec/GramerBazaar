/** Realistic CJ catalog fixtures (shapes from the CJ API v2 docs). Test-only. */
import type { MockCatalogProduct } from "@/lib/cj/testing/mock-cj";

export const CJ_IMAGE = (name: string) => `https://cf.cjdropshipping.com/quick/product/${name}.jpg`;

/** USA-warehouse phone case: 3 variants (one with no US stock), dirty CJ description. */
export const PHONE_CASE_PID = "1796078021431009280";
export const phoneCase: MockCatalogProduct = {
  detail: {
    pid: PHONE_CASE_PID,
    productNameEn: "CJ Dropshipping Wholesale Shockproof Clear Phone Case CJSJ1234567",
    productSku: "CJSJ1234567",
    productKeyEn: "Color-Size",
    bigImage: CJ_IMAGE("case-main"),
    productImageSet: [CJ_IMAGE("case-main"), CJ_IMAGE("case-2"), CJ_IMAGE("case-3")],
    productWeight: "45.0",
    packingWeight: "60.0",
    categoryId: "CAT-PHONE",
    categoryName: "Electronics, Phone Accessories / Phone Cases",
    sellPrice: 20,
    description: `<p>Shockproof clear case with raised edges.</p><p><img src="https://cf.cjdropshipping.com/quick/product/desc.jpg"/></p>
      <ul><li>Material: TPU</li><li>Fits: iPhone 15</li></ul>
      <p>Buy more from CJdropshipping at <a href="https://cjdropshipping.com/product/x">our store</a>. Contact supplier on WhatsApp +86 138 0013 8000 or email sales@factory-example.com.</p>
      <p>Visit www.cjdropshipping.com for wholesale price. Package includes 1 case.</p>`,
    variants: [
      { vid: "V-CASE-BLACK-S", pid: PHONE_CASE_PID, variantNameEn: "Black S", variantSku: "CJSJ1234567-Black-S", variantKey: "Black-S", variantLength: 160, variantWidth: 80, variantHeight: 12, variantWeight: 60, variantSellPrice: 20, variantImage: CJ_IMAGE("case-black") },
      { vid: "V-CASE-CLEAR-M", pid: PHONE_CASE_PID, variantNameEn: "Clear M", variantSku: "CJSJ1234567-Clear-M", variantKey: "Clear-M", variantLength: 165, variantWidth: 82, variantHeight: 12, variantWeight: 62, variantSellPrice: 22.5, variantImage: CJ_IMAGE("case-clear") },
      { vid: "V-CASE-PINK-L", pid: PHONE_CASE_PID, variantNameEn: "Pink L", variantSku: "CJSJ1234567-Pink-L", variantKey: "Pink-L", variantLength: 170, variantWidth: 84, variantHeight: 12, variantWeight: 64, variantSellPrice: 21, variantImage: CJ_IMAGE("case-pink") }
    ]
  },
  inventory: {
    inventories: [{ areaEn: "US Warehouse", areaId: 2, countryCode: "US", totalInventoryNum: 37, cjInventoryNum: 37, factoryInventoryNum: 0, countryNameEn: "US Warehouse", stock: null }, { areaEn: "China Warehouse", areaId: 1, countryCode: "CN", totalInventoryNum: 5000, countryNameEn: "China" }],
    variantInventories: [
      { vid: "V-CASE-BLACK-S", inventory: [{ countryCode: "US", totalInventory: 25, cjInventory: 25, factoryInventory: 0, verifiedWarehouse: 1 }, { countryCode: "CN", totalInventory: 2000 }] },
      { vid: "V-CASE-CLEAR-M", inventory: [{ countryCode: "US", totalInventory: 12, cjInventory: 12, factoryInventory: 0, verifiedWarehouse: 1 }] },
      { vid: "V-CASE-PINK-L", inventory: [{ countryCode: "CN", totalInventory: 3000 }] }
    ]
  },
  videos: [
    { videoId: "vid-removed", videoUrl: "https://download-only-api.cjdropshipping.com/old/removed.mp4", videoState: "DELETE_STATE" },
    { videoId: "vid-1", videoUrl: "https://download-only-api.cjdropshipping.com/abc/case.mp4", coverURL: "https://cf.cjdropshipping.com/cover.jpg", videoState: "ON_STATE", duration: 39.5 },
    { videoId: "vid-2", videoUrl: "https://download-only-api.cjdropshipping.com/abc/case-2.mp4", videoState: "ON_STATE" }
  ]
};

/** Single-variant kitchen tool in a US warehouse. */
export const SPATULA_PID = "SPATULA-0001-AAAA";
export const spatula: MockCatalogProduct = {
  detail: {
    pid: SPATULA_PID, productNameEn: "Silicone Kitchen Spatula", productSku: "CJCF7654321", bigImage: CJ_IMAGE("spatula"), productImageSet: [CJ_IMAGE("spatula")],
    productWeight: "80", packingWeight: "95", categoryName: "Home & Garden, Kitchen / Kitchen Tools", sellPrice: 4.5,
    description: "Heat resistant silicone spatula for baking and cooking. Dishwasher safe.",
    variants: [{ vid: "V-SPATULA-1", pid: SPATULA_PID, variantSku: "CJCF7654321-Red", variantKey: "Red", variantLength: 280, variantWidth: 50, variantHeight: 20, variantWeight: 95, variantSellPrice: 4.5 }]
  },
  inventory: { inventories: [{ areaEn: "US Warehouse", countryCode: "US", totalInventoryNum: 140 }], variantInventories: [{ vid: "V-SPATULA-1", inventory: [{ countryCode: "US", totalInventory: 140 }] }] }
};

/** Ships only from China: must be rejected under the USA-only rule. */
export const CHINA_ONLY_PID = "CHINA-ONLY-0001";
export const chinaOnly: MockCatalogProduct = {
  detail: {
    pid: CHINA_ONLY_PID, productNameEn: "LED Desk Lamp", productSku: "CJDZ1111111", bigImage: CJ_IMAGE("lamp"), productImageSet: [CJ_IMAGE("lamp")], sellPrice: 9, description: "Desk lamp with USB charging.",
    variants: [{ vid: "V-LAMP-1", pid: CHINA_ONLY_PID, variantSku: "CJDZ1111111-White", variantKey: "White", variantSellPrice: 9, variantWeight: 400 }]
  },
  inventory: { inventories: [{ areaEn: "China Warehouse", countryCode: "CN", totalInventoryNum: 9000 }], variantInventories: [{ vid: "V-LAMP-1", inventory: [{ countryCode: "CN", totalInventory: 9000 }] }] }
};

/** Different CJ product that reuses a variant id already imported (duplicate safety). */
export const CLASH_PID = "CLASH-PRODUCT-0001";
export const clash: MockCatalogProduct = {
  detail: {
    pid: CLASH_PID, productNameEn: "Bundle Phone Case", productSku: "CJBD2222222", bigImage: CJ_IMAGE("bundle"), productImageSet: [CJ_IMAGE("bundle")], sellPrice: 20, description: "Bundle of phone accessories in one box.",
    variants: [{ vid: "V-CASE-BLACK-S", pid: CLASH_PID, variantSku: "CJBD2222222-Black", variantKey: "Black", variantSellPrice: 20, variantWeight: 60 }]
  },
  inventory: { inventories: [{ countryCode: "US", totalInventoryNum: 5 }], variantInventories: [{ vid: "V-CASE-BLACK-S", inventory: [{ countryCode: "US", totalInventory: 5 }] }] }
};

export function catalogFixtures() {
  return structuredClone({ [PHONE_CASE_PID]: phoneCase, [SPATULA_PID]: spatula, [CHINA_ONLY_PID]: chinaOnly, [CLASH_PID]: clash });
}
