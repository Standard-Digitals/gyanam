/**
 * Email settings, read from the environment each time (so a pm2 restart with --update-env is enough).
 *
 *   MAIL_ENABLED         "1" to send. Anything else: emails are only logged as SKIPPED, nothing is sent.
 *   SMTP_HOST            default smtp.gmail.com (Google Workspace and Gmail both use it)
 *   SMTP_PORT            default 465 (SSL)
 *   SMTP_USER            the mailbox, e.g. info@himgyansagar.com
 *   SMTP_PASS            the Google "app password" (16 letters). Never commit it, never log it.
 *   MAIL_FROM_NAME       default "GYANAM Academy"
 *   MAIL_FROM_ADDRESS    default SMTP_USER
 *   MAIL_REPLY_TO        default MAIL_FROM_ADDRESS
 *   MAIL_ADMIN_TO        comma-separated admin addresses for alerts (default SMTP_USER)
 *   MAIL_DIGEST_TO       comma-separated addresses for the counsellors' morning leads email (default MAIL_ADMIN_TO)
 *   MAIL_ALLOWLIST       comma-separated. When set, mail goes ONLY to these addresses (test mode).
 *   MAIL_ADMIN_HOURLY_CAP  max admin alert emails per hour (default 60)
 *   SITE_URL             e.g. https://gyanam.in, used for links in emails
 *   CRON_SECRET          protects /api/cron/mail
 */
export interface MailConfig {
  enabled: boolean;
  host: string;
  port: number;
  user: string | null;
  pass: string | null;
  fromName: string;
  fromAddress: string | null;
  replyTo: string | null;
  adminTo: string[];
  allowlist: string[] | null;
  adminHourlyCap: number;
  siteUrl: string;
}

const list = (v: string | undefined): string[] =>
  (v ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

export function loadMailConfig(env: Record<string, string | undefined> = process.env): MailConfig {
  const user = env.SMTP_USER?.trim() || null;
  const from = env.MAIL_FROM_ADDRESS?.trim() || user;
  const allow = list(env.MAIL_ALLOWLIST);
  const cap = Number(env.MAIL_ADMIN_HOURLY_CAP);
  const port = Number(env.SMTP_PORT);
  return {
    enabled: env.MAIL_ENABLED === '1',
    host: env.SMTP_HOST?.trim() || 'smtp.gmail.com',
    port: Number.isInteger(port) && port > 0 ? port : 465,
    user,
    pass: env.SMTP_PASS?.replace(/\s+/g, '') || null, // Google shows the app password in groups of 4
    fromName: env.MAIL_FROM_NAME?.trim() || 'GYANAM Academy',
    fromAddress: from,
    replyTo: env.MAIL_REPLY_TO?.trim() || from,
    adminTo: list(env.MAIL_ADMIN_TO).length ? list(env.MAIL_ADMIN_TO) : user ? [user.toLowerCase()] : [],
    allowlist: allow.length ? allow : null,
    adminHourlyCap: Number.isInteger(cap) && cap > 0 ? cap : 60,
    siteUrl: (env.SITE_URL?.trim() || 'http://localhost:3000').replace(/\/+$/, ''),
  };
}

/** What is missing before real sending can work. Empty = ready. */
export function mailProblems(c: MailConfig): string[] {
  const out: string[] = [];
  if (!c.user) out.push('SMTP_USER is not set');
  if (!c.pass) out.push('SMTP_PASS is not set');
  if (!c.fromAddress) out.push('MAIL_FROM_ADDRESS (or SMTP_USER) is not set');
  return out;
}
