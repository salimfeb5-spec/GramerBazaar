"use client";

import { FormEvent, Fragment, useRef, useState } from "react";
import NextImage from "next/image";
import { useRouter } from "next/navigation";
import { Check, Pencil, X } from "lucide-react";
import { calculateProductPricing } from "@/lib/product-pricing";
import { ShippingEstimator } from "@/components/ShippingEstimator";
import { RichTextEditor, descriptionTextLength } from "@/components/RichTextEditor";
import { PromoBadgePicker } from "@/components/PromoBadgePicker";
import { formatCurrency } from "@/lib/currency";
import { useI18n } from "@/components/I18nProvider";
import { subcategoryLabel, type SubcategoryOption } from "@/lib/subcategories";

type CategoryOption = { id: string; name: string };
type ProductVariantDraft = { attributes: Record<string, string>; stock: string; sku: string; priceAdjustment: string };
type EditableProduct = {
  id: string;
  name: string;
  description: string;
  categoryId: string;
  gender: string | null;
  ageGroup: string | null;
  stock: number;
  vendorPrice: number;
  shippingIncluded: boolean;
  promoBadge?: string | null;
  itemLength?: number | null;
  itemWidth?: number | null;
  itemHeight?: number | null;
  shippingLength?: number | null;
  shippingWidth?: number | null;
  shippingHeight?: number | null;
  shippingWeight?: number | null;
  sku: string | null;
  lengthUnit?: string;
  widthUnit?: string;
  heightUnit?: string;
  weightUnit?: string;
  variants: { size?: string; color?: string; attributes?: Record<string, string>; stock: number; sku?: string | null; priceAdjustment?: number | null }[];
  images: { id?: string; src: string }[];
  video?: { id: string; src: string; fileName: string };
};
type ProductImageDraft = {
  id: string;
  file: File | null;
  existingMediaId?: string;
  existingSrc?: string;
  previewUrl: string;
  rotate: number;
  brightness: number;
  contrast: number;
  cropZoom: number;
  cropX: number;
  cropY: number;
};
type UploadedProductVideo = { publicId: string; url: string; fileName: string };

const imageTypes = new Set(["image/jpeg", "image/png", "image/webp"]);
const defaultSizes = [
  "S",
  "M",
  "L",
  "XL",
  "XXL",
  "38",
  "40",
  "42",
  "44",
  "46",
  "48",
  "50",
  "52",
  "Free Size",
  "Custom Size"
];
// Gender / Age group only apply to clothing-type categories
// (Men's Clothing, Women's Clothing, Kids Clothing, Fashion, Shoes, Apparel, Footwear).
const apparelCategoryPattern = /cloth|fashion|shoe|apparel|footwear/i;
function isApparelCategory(name: string | undefined) {
  return Boolean(name && apparelCategoryPattern.test(name));
}
const variantCellStyle = { padding: "0.35rem", verticalAlign: "top" } as const;
const variantInputStyle = { width: "100%", minWidth: 0, boxSizing: "border-box" } as const;
// The save API needs every variant to share the same option names with non-empty values.
// Optional cells left blank are sent as this filler and shown blank again when editing.
const blankOptionValue = "Standard";
const fallbackOptionName = "Variant";
type VariantPayload = { attributes: Record<string, string>; stock: number; sku?: string; priceAdjustment?: number };
function buildVariantPayload(rows: ProductVariantDraft[]): VariantPayload[] {
  const axes: string[] = [];
  rows.forEach((row) => Object.entries(row.attributes).forEach(([axis, value]) => {
    const name = axis.trim();
    if (name && name !== fallbackOptionName && value.trim() && !axes.includes(name)) axes.push(name);
  }));
  return rows.map((row, index) => {
    const values = Object.fromEntries(Object.entries(row.attributes).map(([axis, value]) => [axis.trim(), value.trim()]));
    const attributes: Record<string, string> = axes.length
      ? Object.fromEntries(axes.map((axis) => [axis, values[axis] || blankOptionValue]))
      : { [fallbackOptionName]: String(index + 1) };
    const stock = row.stock.trim() === "" ? 0 : Number(row.stock);
    return {
      attributes,
      stock,
      ...(row.sku.trim() ? { sku: row.sku.trim() } : {}),
      ...(row.priceAdjustment.trim() !== "" ? { priceAdjustment: Number(row.priceAdjustment) } : {})
    };
  });
}
function draftAttributesFromSaved(attributes: Record<string, string>) {
  return Object.fromEntries(Object.entries(attributes)
    .filter(([axis]) => axis !== fallbackOptionName)
    .map(([axis, value]) => [axis, value === blankOptionValue ? "" : value]));
}
/** Stored units are "IN"/"CM"/"FT" and "g"/"kg"/"lb"; option values are lowercase. */
function normalizeUnit(value: string | null | undefined, allowed: string[], fallback: string) {
  const unit = (value ?? "").trim().toLowerCase();
  return allowed.includes(unit) ? unit : fallback;
}
function readImage(url: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("This image could not be opened."));
    image.src = url;
  });
}

function sharpenImage(context: CanvasRenderingContext2D, width: number, height: number) {
  context.resetTransform();
  context.filter = "none";
  for (let top = 0; top < height; top += 256) {
    const start = Math.max(0, top - 1);
    const end = Math.min(height, top + 257);
    const source = context.getImageData(0, start, width, end - start);
    const rows = Math.min(256, height - top);
    const result = context.createImageData(width, rows);
    for (let y = 0; y < rows; y++) {
      const sourceY = top + y - start;
      for (let x = 0; x < width; x++) {
        const index = (sourceY * width + x) * 4;
        const output = (y * width + x) * 4;
        for (let channel = 0; channel < 3; channel++) {
          const value = source.data[index + channel];
          const left = source.data[index + channel - (x > 0 ? 4 : 0)];
          const right = source.data[index + channel + (x < width - 1 ? 4 : 0)];
          const above = source.data[index + channel - (sourceY > 0 ? width * 4 : 0)];
          const below = source.data[index + channel + (sourceY < end - start - 1 ? width * 4 : 0)];
          result.data[output + channel] = value + 0.15 * (4 * value - left - right - above - below);
        }
        result.data[output + 3] = source.data[index + 3];
      }
    }
    context.putImageData(result, 0, top);
  }
}

