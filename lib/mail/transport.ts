import nodemailer, { type Transporter } from 'nodemailer';
import type { MailConfig } from './config';
import type { RenderedMail } from './templates';

/** Anything that can send one prepared email. Tests pass a fake one. */
export interface MailSender {
  send(cfg: MailConfig, to: string, mail: RenderedMail): Promise<{ providerId: string | null }>;
}

let cached: { key: string; transport: Transporter } | null = null;

function smtpTransport(cfg: MailConfig): Transporter {
  const key = `${cfg.host}:${cfg.port}:${cfg.user}`;
  if (cached?.key === key) return cached.transport;
  const transport = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.port === 465, // 465 = SSL from the start; 587 upgrades with STARTTLS
    auth: { user: cfg.user ?? '', pass: cfg.pass ?? '' },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
  cached = { key, transport };
  return transport;
}

/** The real sender: SMTP (Google Workspace / Gmail by default). */
export const smtpSender: MailSender = {
  async send(cfg, to, mail) {
    if (!cfg.fromAddress) throw new Error('MAIL_FROM_ADDRESS is not set');
    const info = await smtpTransport(cfg).sendMail({
      from: { name: cfg.fromName, address: cfg.fromAddress },
      to,
      ...(cfg.replyTo ? { replyTo: cfg.replyTo } : {}),
      subject: mail.subject,
      text: mail.text,
      html: mail.html,
      // automatic mail: please do not auto-reply to it
      headers: { 'Auto-Submitted': 'auto-generated', 'X-Auto-Response-Suppress': 'OOF, AutoReply' },
    });
    return { providerId: typeof info.messageId === 'string' ? info.messageId : null };
  },
};
