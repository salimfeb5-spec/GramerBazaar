import { redirect } from "next/navigation";

// Admin "Settings" is the profile page (profile dropdown → Settings), which links to Sub-Admin Management.
export default function AdminSettingsPage() {
  redirect("/admin/profile");
}
