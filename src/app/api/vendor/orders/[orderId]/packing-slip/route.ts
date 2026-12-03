import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { NextResponse } from "next/server";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { requireVendor } from "@/lib/portal-access";
import { prisma } from "@/lib/prisma";
import { MARKET_LOCALE, MARKET_TIMEZONE } from "@/lib/market";

const pageWidth = 595.28;
const pageHeight = 841.89;
const margin = 44;

function printable(value: string) {
  return value.normalize("NFKD").replace(/[^\x20-\x7E\u00A0-\u00FF]/g, " ").replace(/\s+/g, " ").trim();
}

export async function GET(_request: Request, { params }: { params: Promise<{ orderId: string }> }) {
  const { vendor } = await requireVendor();
  const { orderId } = await params;
  const order = await prisma.order.findFirst({
    where: { id: orderId, items: { some: { vendorId: vendor.id } } },
    select: {
      orderNumber: true,
      createdAt: true,
      recipientName: true,
      addressLine: true,
      addressLine2: true,
      city: true,
      state: true,
      district: true,
      postalCode: true,
      country: true,
      currency: true,
      paymentMethod: true,
      items: { where: { vendorId: vendor.id }, orderBy: { productName: "asc" } }
    }
  });
  if (!order) return NextResponse.json({ error: "That order was not found in your shop." }, { status: 404 });

  const document = await PDFDocument.create();
  const regular = await document.embedFont(StandardFonts.Helvetica);
  const bold = await document.embedFont(StandardFonts.HelveticaBold);
  const logoBytes = await readFile(join(process.cwd(), "public", "assets", "logo", "logo-print.png"));
  const logo = await document.embedPng(logoBytes);
  let page = document.addPage([pageWidth, pageHeight]);
  let y = pageHeight - margin;
  const addPage = () => {
    page = document.addPage([pageWidth, pageHeight]);
    y = pageHeight - margin;
  };
  const writeLine = (text: string, options: { font?: typeof regular; size?: number; color?: ReturnType<typeof rgb>; indent?: number } = {}) => {
    const font = options.font ?? regular;
    const size = options.size ?? 10;
    const maxWidth = pageWidth - margin * 2 - (options.indent ?? 0);
    const words = printable(text).split(/\s+/).filter(Boolean);
    let line = "";
    const lines: string[] = [];
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, size) > maxWidth && line) {
        lines.push(line);
        line = word;
      } else {
        line = candidate;
      }
    }
    if (line) lines.push(line);
    if (y - lines.length * (size + 4) < margin) addPage();
    for (const lineText of lines) {
      page.drawText(lineText, { x: margin + (options.indent ?? 0), y, size, font, color: options.color ?? rgb(0.13, 0.19, 0.25) });
      y -= size + 4;
    }
  };
  const writeSection = (title: string) => {
    y -= 10;
    writeLine(title, { font: bold, size: 12, color: rgb(0.04, 0.32, 0.53) });
    y -= 4;
  };

  page.drawImage(logo, { x: margin, y: y - 38, width: 42, height: 38 });
  page.drawText("GramerBazaar", { x: margin + 52, y: y - 19, size: 20, font: bold, color: rgb(0.04, 0.25, 0.42) });
  page.drawText("PACKING SLIP", { x: pageWidth - margin - 148, y: y - 18, size: 14, font: bold, color: rgb(0.04, 0.32, 0.53) });
  y -= 52;
  page.drawLine({ start: { x: margin, y }, end: { x: pageWidth - margin, y }, thickness: 1, color: rgb(0.83, 0.88, 0.91) });
  y -= 22;
  writeLine(`Order number: ${order.orderNumber}`, { font: bold, size: 12 });
  writeLine(`Order date: ${order.createdAt.toLocaleDateString(MARKET_LOCALE, { timeZone: MARKET_TIMEZONE })}`);
  writeLine(`Payment method: ${order.paymentMethod.replaceAll("_", " ")}`);

  writeSection("VENDOR");
  writeLine(vendor.name, { font: bold });
  if (vendor.addressLine) writeLine(vendor.addressLine);
  writeLine([vendor.city, vendor.district, vendor.state, vendor.country].filter(Boolean).join(", "));

  writeSection("SHIP TO");
  writeLine(order.recipientName, { font: bold });
  writeLine(order.addressLine);
  if (order.addressLine2) writeLine(order.addressLine2);
  writeLine([order.city, order.district, order.state, order.postalCode, order.country].filter(Boolean).join(", "));
  writeSection("PURCHASED PRODUCTS");
  for (const item of order.items) {
    writeLine(`${item.productName}  |  Quantity: ${item.quantity}  |  ${order.currency} ${Number(item.unitPrice).toFixed(2)}`, { font: bold });
  }
  writeLine(`Payment: ${order.paymentMethod.replaceAll("_", " ")}`);
  writeSection("TRACKING");
  writeLine("Carrier: ____________________   Tracking number: ____________________");
  writeLine("Tracking placeholder — add tracking details after dispatch.");

  page.drawText("Bangladesh's online village marketplace.", {
    x: margin, y: margin / 2, size: 8, font: regular, color: rgb(0.4, 0.46, 0.5)
  });
  const bytes = await document.save();
  return new NextResponse(Buffer.from(bytes), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${order.orderNumber}-packing-slip.pdf"`,
      "Cache-Control": "private, no-store"
    }
  });
}
