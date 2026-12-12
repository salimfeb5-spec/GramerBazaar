"use client";

import { FormEvent, useState } from "react";
import { PRODUCT_STATUSES, productStatusLabels, type ProductStatus } from "@/lib/product-status";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { RichTextEditor } from "@/components/RichTextEditor";
import { useI18n } from "@/components/I18nProvider";
import { categoryNameLabel } from "@/lib/i18n/categories";
import { subcategoryLabel, type SubcategoryOption } from "@/lib/subcategories";

type CategoryOption = { id: string; name: string };
type ProductVariantDraft = { attributes: Record<string, string>; stock: string; sku: string; priceAdjustment: string };
export type AdminEditableProduct = {
  id: string;
  name: string;
  categoryId: string;
  subcategoryId: string;
  description: string;
  image: string;
  images: string[];
  price: string;
  compareAt: string;
  sku: string;
  brand: string;
  shippingWeight: string;
  itemLength: string;
  itemWidth: string;
  itemHeight: string;
  shippingLength: string;
  shippingWidth: string;
  shippingHeight: string;
  stock: number;
  status: ProductStatus;
  tags: string[];
  variants: ProductVariantDraft[];
};

export function AdminProductEditForm({ product, categories, subcategories = [] }: { product: AdminEditableProduct; categories: CategoryOption[]; subcategories?: SubcategoryOption[] }) {
  const { t, locale } = useI18n();
  // Step 1: main category → Step 2: its subcategories only.
  const [categoryId, setCategoryId] = useState(product.categoryId);
  const [subcategoryId, setSubcategoryId] = useState(product.subcategoryId);
  const subOptions = subcategories.filter((sub) => sub.categoryId === categoryId && (sub.isActive || sub.id === product.subcategoryId));
  const router = useRouter();
  const [variants, setVariants] = useState(product.variants);
  const variantAxes = [...new Set(variants.flatMap((variant) => Object.keys(variant.attributes)))];
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    const formData = new FormData(event.currentTarget);
    formData.set("variants", JSON.stringify(variants.map((variant) => ({
      attributes: Object.fromEntries(Object.entries(variant.attributes).map(([name, value]) => [name.trim(), value.trim()])),
      stock: Number(variant.stock),
      ...(variant.sku.trim() ? { sku: variant.sku.trim() } : {}),
      ...(variant.priceAdjustment !== "" ? { priceAdjustment: Number(variant.priceAdjustment) } : {})
    }))));
    try {
      const response = await fetch(`/api/admin/products/${product.id}`, { method: "PATCH", body: formData });
      const body: unknown = await response.json();
      if (!response.ok) {
        throw new Error(typeof body === "object" && body !== null && "error" in body ? String(body.error) : "Product changes could not be saved.");
      }
      setMessage(t("Product changes saved. Review and approve when ready."));
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Product changes could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  return <form className="admin-product-edit-form" onSubmit={submit}>
    <h3>{t("Edit product before approval")}</h3>
    <div className="admin-edit-grid">
      <label>{t("Product name")}<input name="name" required minLength={3} maxLength={120} defaultValue={product.name} /></label>
      <label>{t("Main Category")}<select name="categoryId" value={categoryId} onChange={(event) => { setCategoryId(event.target.value); setSubcategoryId(""); }} required>{categories.map((category) => <option key={category.id} value={category.id}>{categoryNameLabel(category.name, locale)}</option>)}</select></label>
      <label>{t("Subcategory")}<select name="subcategoryId" value={subcategoryId} onChange={(event) => setSubcategoryId(event.target.value)} disabled={!subOptions.length}><option value="">{subOptions.length ? t("No subcategory") : t("No subcategories in this category")}</option>{subOptions.map((sub) => <option key={sub.id} value={sub.id}>{subcategoryLabel(sub, locale)}</option>)}</select></label>
      <RichTextEditor name="description" label={t("Description")} required className="admin-edit-full" initialHtml={product.description} maxTextLength={10000} />
      <label>{t("Price")}<input name="price" type="number" min="0.01" step="0.01" required defaultValue={product.price} /></label>
      <label>{t("Original Price (Compare Price)")}<input name="compareAt" type="number" min="0.01" step="0.01" defaultValue={product.compareAt} /></label>
      <label>{t("Vendor SKU")}<input name="sku" maxLength={80} defaultValue={product.sku} /></label>
      <label>{t("Brand")}<input name="brand" maxLength={100} defaultValue={product.brand} /></label>
      <label>{t("Package weight (g)")}<input name="shippingWeight" type="number" min="0.001" step="0.001" defaultValue={product.shippingWeight} /></label>
      <label>{t("Item length (cm)")}<input name="itemLength" type="number" min="0.01" step="0.01" defaultValue={product.itemLength} /></label>
      <label>{t("Item width (cm)")}<input name="itemWidth" type="number" min="0.01" step="0.01" defaultValue={product.itemWidth} /></label>
      <label>{t("Item height (cm)")}<input name="itemHeight" type="number" min="0.01" step="0.01" defaultValue={product.itemHeight} /></label>
      <label>{t("Shipping length (cm)")}<input name="shippingLength" type="number" min="0.01" step="0.01" defaultValue={product.shippingLength} /></label>
      <label>{t("Shipping width (cm)")}<input name="shippingWidth" type="number" min="0.01" step="0.01" defaultValue={product.shippingWidth} /></label>
      <label>{t("Shipping height (cm)")}<input name="shippingHeight" type="number" min="0.01" step="0.01" defaultValue={product.shippingHeight} /></label>
      <label>{t("Product status")}<select name="status" defaultValue={product.status}>{PRODUCT_STATUSES.map((status) => <option key={status} value={status}>{t(productStatusLabels[status])}</option>)}</select></label>
      <label>{t("Tags (comma separated)")}<input name="tags" maxLength={1000} defaultValue={product.tags.join(", ")} /></label>
      <label className="admin-edit-full">{t("Replace product images (optional)")}<input name="images" type="file" accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp" multiple /><small>{t("Uploading images replaces the current gallery. JPG, PNG, or WEBP; up to 7 images, 5 MB each.")}</small></label>
    </div>
    <div className="admin-product-gallery">{product.images.length ? product.images.map((image, index) => <Image key={`${product.id}-admin-image-${index}`} src={image} alt={`${product.name} current image ${index + 1}`} width={120} height={90} unoptimized />) : <Image src={product.image} alt={`${product.name} current image`} width={120} height={90} unoptimized />}</div>
    <section className="admin-variant-editor">
      <div className="admin-variant-heading"><div><h4>{t("Product options and inventory")}</h4><p>{t("Each row represents one combination of the vendor’s option types.")}</p></div><button className="button-outline" type="button" disabled={variants.length >= 50 || !variantAxes.length} onClick={() => setVariants((current) => [...current, { attributes: Object.fromEntries(variantAxes.map((axis) => [axis, ""])), stock: "0", sku: "", priceAdjustment: "" }])}>{t("+ Add variant")}</button></div>
      {variants.map((variant, index) => <div className="variant-row" key={`${index}-${Object.values(variant.attributes).join("-")}`}>
        {variantAxes.map((axis) => <label key={axis}>{axis}<input value={variant.attributes[axis] ?? ""} maxLength={80} required onChange={(event) => { const value = event.currentTarget.value; setVariants((current) => current.map((item, row) => row === index ? { ...item, attributes: { ...item.attributes, [axis]: value } } : item)); }} /></label>)}
        <label>{t("Inventory")}<input type="number" min="0" max="100000" step="1" value={variant.stock} required onChange={(event) => { const stock = event.currentTarget.value; setVariants((current) => current.map((item, row) => row === index ? { ...item, stock } : item)); }} /></label>
        <label>{t("Variant SKU")}<input maxLength={80} value={variant.sku} onChange={(event) => { const sku = event.currentTarget.value; setVariants((current) => current.map((item, row) => row === index ? { ...item, sku } : item)); }} /></label>
        <label>{t("Price adjustment")}<input type="number" step="0.01" value={variant.priceAdjustment} onChange={(event) => { const priceAdjustment = event.currentTarget.value; setVariants((current) => current.map((item, row) => row === index ? { ...item, priceAdjustment } : item)); }} /></label>
        <button className="button-outline" type="button" onClick={() => setVariants((current) => current.filter((_, row) => row !== index))}>{t("Remove")}</button>
      </div>)}
      {!variants.length && <label>{t("Inventory quantity")}<input name="stock" type="number" min="0" max="100000" step="1" defaultValue={product.stock} required /></label>}
      {variants.length > 0 && <input type="hidden" name="stock" value={variants.reduce((total, item) => total + (Number(item.stock) || 0), 0)} />}
    </section>
    {error && <p className="form-error" role="alert">{t(error)}</p>}
    {message && <p className="form-success" role="status">{t(message)}</p>}
    <button className="button-primary" type="submit" disabled={busy}>{busy ? t("Saving changes…") : t("Save Changes")}</button>
  </form>;
}
