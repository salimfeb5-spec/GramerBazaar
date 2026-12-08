import { AuthForm } from "@/components/AuthForm";
import { AuthPageExtras } from "@/components/AuthPageExtras";
import { socialProviders } from "@/lib/social-auth";

export default function RegisterPage() {
  return <>
    <AuthForm mode="register" social={socialProviders()} />
    <AuthPageExtras />
  </>;
}
