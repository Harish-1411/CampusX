import nodemailer, { type Transporter } from 'nodemailer';
import { env } from '../config/env';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
}

/** Messages "sent" while SMTP is not configured. Used by tests and printed in the dev console. */
export const outbox: MailMessage[] = [];

let transporter: Transporter | null = null;
function getTransporter(): Transporter | null {
  if (!env.SMTP_HOST) return null;
  transporter ??= nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_SECURE,
    auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
  });
  return transporter;
}

export async function sendMail(message: MailMessage): Promise<void> {
  const smtp = getTransporter();
  if (!smtp) {
    outbox.push(message);
    if (outbox.length > 100) outbox.shift();
    if (!env.isTest) {
      console.log(`\n[mail:dev] To: ${message.to}\n[mail:dev] Subject: ${message.subject}\n${message.text}\n`);
    }
    return;
  }
  try {
    await smtp.sendMail({ from: env.EMAIL_FROM, ...message });
  } catch (err) {
    // E-mail failures must never break the request that triggered them.
    console.error('[mail] delivery failed:', (err as Error).message);
  }
}