async function prepareImage(draft: ProductImageDraft, enhance = false): Promise<File> {
  if (!draft.file) throw new Error("Existing images must be re-uploaded before editing.");
  const image = await readImage(draft.previewUrl);
  const zoom = draft.cropZoom / 100;
  const cropWidth = image.naturalWidth / zoom;
  const cropHeight = image.naturalHeight / zoom;
  const sourceX = (image.naturalWidth - cropWidth) * draft.cropX / 100;
  const sourceY = (image.naturalHeight - cropHeight) * draft.cropY / 100;
  const quarterTurn = Math.abs(draft.rotate) % 180 === 90;
  const canvas = document.createElement("canvas");
  const width = quarterTurn ? cropHeight : cropWidth;
  const height = quarterTurn ? cropWidth : cropHeight;
  const scale = enhance ? Math.max(1, Math.min(3840 / Math.max(width, height), Math.sqrt(8294400 / (width * height)))) : 1;
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Your browser could not edit this image.");
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.filter = `brightness(${draft.brightness}%) contrast(${draft.contrast}%)`;
  context.translate(canvas.width / 2, canvas.height / 2);
  context.rotate(draft.rotate * Math.PI / 180);
  context.drawImage(image, sourceX, sourceY, cropWidth, cropHeight, -cropWidth * scale / 2, -cropHeight * scale / 2, cropWidth * scale, cropHeight * scale);
  if (enhance) sharpenImage(context, canvas.width, canvas.height);
  const type = draft.file.type === "image/png" ? "image/png" : draft.file.type === "image/webp" ? "image/webp" : "image/jpeg";
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((result) => result ? resolve(result) : reject(new Error("The edited image could not be saved.")), type, 0.92);
  });
  if (blob.type !== type) throw new Error("Your browser cannot save this image format. Please use another browser or image format.");
  if (blob.size > 5 * 1024 * 1024) throw new Error("The edited image exceeds the 5 MB upload limit. Try a smaller image or less detail.");
  const extension = type === "image/png" ? ".png" : type === "image/webp" ? ".webp" : ".jpg";
  return new File([blob], `${draft.file.name.replace(/\.[^.]+$/, "")}${extension}`, { type });
}

/** Admin → Add Product: the same form, creating the product in any existing store. */
export type AdminProductFormMode = { stores: { id: string; name: string; addressMissing?: string[] }[]; defaultStoreId?: string; subcategories: SubcategoryOption[]; publishNow: boolean };

