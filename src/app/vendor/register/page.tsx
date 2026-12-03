import Link from "next/link";
import { AuthForm } from "@/components/AuthForm";

export default function VendorRegistrationPage() {
  return <section className="subpage">
    <span className="eyebrow" style={{ color: "var(--primary-dark)" }}>For independent shops</span>
    <h1>Register as a vendor</h1>
    <p className="subpage-lead">Create and verify your account first. Once signed in, complete the shop application and our team will review it before products can be published.</p>
    <div style={{ maxWidth: 500, margin: "20px auto" }}><AuthForm mode="register" redirectTo="/vendor" /></div>
    <p className="subpage-lead" style={{ textAlign: "center" }}>Already have an account? <Link href="/vendor">Continue to your seller studio</Link>.</p>
  </section>;
}
