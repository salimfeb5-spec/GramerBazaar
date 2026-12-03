export async function sendRegistrationVerification(
  configured: boolean,
  send: () => Promise<void>
): Promise<boolean> {
  if (!configured) {
    console.warn("Registration verification email was not sent: email delivery is not configured.");
    return false;
  }

  try {
    await send();
    return true;
  } catch (error) {
    console.error("EMAIL ERROR:", error);
    return false;
  }
}
