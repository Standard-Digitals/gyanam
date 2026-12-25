/**
 * Sends ONE real test email through your SMTP settings, without the website or the database.
 *
 *   npx tsx scripts/mail-test.ts you@example.com
 *
 * Reads .env and .env.local (SMTP_USER, SMTP_PASS, ...). Never prints the password.
 */
import { config as loadEnv } from 'dotenv';
import { loadMailConfig, mailProblems } from '../lib/mail/config';
import { smtpSender } from '../lib/mail/transport';
import { testMail } from '../lib/mail/templates';

loadEnv({ path: '.env' });
loadEnv({ path: '.env.local', override: true });

const to = process.argv[2]?.trim();
if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
  console.log('Usage: npx tsx scripts/mail-test.ts you@example.com');
  process.exit(2);
}
const cfg = loadMailConfig();
const problems = mailProblems(cfg);
if (problems.length) {
  console.log('Cannot send yet:\n- ' + problems.join('\n- '));
  process.exit(2);
}
console.log(`Sending from ${cfg.fromName} <${cfg.fromAddress}> via ${cfg.host}:${cfg.port} to ${to} ...`);
try {
  const r = await smtpSender.send(cfg, to, testMail());
  console.log(`Sent. Message id: ${r.providerId}`);
  console.log('Now check the inbox AND the spam folder.');
} catch (err) {
  const msg = (err instanceof Error ? err.message : String(err)).split(cfg.pass ?? '\u0000').join('***');
  console.log(`Failed: ${msg}`);
  if (/535|Invalid login|Username and Password/i.test(msg)) console.log('Hint: use a Google APP PASSWORD (2-Step Verification must be on), not the normal password.');
  process.exit(1);
}
