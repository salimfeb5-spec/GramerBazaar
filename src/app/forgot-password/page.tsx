import { EmailRequestForm } from "@/components/EmailRequestForm";

export default function ForgotPasswordPage() {
  return <main className="subpage" style={{ paddingTop: 32 }}><EmailRequestForm mode="reset" /></main>;
}
