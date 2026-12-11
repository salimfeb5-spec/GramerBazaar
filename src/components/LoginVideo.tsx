import { getT } from "@/lib/i18n/server";
import { YouTubeFacade } from "@/components/YouTubeFacade";

/** Login page, left column: the Admin-managed YouTube video (Admin → Homepage → Homepage / Login Page Video URL). */
export async function LoginVideo({ videoId }: { videoId: string }) {
  const t = await getT();
  return <div className="login-video" aria-labelledby="login-video-title">
    <span className="eyebrow">{t("Watch the video")}</span>
    <h2 id="login-video-title">{t("Learn about GramerBazaar")}</h2>
    <p>{t("Watch the video to easily understand how GramerBazaar works, how to shop and how to join as a seller.")}</p>
    <div className="login-video-frame">
      <YouTubeFacade videoId={videoId} title={t("GramerBazaar video")} playLabel={t("Play video")} hd />
    </div>
  </div>;
}
