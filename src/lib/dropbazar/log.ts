/** Integration log: console (Vercel runtime logs) plus the latest error on the settings row for the admin page. */
export async function dropbazarLog(level: "INFO" | "WARN" | "ERROR", message: string, detail?: unknown) {
  const line = `[dropbazar] ${message}`;
  if (level === "ERROR") console.error(line, detail ?? "");
  else if (level === "WARN") console.warn(line, detail ?? "");
  else console.info(line, detail ?? "");
  if (level === "ERROR") {
    const { prisma } = await import("@/lib/prisma");
    await prisma.dropbazarSettings.upsert({ where: { id: "default" }, create: { id: "default", lastError: message.slice(0, 500) }, update: { lastError: message.slice(0, 500) } }).catch(() => undefined);
  }
}

export async function dropbazarSettings() {
  const { prisma } = await import("@/lib/prisma");
  return prisma.dropbazarSettings.upsert({ where: { id: "default" }, create: { id: "default" }, update: {} });
}