export function VendorProductForm({ categories, commissionRate, product, shippingAddressProblems = [], admin }: { categories: CategoryOption[]; commissionRate: number; product?: EditableProduct; shippingAddressProblems?: string[]; admin?: AdminProductFormMode }) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const [images, setImages] = useState<ProductImageDraft[]>(() => product?.images.map((image, index) => ({
    id: image.id ?? `existing-${index}`,
    file: null,
    ...(image.id ? { existingMediaId: image.id } : {}),
    existingSrc: image.src,
    previewUrl: image.src,
    rotate: 0,
    brightness: 100,
    contrast: 100,
    cropZoom: 100,
    cropX: 50,
    cropY: 50
  })) ?? []);
  const [editingImageId, setEditingImageId] = useState<string | null>(null);
  const [enhancingImageId, setEnhancingImageId] = useState<string | null>(null);
  const [enhancementMessage, setEnhancementMessage] = useState<{ id: string; text: string } | null>(null);
  const initialVariants = product?.variants.map((variant) => ({
    attributes: draftAttributesFromSaved(variant.attributes && Object.keys(variant.attributes).length
      ? variant.attributes
      : { ...(variant.size ? { Size: variant.size } : {}), ...(variant.color ? { Color: variant.color } : {}) }),
    stock: String(variant.stock),
    sku: variant.sku ?? "",
    priceAdjustment: variant.priceAdjustment === null || variant.priceAdjustment === undefined ? "" : String(variant.priceAdjustment)
  })) ?? [];
  const [variantAxes] = useState<string[]>([
  "Design",
  "Size",
  "Color"
]);
  const [variants, setVariants] = useState<ProductVariantDraft[]>(initialVariants);
  const [inventoryType, setInventoryType] = useState<"simple" | "variants">(initialVariants.length > 0 ? "variants" : "simple");
  const [categoryId, setCategoryId] = useState(product?.categoryId ?? "");
  const [subcategoryId, setSubcategoryId] = useState("");
  const [storeId, setStoreId] = useState(admin?.defaultStoreId ?? "");
  const selectedStore = admin?.stores.find((store) => store.id === storeId);
  // Admin mode: the chosen store's ship-from address, not the signed-in user's.
  const addressProblems = admin ? selectedStore?.addressMissing ?? [] : shippingAddressProblems;
  const adminSubcategories = admin ? admin.subcategories.filter((sub) => sub.categoryId === categoryId && sub.isActive) : [];
  const [shippingIncluded, setShippingIncluded] = useState(product?.shippingIncluded ?? true);
  const showApparelFields = isApparelCategory(categories.find((category) => category.id === categoryId)?.name);
  // Simple Product mode never sends variants, even if rows were typed before switching modes.
  const activeVariants = inventoryType === "variants" ? variants : [];

  function emptyVariantRow(): ProductVariantDraft {
    return { attributes: { Design: "", Size: "", Color: "" }, stock: "", sku: "", priceAdjustment: "" };
  }

  function updateVariant(index: number, changes: Partial<ProductVariantDraft>) {
    setVariants((current) => current.map((item, row) => row === index ? { ...item, ...changes } : item));
    if ("stock" in changes) clearFieldError(`variant-stock-${index}`);
    if ("sku" in changes) clearFieldError(`variant-sku-${index}`);
    if ("priceAdjustment" in changes) clearFieldError(`variant-price-${index}`);
    clearFieldError(`variant-${index}`);
    clearFieldError("variants");
  }

  function updateVariantAttribute(index: number, axis: string, value: string) {
    setVariants((current) => current.map((item, row) => row === index ? { ...item, attributes: { ...item.attributes, [axis]: value } } : item));
    clearFieldError(`variant-${index}`);
    clearFieldError("variants");
  }

  function chooseInventoryType(type: "simple" | "variants") {
    setInventoryType(type);
    clearFieldError("variants");
    clearFieldError("stock");
    if (type === "variants" && variants.length === 0) setVariants([emptyVariantRow()]);
  }
  const [vendorPrice, setVendorPrice] = useState(product ? String(product.vendorPrice) : "");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [videoUpload, setVideoUpload] = useState<UploadedProductVideo | null>(null);
  const [removeExistingVideo, setRemoveExistingVideo] = useState(false);
  const [videoProgress, setVideoProgress] = useState<number | null>(null);
  const [videoUploading, setVideoUploading] = useState(false);
  const [videoError, setVideoError] = useState("");
  const galleryRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const pricing = calculateProductPricing(Number(vendorPrice) || 0, commissionRate);
  const videoPreview = videoUpload?.url ?? (product?.video && !removeExistingVideo ? product.video.src : null);

  async function responseJson(response: Response) {
    if (!response.headers.get("content-type")?.toLowerCase().includes("application/json")) return null;
    try {
      return await response.json() as unknown;
    } catch {
      return null;
    }
  }

  function responseMessage(body: unknown, fallback: string) {
    return typeof body === "object" && body !== null && "error" in body ? String(body.error) : fallback;
  }

  function clearFieldError(field: string) {
    setFieldErrors((current) => {
      if (!current[field]) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
  }

  function addImages(files: File[]) {
    const accepted = files.filter((file) => imageTypes.has(file.type) && file.size > 0 && file.size <= 5 * 1024 * 1024);
    if (accepted.length !== files.length) setError(t("Images must be JPG, JPEG, PNG, or WEBP files no larger than 5 MB each."));
    if (accepted.length) clearFieldError("images");
    const remaining = Math.max(0, 7 - images.length);
    if (accepted.length > remaining) setError(t("You can upload up to 7 product images."));
    const additions = accepted.slice(0, remaining).map((file) => ({
      id: crypto.randomUUID(),
      file,
      previewUrl: URL.createObjectURL(file),
      rotate: 0,
      brightness: 100,
      contrast: 100,
      cropZoom: 100,
      cropX: 50,
      cropY: 50
    }));
    setImages((current) => {
      const currentIds = new Set(current.map((image) => image.id));
      const newImages = additions.filter((image) => !currentIds.has(image.id));
      return [...current, ...newImages].slice(0, 7);
    });
  }

  function updateImage(id: string, changes: Partial<ProductImageDraft>) {
    setImages((current) => current.map((image) => image.id === id ? { ...image, ...changes } : image));
  }

  async function enhanceImage(image: ProductImageDraft) {
    setError("");
    setEnhancementMessage(null);
    setEnhancingImageId(image.id);
    try {
      const file = await prepareImage(image, true);
      const previewUrl = URL.createObjectURL(file);
      setImages((current) => current.map((item) => item.id === image.id ? { ...item, file, previewUrl, rotate: 0, brightness: 100, contrast: 100, cropZoom: 100, cropX: 50, cropY: 50 } : item));
      URL.revokeObjectURL(image.previewUrl);
      setEnhancementMessage({ id: image.id, text: "High quality version created. Upscaling cannot restore missing image detail." });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The image could not be enhanced.");
    } finally {
      setEnhancingImageId(null);
    }
  }

  function removeImage(id: string) {
    const imageToRemove = images.find((image) => image.id === id);
    if (imageToRemove && !imageToRemove.file && !window.confirm(t("Remove this existing product image? Save your changes to apply the removal."))) return;
    setEditingImageId((current) => current === id ? null : current);
    setImages((current) => {
      const target = current.find((image) => image.id === id);
      if (target?.file) URL.revokeObjectURL(target.previewUrl);
      return current.filter((image) => image.id !== id);
    });
  }

  function moveImage(index: number, direction: -1 | 1) {
    setImages((current) => {
      const target = index + direction;
      if (target < 0 || target >= current.length) return current;
      const next = [...current];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }

  function moveImageTo(sourceId: string, targetId: string) {
    if (sourceId === targetId) return;
    setImages((current) => {
      const sourceIndex = current.findIndex((image) => image.id === sourceId);
      const targetIndex = current.findIndex((image) => image.id === targetId);
      if (sourceIndex < 0 || targetIndex < 0) return current;
      const next = [...current];
      const [moved] = next.splice(sourceIndex, 1);
      next.splice(targetIndex, 0, moved);
      return next;
    });
  }


  async function uploadVideo(file: File) {
    setVideoError("");
    setError("");
    if (file.type !== "video/mp4" || !file.name.toLowerCase().endsWith(".mp4") || file.size === 0 || file.size > 10 * 1024 * 1024) {
      setVideoError(t("Product videos must be MP4 files no larger than 10 MB."));
      return;
    }

    setVideoUploading(true);
    setVideoProgress(0);
    try {
      const signatureResponse = await fetch("/api/vendor/media/video-signature", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({})
      });
      const signatureBody = await responseJson(signatureResponse);
      if (!signatureResponse.ok) throw new Error(responseMessage(signatureBody, "Video storage is unavailable. Please try again later."));
      if (typeof signatureBody !== "object" || signatureBody === null) throw new Error("The video upload service returned an invalid response.");
      const signature = signatureBody as Record<string, unknown>;
      if (["cloudName", "apiKey", "timestamp", "publicId", "allowedFormats", "signature"].some((key) => typeof signature[key] !== "string" && typeof signature[key] !== "number")) {
        throw new Error("The video upload service returned an invalid signature.");
      }

      const payload = new FormData();
      payload.append("file", file);
      payload.append("api_key", String(signature.apiKey));
      payload.append("timestamp", String(signature.timestamp));
      payload.append("public_id", String(signature.publicId));
      payload.append("allowed_formats", String(signature.allowedFormats));
      payload.append("signature", String(signature.signature));
      const result = await new Promise<UploadedProductVideo>((resolve, reject) => {
        const request = new XMLHttpRequest();
        request.open("POST", `https://api.cloudinary.com/v1_1/${encodeURIComponent(String(signature.cloudName))}/video/upload`);
        request.timeout = 120000;
        request.upload.onprogress = (event) => {
          if (event.lengthComputable) setVideoProgress(Math.round(event.loaded / event.total * 100));
        };
        request.onerror = () => reject(new Error("The video could not reach secure storage. Check your connection and try again."));
        request.ontimeout = () => reject(new Error("The video upload timed out. Try again with a smaller file."));
        request.onload = () => {
          const contentType = request.getResponseHeader("content-type")?.toLowerCase() ?? "";
          let body: unknown = null;
          if (contentType.includes("application/json")) {
            try {
              body = JSON.parse(request.responseText) as unknown;
            } catch {
              body = null;
            }
          }
          if (request.status < 200 || request.status >= 300) {
            const cloudinaryError = typeof body === "object" && body !== null && "error" in body && typeof body.error === "object" && body.error !== null && "message" in body.error
              ? String(body.error.message)
              : "Cloud storage rejected the video. Check that it is a valid MP4 file no larger than 10 MB.";
            reject(new Error(cloudinaryError));
            return;
          }
          if (typeof body !== "object" || body === null || !("secure_url" in body) || !("public_id" in body) || !("format" in body) || body.format !== "mp4" || !("resource_type" in body) || body.resource_type !== "video") {
            reject(new Error("Cloud storage did not confirm a valid MP4 video."));
            return;
          }
          resolve({ url: String(body.secure_url), publicId: String(body.public_id), fileName: file.name });
        };
        request.send(payload);
      });
      setVideoUpload(result);
      setRemoveExistingVideo(false);
      setVideoProgress(100);
    } catch (caught) {
      setVideoError(caught instanceof Error ? caught.message : "The video could not be uploaded.");
      setVideoProgress(null);
    } finally {
      setVideoUploading(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setMessage("");
    if (videoUploading) {
      setError(t("Wait for the video upload to finish before saving the product."));
      return;
    }
    const form = event.currentTarget;
    const formData = new FormData(form);
    const nextErrors: Record<string, string> = {};
    if (!String(formData.get("categoryId") ?? "").trim()) nextErrors.categoryId = "Category required.";
    if (!shippingIncluded && addressProblems.length) {
      nextErrors.shippingAddress = admin
        ? t("The store \"{store}\" has no complete shipping address, so delivery cost cannot be calculated. Missing: {missing}. Add it in Admin → Stores → Manage store → Store details, or tick \"Shipping Cost Included\".", { store: selectedStore?.name ?? "", missing: addressProblems.map((field) => t(field)).join(", ") })
        : `Shipping rates cannot be calculated until your shipping address is completed. Missing: ${shippingAddressProblems.join(", ")}.`;
    }
    if (!shippingIncluded) {
      const packageValues = ["shippingLength", "shippingWidth", "shippingHeight", "shippingWeight"].map((name) => Number(String(formData.get(name) ?? "").trim()));
      if (packageValues.some((value) => !Number.isFinite(value) || value <= 0)) {
        nextErrors.shippingPackage = "Shipping is not included, so enter the package length, width, height and weight. Customers are charged shipping from these.";
      }
    }
    const name = String(formData.get("name") ?? "").trim();
    if (!name) nextErrors.name = "Product name required.";
    else if (name.length < 3) nextErrors.name = "Product name must be at least 3 characters.";
    if (inventoryType === "variants" && activeVariants.length === 0) {
      nextErrors.variants = "Add at least one product row, or choose Simple Product.";
    } else if (activeVariants.length === 0) {
      const rawStock = String(formData.get("stock") ?? "").trim();
      const stock = rawStock ? Number(rawStock) : 0;
      if (!Number.isInteger(stock) || stock < 0) nextErrors.stock = "Enter a valid inventory quantity.";
    } else {
      // Only stock (whole number, 0 or more; blank = 0) and price difference (if entered) are checked.
      // Design / Model, Size, Color and SKU are optional.
      const payload = buildVariantPayload(activeVariants);
      const rowErrors: Record<number, string[]> = {};
      const addRowError = (index: number, text: string) => { (rowErrors[index] ??= []).push(text); };
      activeVariants.forEach((variant, index) => {
        const stock = payload[index].stock;
        if (!Number.isInteger(stock) || stock < 0) {
          nextErrors[`variant-stock-${index}`] = "1";
          addRowError(index, "Stock must be a whole number (0 or more).");
        }
        const adjustment = variant.priceAdjustment.trim();
        if (adjustment !== "" && (!Number.isFinite(Number(adjustment)) ||
          Math.round(Number(adjustment) * 100) !== Number(adjustment) * 100 ||
          Number(vendorPrice) + Number(adjustment) <= 0)) {
          nextErrors[`variant-price-${index}`] = "1";
          addRowError(index, "Price Diff must be in Taka and paisa and keep the price above ৳0.");
        }
      });
      const seenCombinations = new Map<string, number>();
      payload.forEach((variant, index) => {
        const key = Object.entries(variant.attributes).map(([axis, value]) => `${axis.toLowerCase()}|${value.toLowerCase()}`).sort().join("\u0001");
        const first = seenCombinations.get(key);
        if (first === undefined) seenCombinations.set(key, index);
        else addRowError(index, `Same Design / Size / Color as row ${first + 1}. Change one of them or merge the stock into row ${first + 1}.`);
      });
      const seenSkus = new Map<string, number>();
      payload.forEach((variant, index) => {
        if (!variant.sku) return;
        const sku = variant.sku.toLowerCase();
        const first = seenSkus.get(sku);
        if (first === undefined) seenSkus.set(sku, index);
        else {
          nextErrors[`variant-sku-${index}`] = "1";
          addRowError(index, `SKU is already used in row ${first + 1}.`);
        }
      });
      Object.entries(rowErrors).forEach(([index, texts]) => { nextErrors[`variant-${index}`] = texts.join(" "); });
      if (activeVariants.length > 50) nextErrors.variants = "You can add up to 50 variants.";
      if (payload.reduce((total, variant) => total + (Number.isFinite(variant.stock) ? variant.stock : 0), 0) > 100000) nextErrors.variants = "Total inventory cannot exceed 100,000 units.";
    }
    if (!Number.isFinite(Number(vendorPrice)) || Number(vendorPrice) <= 0) nextErrors.vendorPrice = "Vendor price required.";
    const descriptionLength = descriptionTextLength(String(formData.get("description") ?? ""));
    if (!descriptionLength) nextErrors.description = "Description required.";
    else if (descriptionLength < 10) nextErrors.description = "Description must be at least 10 characters.";
    else if (descriptionLength > 10000) nextErrors.description = "Description can be up to 10,000 characters.";
    if (images.length < 1) nextErrors.images = "At least 1 image required.";
    if (Object.keys(nextErrors).length) {
      setFieldErrors(nextErrors);
      if (nextErrors.shippingAddress) {
        setError(nextErrors.shippingAddress);
        document.getElementById("shippingAddress-error")?.scrollIntoView({ behavior: "smooth", block: "center" });
      }
      const firstInvalid = form.querySelector<HTMLElement>('[aria-invalid="true"]');
      firstInvalid?.focus();
      return;
    }
    setFieldErrors({});
    setBusy(true);
    try {
      const newImages = images.filter((image) => image.file);
      const preparedImages = await Promise.all(newImages.map((image) => prepareImage(image)));
      preparedImages.forEach((file) => formData.append("images", file));
      formData.set("imageOrder", JSON.stringify(images.map((image) => image.file
        ? { kind: "new", index: newImages.findIndex((entry) => entry.id === image.id) }
        : image.existingMediaId
          ? { kind: "existing", id: image.existingMediaId }
          : { kind: "existing-url", url: image.existingSrc ?? "" })));
      const variantData = buildVariantPayload(activeVariants);
      formData.set("variants", JSON.stringify(variantData));
      if (videoUpload) formData.set("videoUpload", JSON.stringify(videoUpload));
      formData.set("removeVideo", String(removeExistingVideo));
      formData.set("shippingIncluded", shippingIncluded ? "true" : "false");
      // One unit selector covers all three package sides.
      const packageUnit = String(formData.get("lengthUnit") ?? "cm");
      formData.set("widthUnit", packageUnit);
      formData.set("heightUnit", packageUnit);
      const rawStock = String(formData.get("stock") ?? "").trim();
      formData.set("stock", String(variantData.length ? variantData.reduce((total, variant) => total + variant.stock, 0) : rawStock || 0));
      const endpoint = admin ? "/api/admin/store-products" : product ? `/api/vendor/products/${product.id}` : "/api/vendor/products";
      const response = await fetch(endpoint, { method: product && !admin ? "PATCH" : "POST", body: formData });
      const body = await responseJson(response);
      if (!response.ok) throw new Error(responseMessage(body, `We could not save the product (HTTP ${response.status}).`));
      form.reset();
      images.filter((image) => image.file).forEach((image) => URL.revokeObjectURL(image.previewUrl));
      setImages([]);
      setEditingImageId(null);
      setVariants([]);
      setInventoryType("simple");
      setShippingIncluded(product?.shippingIncluded ?? true);
      setCategoryId(product?.categoryId ?? "");
      setVendorPrice("");
      setVideoUpload(null);
      setRemoveExistingVideo(false);
      setVideoProgress(null);
      setVideoError("");
      setSubcategoryId("");
      setMessage(admin ? (admin.publishNow ? "Product published in the selected store." : "Product saved and waiting for approval.") : product ? "Changes submitted for admin approval." : "Product submitted for review.");
      if (product) {
        router.push("/vendor/products");
        // Drop cached pages so reopening the editor loads the values just saved.
        router.refresh();
      } else router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "We could not save the product.");
    } finally {
      setBusy(false);
    }
  }

  return <form className="vendor-product-form" noValidate onSubmit={submit}>
    <h2>{product ? t("Edit product") : t("Add a product")}</h2>
    <div className="field-grid">
      {admin ? <label className="field-grid-full">{t("Store")}<select name="vendorId" required value={storeId} onChange={(event) => { setStoreId(event.currentTarget.value); clearFieldError("shippingAddress"); }}><option value="" disabled>{t("Select a store")}</option>{admin.stores.map((store) => <option key={store.id} value={store.id}>{store.name}</option>)}</select><small>{admin.publishNow ? t("Master Admin: the product is published straight away.") : t("Sub-Admin: the product is saved and waits for approval.")}</small></label> : null}
      <label>{t("Category")}<select name="categoryId" required defaultValue={product?.categoryId ?? ""} aria-invalid={Boolean(fieldErrors.categoryId)} aria-describedby={fieldErrors.categoryId ? "categoryId-error" : undefined} onChange={(event) => { setCategoryId(event.currentTarget.value); setSubcategoryId(""); clearFieldError("categoryId"); }}><option value="" disabled>{t("Select a category")}</option>{categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select>{fieldErrors.categoryId && <span id="categoryId-error" className="field-error-message">{fieldErrors.categoryId}</span>}</label>
      {admin ? <label>{t("Subcategory")}<select name="subcategoryId" value={subcategoryId} onChange={(event) => setSubcategoryId(event.currentTarget.value)} disabled={!adminSubcategories.length}><option value="">{adminSubcategories.length ? t("No subcategory") : t("No subcategories in this category")}</option>{adminSubcategories.map((sub) => <option key={sub.id} value={sub.id}>{subcategoryLabel(sub, locale)}</option>)}</select></label> : null}
      <label>{t("Product name")}<input name="name" required minLength={3} maxLength={120} defaultValue={product?.name ?? ""} aria-invalid={Boolean(fieldErrors.name)} aria-describedby={fieldErrors.name ? "name-error" : undefined} onChange={() => clearFieldError("name")} />{fieldErrors.name && <span id="name-error" className="field-error-message">{fieldErrors.name}</span>}</label>
      {showApparelFields ? <>
        <label>{t("Gender")}<select name="gender" defaultValue={product?.gender ?? ""}><option value="">{t("Not applicable / use category default")}</option>{["male", "female", "unisex"].map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
        <label>{t("Age group")}<select name="ageGroup" defaultValue={product?.ageGroup ?? ""}><option value="">{t("Not applicable / use category default")}</option>{["adult", "kids", "toddler", "infant"].map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
      </> : <>
        {/* Non-apparel: send the same empty values as "Not applicable" so saving behaves exactly as before. */}
        <input type="hidden" name="gender" value="" />
        <input type="hidden" name="ageGroup" value="" />
      </>}
      <section className="vendor-price-section field-grid-full">
        <h3>{t("Selling price")}</h3>
        <label>{t("Vendor Price")}<input name="vendorPrice" type="number" min="0.01" step="0.01" required value={vendorPrice} aria-invalid={Boolean(fieldErrors.vendorPrice)} aria-describedby={fieldErrors.vendorPrice ? "vendorPrice-error" : undefined} onChange={(event) => { setVendorPrice(event.currentTarget.value); clearFieldError("vendorPrice"); }} />{fieldErrors.vendorPrice && <span id="vendorPrice-error" className="field-error-message">{fieldErrors.vendorPrice}</span>}</label>
        <p><span>{t("Vendor Price")}</span><strong>{t.money(pricing.vendorPrice)} <small>{t("(Shipping Cost by Vendors)")}</small></strong></p>
        <p><span>{t("GramerBazaar Fee (")}{t.num(commissionRate)}%)</span><strong>{t.money(pricing.platformFee)}</strong></p>
        <hr />
        <p><strong>{t("Listing Price")}</strong><strong>{t.money(pricing.listingPrice)}</strong></p>
        <small>{t("Shipping cost information is provided by the vendor; checkout pricing is unchanged.")}</small>
      </section>
      <PromoBadgePicker productId={product?.id} initial={product?.promoBadge} />
      <label
        className="field-grid-full"
        style={{
          display: "flex",
          alignItems: "center",
          gap: "0.85rem",
          padding: "0.9rem 1.1rem",
          border: "2px solid currentColor",
          borderRadius: "0.6rem",
          fontSize: "1.15rem",
          fontWeight: 700,
          lineHeight: 1.3,
          cursor: "pointer",
          flexDirection: "row",
          minHeight: "3.25rem"
        }}
      >
        <input
          name="shippingIncluded"
          type="checkbox"
          checked={shippingIncluded}
          onChange={(event) => { setShippingIncluded(event.currentTarget.checked); clearFieldError("shippingPackage"); }}
          style={{ width: "1.6rem", height: "1.6rem", minWidth: "1.6rem", margin: 0, cursor: "pointer" }}
        />
        <span>{t("Shipping Cost Included")}</span>
      </label>
      {!shippingIncluded && (
        <div
          role="status"
          className="field-grid-full"
          style={{ padding: "0.75rem 1rem", borderRadius: "0.6rem", border: "2px solid #b54708", background: "#fffaeb", color: "#7a2e0e", fontWeight: 600 }}
        >{t("⚠ Package dimensions and weight are required for shipping rate calculation.")}{(!product?.shippingLength || !product?.shippingWidth || !product?.shippingHeight || !product?.shippingWeight) && product && (
            <div style={{ fontWeight: 400, marginTop: "0.35rem" }}>{t("This product is missing some of them, so customers can't buy it until you add the package size and weight below and save.")}</div>
          )}
        </div>
      )}
      {!shippingIncluded && addressProblems.length > 0 && (
        <div
          role="alert"
          id="shippingAddress-error"
          className="field-grid-full"
          style={{ padding: "0.75rem 1rem", borderRadius: "0.6rem", border: "2px solid #b42318", background: "#fef3f2", color: "#7a271a" }}
        >
          <strong>{admin ? t("⚠ This store has no complete shipping address, so delivery cost cannot be calculated.") : t("⚠ Shipping rates cannot be calculated until your shipping address is completed.")}</strong>
          <p style={{ margin: "0.4rem 0 0.1rem", fontWeight: 600 }}>{t("Missing:")}</p>
          <ul style={{ margin: "0 0 0.5rem", paddingLeft: "1.2rem" }}>
            {addressProblems.map((problem) => <li key={problem}>{t(problem)}</li>)}
          </ul>
          {admin
            ? <a className="button-outline" href={`/admin/stores/${encodeURIComponent(storeId)}`} target="_blank" rel="noreferrer">{t("Add the store address")}</a>
            : <a className="button-outline" href="/vendor/profile#shipping-address">{t("Update Shipping Address")}</a>}
          <p style={{ margin: "0.5rem 0 0" }}>{t("You can still save this product with \"Shipping Cost Included\" ticked.")}</p>
        </div>
      )}
      <p>{t("SKU:")}{" "}{product?.sku || t("Generated automatically when the product is saved.")}</p>
      <section className="field-grid-full variant-editor">
        <h3>{t("Inventory")}</h3>
        <div role="radiogroup" aria-label={t("Inventory type")} style={{ display: "flex", flexWrap: "wrap", gap: "1.25rem 2rem", margin: "1rem 0" }}>
          <label style={{ display: "flex", flexDirection: "row", alignItems: "center", gap: "0.5rem", fontSize: "1.05rem", fontWeight: 600, cursor: "pointer" }}>
            <input type="radio" name="inventoryType" value="simple" checked={inventoryType === "simple"} onChange={() => chooseInventoryType("simple")} style={{ width: "1.25rem", height: "1.25rem", margin: 0 }} />{t("Simple Product")}</label>
          <label style={{ display: "flex", flexDirection: "row", alignItems: "center", gap: "0.5rem", fontSize: "1.05rem", fontWeight: 600, cursor: "pointer" }}>
            <input type="radio" name="inventoryType" value="variants" checked={inventoryType === "variants"} onChange={() => chooseInventoryType("variants")} style={{ width: "1.25rem", height: "1.25rem", margin: 0 }} />{t("Product With Variants")}</label>
        </div>

        {inventoryType === "simple" && (
          <label style={{ maxWidth: "16rem" }}>{t("Inventory Quantity")}<input name="stock" type="number" min="0" step="1" inputMode="numeric" defaultValue={product?.stock ?? ""} placeholder="e.g. 25" aria-invalid={Boolean(fieldErrors.stock)} aria-describedby={fieldErrors.stock ? "stock-error" : undefined} onChange={() => clearFieldError("stock")} />
            {fieldErrors.stock && <span id="stock-error" className="field-error-message">{fieldErrors.stock}</span>}
          </label>
        )}

        {inventoryType === "variants" && (
          <>
            <p>{t("Add one row for each product variation you want to sell. Size, color, SKU and price difference are optional.")}</p>
            <div style={{ overflowX: "auto", WebkitOverflowScrolling: "touch", margin: "0.5rem 0" }}>
              <table style={{ width: "100%", minWidth: "760px", borderCollapse: "collapse", tableLayout: "fixed" }}>
                <colgroup>
                  <col style={{ width: "22%" }} />
                  <col style={{ width: "14%" }} />
                  <col style={{ width: "15%" }} />
                  <col style={{ width: "11%" }} />
                  <col style={{ width: "16%" }} />
                  <col style={{ width: "14%" }} />
                  <col style={{ width: "8%" }} />
                </colgroup>
                <thead>
                  <tr style={{ textAlign: "left", borderBottom: "2px solid currentColor" }}>
                    <th scope="col" style={variantCellStyle}>{t("Design / Model")}{" "}<small>{t("(optional)")}</small></th>
                    <th scope="col" style={variantCellStyle}>{t("Size")}{" "}<small>{t("(optional)")}</small></th>
                    <th scope="col" style={variantCellStyle}>{t("Color")}{" "}<small>{t("(optional)")}</small></th>
                    <th scope="col" style={variantCellStyle}>{t("Stock")}</th>
                    <th scope="col" style={variantCellStyle}>{t("SKU")}{" "}<small>{t("(optional)")}</small></th>
                    <th scope="col" style={variantCellStyle} title={t("Added to the listing price; may be negative.")}>{t("Price Diff")}{" "}<small>{t("(optional)")}</small></th>
                    <th scope="col" style={{ ...variantCellStyle, textAlign: "center" }}>{t("Remove")}</th>
                  </tr>
                </thead>
                <tbody>
                  {variants.map((variant, index) => {
                    const rowError = fieldErrors[`variant-${index}`];
                    const rowLabel = `row ${index + 1}`;
                    return (
                      <Fragment key={index}>
                        <tr style={{ borderBottom: rowError ? "none" : "1px solid rgba(127,127,127,0.3)" }}>
                          <td style={variantCellStyle}>
                            <input aria-label={`Design / Model, ${rowLabel}`} placeholder={t("Design / Model (optional)")} maxLength={80} value={variant.attributes["Design"] ?? ""} onChange={(event) => updateVariantAttribute(index, "Design", event.target.value)} style={variantInputStyle} />
                          </td>
                          <td style={variantCellStyle}>
                            <select aria-label={`Size, ${rowLabel}`} value={variant.attributes["Size"] ?? ""} onChange={(event) => updateVariantAttribute(index, "Size", event.target.value)} style={variantInputStyle}>
                              <option value="">{t("— None —")}</option>
                              {variant.attributes["Size"] && !defaultSizes.includes(variant.attributes["Size"]) && <option value={variant.attributes["Size"]}>{variant.attributes["Size"]}</option>}
                              {defaultSizes.map((size) => <option key={size} value={size}>{size}</option>)}
                            </select>
                          </td>
                          <td style={variantCellStyle}>
                            <input aria-label={`Color, ${rowLabel}`} placeholder={t("Color (optional)")} maxLength={80} value={variant.attributes["Color"] ?? ""} onChange={(event) => updateVariantAttribute(index, "Color", event.target.value)} style={variantInputStyle} />
                          </td>
                          <td style={variantCellStyle}>
                            <input aria-label={`Stock, ${rowLabel}`} type="number" min="0" step="1" inputMode="numeric" placeholder="0" value={variant.stock} aria-invalid={Boolean(fieldErrors[`variant-stock-${index}`])} onChange={(event) => updateVariant(index, { stock: event.target.value })} style={variantInputStyle} />
                          </td>
                          <td style={variantCellStyle}>
                            <input aria-label={`SKU, ${rowLabel}`} placeholder={t("SKU (optional)")} maxLength={80} value={variant.sku} aria-invalid={Boolean(fieldErrors[`variant-sku-${index}`])} onChange={(event) => updateVariant(index, { sku: event.target.value })} style={variantInputStyle} />
                          </td>
                          <td style={variantCellStyle}>
                            <input aria-label={`Price difference, ${rowLabel}`} type="number" step="0.01" inputMode="decimal" placeholder="0.00" value={variant.priceAdjustment} aria-invalid={Boolean(fieldErrors[`variant-price-${index}`])} onChange={(event) => updateVariant(index, { priceAdjustment: event.target.value })} style={variantInputStyle} />
                          </td>
                          <td style={{ ...variantCellStyle, textAlign: "center" }}>
                            <button type="button" className="button-light" aria-label={`Remove variant ${index + 1}`} title={t("Remove row")} onClick={() => { setVariants((current) => current.filter((_, row) => row !== index)); setFieldErrors({}); }} style={{ minWidth: "2.25rem", padding: "0.4rem 0.6rem" }}>
                              <X size={16} aria-hidden="true" />
                            </button>
                          </td>
                        </tr>
                        {rowError && (
                          <tr style={{ borderBottom: "1px solid rgba(127,127,127,0.3)" }}>
                            <td colSpan={7} style={{ ...variantCellStyle, paddingTop: 0 }}>
                              <span className="field-error-message">{rowError}</span>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <small>{t("Price Diff is added to the listing price (use a minus sign for cheaper rows).")}</small>
            {fieldErrors.variants && <p role="alert" className="field-error-message">{fieldErrors.variants}</p>}
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: "0.75rem", marginTop: "0.75rem" }}>
              <button type="button" className="button-outline" disabled={variants.length >= 50 || variantAxes.length === 0} onClick={() => { setVariants((current) => [...current, emptyVariantRow()]); clearFieldError("variants"); }}>{t("+ Add Product Row")}</button>
              {variants.length > 0 && <strong>{t("Total quantity:")}{" "}{t.num(variants.reduce((total, variant) => total + (Number(variant.stock) || 0), 0))}</strong>}
            </div>
          </>
        )}
      </section>

      <fieldset className="field-grid-full dimension-group">
        <legend>{t("Item dimensions (optional, for your listing)")}</legend>
        <label>{t("Unit")}<select name="itemUnit" defaultValue="cm">
            <option value="cm">{t("Centimeter (cm)")}</option>
            <option value="ft">{t("Foot (ft)")}</option>
            <option value="in">{t("Inch (in)")}</option>
          </select>
        </label>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: "0.75rem" }}>
          <label>{t("Length")}<input name="itemLength" type="number" min="0.01" step="any" defaultValue={product?.itemLength ?? ""} /></label>
          <label>{t("Width")}<input name="itemWidth" type="number" min="0.01" step="any" defaultValue={product?.itemWidth ?? ""} /></label>
          <label>{t("Height")}<input name="itemHeight" type="number" min="0.01" step="any" defaultValue={product?.itemHeight ?? ""} /></label>
        </div>
      </fieldset>
      {/* Package size + weight are what EasyPost rates. Required whenever the vendor does NOT include shipping. */}
      <fieldset className="field-grid-full dimension-group" aria-describedby={fieldErrors.shippingPackage ? "shippingPackage-error" : undefined}>
        <legend>{t("Package dimensions")}{" "}{shippingIncluded ? t("(optional)") : t("(required — customers pay shipping)")}</legend>
        {!shippingIncluded && <p style={{ margin: "0 0 0.5rem" }}>{t("Shipping is calculated at checkout from the package size and weight below, your business address and the customer's address.")}</p>}
        <label>{t("Unit")}<select name="lengthUnit" defaultValue={normalizeUnit(product?.lengthUnit, ["cm", "ft", "in"], "cm")}>
            <option value="cm">{t("Centimeter (cm)")}</option>
            <option value="ft">{t("Foot (ft)")}</option>
            <option value="in">{t("Inch (in)")}</option>
          </select>
        </label>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: "0.75rem" }}>
          <label>{t("Length")}<input name="shippingLength" type="number" min="0.01" step="any" required={!shippingIncluded} defaultValue={product?.shippingLength ?? ""} aria-invalid={Boolean(fieldErrors.shippingPackage)} onChange={() => clearFieldError("shippingPackage")} /></label>
          <label>{t("Width")}<input name="shippingWidth" type="number" min="0.01" step="any" required={!shippingIncluded} defaultValue={product?.shippingWidth ?? ""} aria-invalid={Boolean(fieldErrors.shippingPackage)} onChange={() => clearFieldError("shippingPackage")} /></label>
          <label>{t("Height")}<input name="shippingHeight" type="number" min="0.01" step="any" required={!shippingIncluded} defaultValue={product?.shippingHeight ?? ""} aria-invalid={Boolean(fieldErrors.shippingPackage)} onChange={() => clearFieldError("shippingPackage")} /></label>
        </div>
      </fieldset>
      <div style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: "0.5rem" }}>
        <label>{t("Package weight")}{" "}{shippingIncluded ? t("(optional)") : t("(required)")}<input name="shippingWeight" type="number" min="0.001" step="any" required={!shippingIncluded} defaultValue={product?.shippingWeight ?? ""} aria-invalid={Boolean(fieldErrors.shippingPackage)} onChange={() => clearFieldError("shippingPackage")} /></label>
        <label>{t("Unit")}<select name="weightUnit" defaultValue={normalizeUnit(product?.weightUnit, ["g", "kg", "lb"], "g")}><option value="g">{t("Gram")}</option><option value="kg">{t("Kilogram")}</option><option value="lb">{t("Pound")}</option></select></label>
      </div>
      {fieldErrors.shippingPackage && <p id="shippingPackage-error" role="alert" className="field-error-message field-grid-full">{fieldErrors.shippingPackage}</p>}
      <ShippingEstimator />
      <RichTextEditor
        name="description"
        label={t("Description")}
        required
        initialHtml={product?.description ?? ""}
        maxTextLength={10000}
        hint={t("Use headings, lists and tables for specifications, shipping details and size charts. Customers see it exactly like this.")}
        error={fieldErrors.description}
        onChange={() => clearFieldError("description")}
      />
    </div>
    <section
      className={`vendor-image-uploader${fieldErrors.images ? " has-error" : ""}`}
      aria-describedby={fieldErrors.images ? "images-error" : undefined}
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => { event.preventDefault(); addImages(Array.from(event.dataTransfer.files)); }}
    >
      <h3>{t("Product media")}</h3>
      <p>{t("Upload up to 7 JPG, JPEG, PNG, or WEBP images (5 MB max each). MP4 videos up to 10 MB are also supported.")}</p>
      <div className="vendor-upload-buttons">
        <button className="button-outline" type="button" onClick={() => galleryRef.current?.click()}>{t("Choose File")}</button>
        <button className="button-outline" type="button" onClick={() => cameraRef.current?.click()}>{t("Take a Photo")}</button>
        <input ref={galleryRef} className="visually-hidden" type="file" accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp" multiple onChange={(event) => { addImages(Array.from(event.currentTarget.files ?? [])); event.currentTarget.value = ""; }} />
        <input ref={cameraRef} className="visually-hidden" type="file" accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp" capture="environment" onChange={(event) => { addImages(Array.from(event.currentTarget.files ?? [])); event.currentTarget.value = ""; }} />
      </div>
      <p>{t("At least 1 image is required. Product images (")}{t.num(images.length)}/7)</p>
      {!admin && <label className="product-video-field">{t("Product video (MP4, max 10 MB)")}<input type="file" accept="video/mp4,.mp4" disabled={busy || videoUploading} onChange={(event) => { const file = event.currentTarget.files?.[0]; if (file) void uploadVideo(file); event.currentTarget.value = ""; }} /></label>}
      {videoUploading && <div className="product-video-progress" role="status"><progress max="100" value={videoProgress ?? 0} /> {videoProgress === 100 ? t("Waiting for video upload confirmation…") : `Video upload: ${videoProgress ?? 0}%`}</div>}
      {videoError && <p role="alert" className="field-error-message">{videoError}</p>}
      {videoPreview && <div className="product-video-preview">
        <video src={videoPreview} controls playsInline preload="metadata" aria-label={t("Uploaded product video preview")} />
        <p><strong>{videoUpload?.fileName ?? product?.video?.fileName}</strong></p>
        {videoUpload && <p role="status" className="form-success">{t("Video uploaded securely. Save the product to attach it to this listing.")}</p>}
        {!videoUpload && product?.video && !removeExistingVideo && <p role="status">{t("Existing product video")}</p>}
        <button type="button" className="button-light" disabled={videoUploading} onClick={() => {
          if (product?.video && !window.confirm(t("Remove this product video? Save your changes to apply the removal."))) return;
          setVideoUpload(null);
          setRemoveExistingVideo(Boolean(product?.video));
          setVideoProgress(null);
        }}>{t("Remove video")}</button>
      </div>}
      {fieldErrors.images && <p id="images-error" role="alert" className="field-error-message">{fieldErrors.images}</p>}
      {images.length > 0 && <div className="vendor-image-grid">{images.map((image, index) => <article className="vendor-image-edit-card" key={image.id} draggable onDragStart={(event) => { event.dataTransfer.setData("text/plain", image.id); event.dataTransfer.effectAllowed = "move"; }} onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); moveImageTo(event.dataTransfer.getData("text/plain"), image.id); }}>
        <div className="vendor-image-preview vendor-image-preview-card"><NextImage src={image.previewUrl} alt={`Product image ${index + 1} preview`} width={480} height={360} unoptimized style={{ filter: `brightness(${image.brightness}%) contrast(${image.contrast}%)`, transform: `translate(${-(image.cropZoom / 100 - 1) * image.cropX}%, ${-(image.cropZoom / 100 - 1) * image.cropY}%) rotate(${image.rotate}deg) scale(${image.cropZoom / 100})`, transformOrigin: "top left" }} />
          <div className="vendor-image-card-actions">
            {image.file && <button type="button" className="button-light" disabled={Boolean(enhancingImageId)} aria-label={`${editingImageId === image.id ? "Close editor for" : "Edit"} image ${index + 1}`} aria-expanded={editingImageId === image.id} onClick={() => setEditingImageId((current) => current === image.id ? null : image.id)}>
              {editingImageId === image.id ? <Check size={14} aria-hidden="true" /> : <Pencil size={14} aria-hidden="true" />}
              <span>{editingImageId === image.id ? t("Done") : t("Edit")}</span>
            </button>}
          </div>
          <button type="button" className="vendor-image-remove" disabled={Boolean(enhancingImageId)} aria-label={`Remove image ${index + 1}`} onClick={() => removeImage(image.id)}><X size={16} aria-hidden="true" /></button>
        </div>
        <strong>{index === 0 ? t("Main / Lead Image") : `Image ${index + 1}`}</strong>
        <div className="vendor-image-tools">
          <button type="button" className="button-light" disabled={index === 0} onClick={() => moveImage(index, -1)} aria-label={`Move image ${index + 1} earlier`}>{t("Move earlier")}</button>
          <button type="button" className="button-light" disabled={index === images.length - 1} onClick={() => moveImage(index, 1)} aria-label={`Move image ${index + 1} later`}>{t("Move later")}</button>
        </div>
        {image.file && editingImageId === image.id && <fieldset className="vendor-image-editor" disabled={Boolean(enhancingImageId)} aria-label={`Editing image ${index + 1}`}>
          <div className="vendor-image-tools">
            <button type="button" className="button-light" onClick={() => updateImage(image.id, { rotate: (image.rotate + 90) % 360 })}>{t("Rotate")}</button>
            <button type="button" className="button-outline" disabled={Boolean(enhancingImageId)} onClick={() => void enhanceImage(image)}>{enhancingImageId === image.id ? t("Enhancing…") : t("Enhance to 4K")}</button>
          </div>
          <small>{t("High-quality resizing up to 3840 pixels, within browser and upload limits. No AI detail reconstruction.")}</small>
          {enhancementMessage?.id === image.id && <p role="status">{enhancementMessage.text}</p>}
          <label>{t("Crop / zoom")}<input type="range" min="100" max="200" value={image.cropZoom} onChange={(event) => updateImage(image.id, { cropZoom: Number(event.target.value) })} /></label>
          <label>{t("Crop horizontal")}<input type="range" min="0" max="100" value={image.cropX} onChange={(event) => updateImage(image.id, { cropX: Number(event.target.value) })} /></label>
          <label>{t("Crop vertical")}<input type="range" min="0" max="100" value={image.cropY} onChange={(event) => updateImage(image.id, { cropY: Number(event.target.value) })} /></label>
          <label>{t("Brightness")}<input type="range" min="50" max="150" value={image.brightness} onChange={(event) => updateImage(image.id, { brightness: Number(event.target.value) })} /></label>
          <label>{t("Contrast")}<input type="range" min="50" max="150" value={image.contrast} onChange={(event) => updateImage(image.id, { contrast: Number(event.target.value) })} /></label>
        </fieldset>}
      </article>)}</div>}
    </section>
    {error && <p role="alert" className="form-error">{t(error)}</p>}
    {message && <p role="status" className="form-success">{t(message)}</p>}
    <button className="button-primary" disabled={busy || Boolean(enhancingImageId) || videoUploading}>{busy ? t("Saving…") : product ? t("Save changes for review") : t("Submit product for review")}</button>
  </form>;
}
