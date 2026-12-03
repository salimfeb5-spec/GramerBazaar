import { redirect } from "next/navigation";

// Moved to Settings → Sub-Admin Management.
export default function SubAdminsMovedPage() {
  redirect("/admin/settings/sub-admins");
}
