export type PasswordResetAccount = {
  id: string;
  email: string | null;
  passwordHash: string | null;
};

type PasswordResetRequestDependencies = {
  findAccount(email: string): Promise<PasswordResetAccount | null>;
  sendResetEmail(account: PasswordResetAccount & { email: string; passwordHash: string }): Promise<void>;
  invalidateUnsentToken(userId: string): Promise<void>;
  reportError(message: string, error: unknown): void;
};

export async function requestPasswordReset(
  email: string,
  dependencies: PasswordResetRequestDependencies
): Promise<{ requested: true }> {
  let resetUserId: string | undefined;
  try {
    const account = await dependencies.findAccount(email);
    if (account?.email && account.passwordHash) {
      resetUserId = account.id;
      await dependencies.sendResetEmail({
        ...account,
        email: account.email,
        passwordHash: account.passwordHash
      });
    }
  } catch (error) {
    dependencies.reportError("Password reset request could not be completed.", error);
    if (resetUserId) {
      try {
        await dependencies.invalidateUnsentToken(resetUserId);
      } catch (cleanupError) {
        dependencies.reportError("Unsent password reset token could not be invalidated.", cleanupError);
      }
    }
  }
  return { requested: true };
}
