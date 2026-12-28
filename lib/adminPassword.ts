/** Admin passwords: the temporary one given when an account is made or reset, and the rules for one a person chooses. No node imports, so the browser can use it too. */

export const MIN_PASSWORD_LENGTH = 10;
/** bcrypt looks at the first 72 bytes only; anything longer would silently count for nothing. */
export const MAX_PASSWORD_BYTES = 72;

/** 12 random characters from the secure random source (letters, digits, - and _). */
export function generateTempPassword(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(9));
  let binary = '';
  bytes.forEach((b) => (binary += String.fromCharCode(b)));
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Why a new password is not acceptable, or null if it is. */
export function validateNewPassword(next: string, ctx: { current?: string; email?: string } = {}): string | null {
  if (next.length < MIN_PASSWORD_LENGTH) return `Use at least ${MIN_PASSWORD_LENGTH} characters`;
  if (new TextEncoder().encode(next).length > MAX_PASSWORD_BYTES) return 'That password is too long (72 bytes at most)';
  if (ctx.current !== undefined && next === ctx.current) return 'The new password must be different from the current one';
  const local = ctx.email?.split('@')[0]?.toLowerCase() ?? '';
  if (local.length >= 4 && next.toLowerCase().includes(local)) return 'Do not put your email name in your password';
  if (/^(.)\1+$/.test(next)) return 'Choose a password that is not one character repeated';
  return null;
}
