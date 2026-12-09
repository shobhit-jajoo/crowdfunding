// Outgoing email via SMTP (nodemailer). Free options: Gmail with an App Password, or Brevo's free plan.
// Development without SMTP_HOST: the message is written to the log instead (clearly marked), so the
// verification flow can be exercised locally. Production refuses to start without SMTP (config/env.js).
import nodemailer from 'nodemailer';
import { config } from '../config/env.js';
import { logger } from './logger.js';

let transport;
const outbox = []; // test/dev inspection only (never used in production)

export const mailerMode = () => (config.email.smtp ? 'smtp' : 'log');

export async function sendMail({ to, subject, text, html }) {
  if (!config.email.smtp) {
    if (config.isProd) throw new Error('SMTP is not configured');
    outbox.push({ to, subject, text, at: Date.now() });
    if (outbox.length > 50) outbox.shift();
    if (config.env !== 'test') logger.info(`[mail:dev-log] to=${to} subject="${subject}"\n${text}`);
    return { logged: true };
  }
  transport ??= nodemailer.createTransport({ ...config.email.smtp, connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 15_000 });
  await transport.sendMail({ from: config.email.from, to, subject, text, html });
  return { sent: true };
}

/** Last messages "sent" in log mode (tests read verification links from here). */
export const devOutbox = () => (config.isProd ? [] : outbox);
