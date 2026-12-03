import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { protectMutation } from "@/lib/api-security";
import { prisma } from "@/lib/prisma";
import { isUploadedFile, uploadedImage } from "@/lib/uploaded-media";
import { randomUUID } from "node:crypto";
import { ensureDefaultHeroSlides, maxHeroSlides } from "@/lib/hero-slides-admin";
import { isAdminRole } from "@/lib/admin-roles";

const slideSchema = z.object({
  title: z.string().trim().max(100),
  subtitle: z.string().trim().max(500),
  buttonText: z.string().trim().max(40),
  buttonLink: z.string().trim().max(300).refine((value) => value === "" || /^\/(?!\/)/.test(value) || /^https?:\/\//i.test(value), "Use a link within this site (such as /search) or a full http(s) URL.")
}).refine((slide) => !slide.buttonText || slide.buttonLink, { path: ["buttonLink"], message: "Add a button link or clear the button text." });

const sortOrderSchema = z.coerce.number().int().min(0).max(1000);

function slideFields(formData: FormData) {
  return slideSchema.safeParse({
    title: formData.get("title") ?? "",
    subtitle: formData.get("subtitle") ?? "",
    buttonText: formData.get("buttonText") ?? "",
    buttonLink: formData.get("buttonLink") ?? ""
  });
}

async function requireHomepageAdmin(request: Request) {
  const blocked = await protectMutation(request, { key: "admin-hero-slides", limit: 60, windowMs: 60 * 60 * 1000 });
  if (blocked) return blocked;
  const session = await auth();
  if (!session?.user?.id || !isAdminRole(session.user.role)) return NextResponse.json({ error: "Admin access is required." }, { status: 403 });
  return null;
}

async function readForm(request: Request) {
  try {
    return await request.formData();
  } catch {
    return null;
  }
}

export async function POST(request: Request) {
  const blocked = await requireHomepageAdmin(request);
  if (blocked) return blocked;
  const formData = await readForm(request);
  if (!formData) return NextResponse.json({ error: "Submit slide details using the slide form." }, { status: 400 });
  const parsed = slideSchema.safeParse({
    title: formData.get("title"),
    subtitle: formData.get("subtitle"),
    buttonText: formData.get("buttonText"),
    buttonLink: formData.get("buttonLink")
  });
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Provide valid slide details." }, { status: 400 });
  const imageFile = formData.get("image");
  if (!isUploadedFile(imageFile)) return NextResponse.json({ error: "Choose an image for the slide." }, { status: 400 });
  let uploaded;
  try {
    uploaded = await uploadedImage(imageFile);
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "The uploaded slide image is invalid." }, { status: 400 });
  }
  try {
    await ensureDefaultHeroSlides();
    if (await prisma.heroSlide.count() >= maxHeroSlides) return NextResponse.json({ error: `You can have at most ${maxHeroSlides} hero slides. Delete one to add another.` }, { status: 409 });
    const lastSlide = await prisma.heroSlide.findFirst({ orderBy: { sortOrder: "desc" }, select: { sortOrder: true } });
    const requestedOrder = sortOrderSchema.safeParse(formData.get("sortOrder") || undefined);
    const id = randomUUID();
    const slide = await prisma.heroSlide.create({
      data: {
        id,
        ...parsed.data,
        image: `/api/hero-slides/${id}/image`,
        imageData: uploaded.data,
        imageType: uploaded.contentType,
        isActive: formData.get("isActive") !== "false",
        sortOrder: requestedOrder.success ? requestedOrder.data : (lastSlide?.sortOrder ?? -1) + 1
      }
    });
    return NextResponse.json({ id: slide.id }, { status: 201 });
  } catch (error) {
    console.error("Hero slide creation failed.", error);
    return NextResponse.json({ error: "We could not add that homepage slide." }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  const blocked = await requireHomepageAdmin(request);
  if (blocked) return blocked;
  const formData = await readForm(request);
  if (!formData) return NextResponse.json({ error: "Submit slide changes using the slide form." }, { status: 400 });
  const action = formData.get("action");
  const id = formData.get("id");
  if (typeof id !== "string" || !id) return NextResponse.json({ error: "Choose a slide to update." }, { status: 400 });

  try {
    if (action === "toggle") {
      const isActive = z.enum(["true", "false"]).safeParse(formData.get("isActive"));
      if (!isActive.success) return NextResponse.json({ error: "Choose whether to enable or disable this slide." }, { status: 400 });
      await prisma.heroSlide.update({ where: { id }, data: { isActive: isActive.data === "true" } });
      return NextResponse.json({ updated: true });
    }
    if (action === "delete") {
      await prisma.heroSlide.delete({ where: { id } });
      return NextResponse.json({ deleted: true });
    }
    if (action === "move") {
      const direction = z.enum(["up", "down"]).safeParse(formData.get("direction"));
      if (!direction.success) return NextResponse.json({ error: "Choose a valid slide order." }, { status: 400 });
      const slides = await prisma.heroSlide.findMany({ orderBy: [{ sortOrder: "asc" }, { id: "asc" }], select: { id: true, sortOrder: true } });
      const index = slides.findIndex((slide) => slide.id === id);
      const targetIndex = index + (direction.data === "up" ? -1 : 1);
      if (index < 0) return NextResponse.json({ error: "That slide was not found." }, { status: 404 });
      if (targetIndex >= 0 && targetIndex < slides.length) {
        const reordered = [...slides];
        [reordered[index], reordered[targetIndex]] = [reordered[targetIndex], reordered[index]];
        await prisma.$transaction(reordered.map((slide, position) => prisma.heroSlide.update({ where: { id: slide.id }, data: { sortOrder: position } })));
      }
      return NextResponse.json({ updated: true });
    }
    if (action !== "edit") return NextResponse.json({ error: "Choose a valid slide action." }, { status: 400 });
    const parsed = slideFields(formData);
    if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Provide valid slide details." }, { status: 400 });
    const sortOrder = sortOrderSchema.safeParse(formData.get("sortOrder") || undefined);
    const visibility = formData.get("isActive");
    const imageEntry = formData.get("image");
    if (imageEntry !== null && !(imageEntry instanceof File)) return NextResponse.json({ error: "Upload a valid image file." }, { status: 400 });
    let uploaded;
    if (isUploadedFile(imageEntry)) {
      try {
        uploaded = await uploadedImage(imageEntry);
      } catch (error) {
        return NextResponse.json({ error: error instanceof Error ? error.message : "The uploaded slide image is invalid." }, { status: 400 });
      }
    }
    await prisma.heroSlide.update({
      where: { id },
      data: {
        ...parsed.data,
        ...(sortOrder.success ? { sortOrder: sortOrder.data } : {}),
        ...(visibility === "true" || visibility === "false" ? { isActive: visibility === "true" } : {}),
        ...(uploaded ? {
          image: `/api/hero-slides/${id}/image`,
          imageData: uploaded.data,
          imageType: uploaded.contentType
        } : {})
      }
    });
    return NextResponse.json({ updated: true });
  } catch (error) {
    if (error instanceof Error && (error.message.includes("image") || error.message.includes("5 MB"))) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    console.error("Hero slide update failed.", error);
    return NextResponse.json({ error: "We could not update that homepage slide." }, { status: 500 });
  }
}
