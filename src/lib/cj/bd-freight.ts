/** CJ freight quote to Bangladesh from the warehouse that can ship there (no database access). */
import { estimateCjFreight, type CjCall, type CjFreightOption, type CjInventory } from "@/lib/cj/catalog";
import { BD_COUNTRY } from "@/lib/cj/bd-delivery";
import { stockCountries } from "@/lib/cj/product-mapper";

/** Best variant (most stock) in a warehouse country, used for the per-item freight quote. */
function freightVid(inventory: CjInventory, variantIds: string[], country: string) {
  let best: { vid: string; stock: number } | null = null;
  for (const vid of variantIds) {
    const stock = inventory.byVariant.get(vid)?.[country] ?? 0;
    if (stock > (best?.stock ?? 0)) best = { vid, stock };
  }
  return best?.vid ?? null;
}

/**
 * Freight to Bangladesh: tries the warehouses with stock (most stock first, up to 3) and uses the first
 * one that has at least one delivery method to Bangladesh.
 */
export async function quoteBangladeshFreight(call: CjCall, inventory: CjInventory, variantIds: string[]) {
  for (const { country } of stockCountries(inventory, variantIds).slice(0, 3)) {
    const vid = freightVid(inventory, variantIds, country);
    if (!vid) continue;
    const quote = await estimateCjFreight(call, vid, country, BD_COUNTRY).catch(() => ({ options: [] as CjFreightOption[], chosen: null }));
    if (quote.options.length) return { sourceCountry: country, options: quote.options };
  }
  return { sourceCountry: stockCountries(inventory, variantIds)[0]?.country ?? null, options: [] as CjFreightOption[] };
}

