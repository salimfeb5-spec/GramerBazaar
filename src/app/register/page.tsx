import { AuthForm } from "@/components/AuthForm";
import { socialProviders } from "@/lib/social-auth";

export default function RegisterPage() {
  return <AuthForm mode="register" social={socialProviders()} />;
}
