import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { isAdminRole } from "@/lib/admin-roles";

export async function GET(_request: Request, { params }: { params: Promise<{ caseId: string; evidenceId: string }> }) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Sign in to view return evidence." }, { status: 401 });
  const { caseId, evidenceId } = await params;
  const evidence = await prisma.returnCaseEvidence.findFirst({
    where: { id: evidenceId, caseId },
    select: {
      contentType: true,
      fileName: true,
      data: true,
      case: { select: { customerId: true, vendor: { select: { userId: true } } } }
    }
  });
  if (!evidence) return NextResponse.json({ error: "Evidence not found." }, { status: 404 });
  const authorized = isAdminRole(session.user.role) ||
    evidence.case.customerId === session.user.id ||
    evidence.case.vendor?.userId === session.user.id;
  if (!authorized) return NextResponse.json({ error: "You cannot view this return evidence." }, { status: 403 });
  if (!["image/jpeg", "image/png", "image/webp", "video/mp4"].includes(evidence.contentType)) {
    return NextResponse.json({ error: "This evidence file type is not available." }, { status: 415 });
  }
  return new Response(evidence.data, {
    headers: {
      "Content-Type": evidence.contentType,
      "Content-Disposition": `inline; filename="${evidence.fileName.replace(/["\\\r\n]/g, "_")}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff"
    }
  });
}
