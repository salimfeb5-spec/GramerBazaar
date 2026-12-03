import Image from "next/image";

export function ReviewMedia({ media }: { media: { id: string; mediaType: string; url: string }[] }) {
  return <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
    {media.map((item) => item.mediaType === "IMAGE"
      ? <Image key={item.id} src={item.url} alt="Review photo" width={160} height={160} unoptimized style={{ objectFit: "contain" }} />
      : <video key={item.id} controls preload="metadata" width={240} src={item.url}>Your browser cannot play this video.</video>)}
  </div>;
}
