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

async function main(): Promise<number> {
  loadEnv({ path: '.env' });
  loadEnv({ path: '.env.local', override: true });

  const to = process.argv[2]?.trim();
  if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to) || to === 'aapka-apna@gmail.com') {
    console.log('Usage: npm run mail:test -- your-real-address@example.com');
    console.log('(write YOUR OWN email address, the one where you want to receive the test)');
    return 2;
  }
  const cfg = loadMailConfig();
  const problems = mailProblems(cfg);
  if (problems.length) {
    console.log('Cannot send yet:\n- ' + problems.join('\n- '));
    return 2;
  }
  console.log(`Sending from ${cfg.fromName} <${cfg.fromAddress}> via ${cfg.host}:${cfg.port} to ${to} ...`);
  try {
    const r = await smtpSender.send(cfg, to, testMail());
    console.log(`Sent. Message id: ${r.providerId}`);
    console.log('Now check the inbox AND the spam folder.');
    return 0;
  } catch (err) {
    const msg = (err instanceof Error ? err.message : String(err)).split(cfg.pass ?? '\u0000').join('***');
    console.log(`Failed: ${msg}`);
    if (/535|Invalid login|Username and Password/i.test(msg)) console.log('Hint: use a Google APP PASSWORD (2-Step Verification must be on), not the normal password.');
    return 1;
  }
}

main().then((code) => process.exit(code));
