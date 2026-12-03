import Image from "next/image";
import { getT } from "@/lib/i18n/server";

export async function ReviewMedia({ media }: { media: { id: string; mediaType: string; url: string }[] }) {
  const t = await getT();
  return <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
    {media.map((item) => item.mediaType === "IMAGE"
      ? <Image key={item.id} src={item.url} alt={t("Review photo")} width={160} height={160} unoptimized style={{ objectFit: "contain" }} />
      : <video key={item.id} controls preload="metadata" width={240} src={item.url}>{t("Your browser cannot play this video.")}</video>)}
  </div>;
}
