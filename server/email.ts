import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import nodemailer from 'nodemailer';
import { config } from './config.ts';
import { db, kvGet, kvSet, parseJson } from './db.ts';
import type { WatchMatch } from './watcher.ts';

const envFile = resolve(config.root, '.env.email');
if (config.dbPath !== ':memory:' && existsSync(envFile)) process.loadEnvFile(envFile);

export interface AlertEmail { subject: string; text: string }
type Sender = (message: AlertEmail) => Promise<void>;
const enabled = () => process.env.ALERT_EMAIL_ENABLED === '1';

function gmailConfig() {
  const user = process.env.GMAIL_USER?.trim() ?? '';
  const pass = process.env.GMAIL_APP_PASSWORD?.replace(/\s/g, '') ?? '';
  const to = process.env.ALERT_EMAIL_TO?.trim() || user;
  const address = /^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/;
  if (!address.test(user) || !address.test(to) || !/^[a-zA-Z0-9]{16}$/.test(pass)) {
    throw new Error('Configure GMAIL_USER, a 16-character GMAIL_APP_PASSWORD and optionally ALERT_EMAIL_TO in .env.email, then restart.');
  }
  return { user, pass, to };
}

function deliveryError(error: unknown): string {
  const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : '';
  if (code === 'EAUTH') return 'Gmail authentication failed. Check your account and app password.';
  if (['ETIMEDOUT', 'ECONNECTION', 'ESOCKET', 'EDNS'].includes(code)) return 'Could not connect securely to Gmail SMTP. Check network access and try again.';
  return 'Gmail did not accept the email. Check your configuration, sending limits and recipient, then retry.';
}

export async function sendAlertEmail(message: AlertEmail): Promise<void> {
  if (!enabled()) throw new Error('Email alerts are disabled. Set ALERT_EMAIL_ENABLED=1 and restart.');
  const { user, pass, to } = gmailConfig();
  const transport = nodemailer.createTransport({
    host: 'smtp.gmail.com', port: 465, secure: true,
    auth: { user, pass }, connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 20000,
    disableFileAccess: true, disableUrlAccess: true,
  });
  try {
    const result = await transport.sendMail({
      from: { name: 'AwardScout', address: user }, to,
      subject: message.subject.replace(/[\r\n]/g, ' '), text: message.text,
    });
    if (!result.accepted?.length || result.rejected?.length) throw new Error('Recipient rejected');
  } catch (error) {
    throw new Error(deliveryError(error));
  } finally {
    transport.close();
  }
}

export function emailStatus() {
  let configurationError: string | null = null;
  if (enabled()) {
    try { gmailConfig(); } catch (error) { configurationError = (error as Error).message; }
  }
  const counts = db.prepare(`SELECT
    SUM(CASE WHEN sent_at IS NULL THEN 1 ELSE 0 END) AS pending,
    MAX(sent_at) AS lastSentAt FROM email_deliveries`).get() as { pending: number | null; lastSentAt: number | null };
  const failure = db.prepare('SELECT last_error FROM email_deliveries WHERE last_error IS NOT NULL AND sent_at IS NULL ORDER BY notification_id DESC LIMIT 1')
    .get() as { last_error: string } | undefined;
  return { enabled: enabled(), configured: enabled() && !configurationError,
    recipient: enabled() && !configurationError ? gmailConfig().to : null,
    pending: counts.pending ?? 0, lastSentAt: counts.lastSentAt,
    error: configurationError ?? failure?.last_error ?? null };
}

export function queueAlertEmail(notificationId: number) {
  if (!enabled()) return;
  db.prepare('INSERT OR IGNORE INTO email_deliveries (notification_id, next_attempt_at) VALUES (?, ?)')
    .run(notificationId, Date.now());
}

let processing = false;
export async function processEmailQueue(send: Sender = sendAlertEmail) {
  if (!enabled() || processing) return;
  processing = true;
  try {
    const pending = db.prepare(`SELECT e.notification_id, e.attempts, n.title, n.body, n.data
      FROM email_deliveries e JOIN notifications n ON n.id = e.notification_id
      WHERE e.sent_at IS NULL AND e.next_attempt_at <= ? ORDER BY e.notification_id LIMIT 5`)
      .all(Date.now()) as { notification_id: number; attempts: number; title: string; body: string; data: string }[];
    for (const row of pending) {
      try {
        const data = parseJson<{ matches?: WatchMatch[] }>(row.data, {});
        const matches = data.matches?.map((match) => [
          match.title, `${match.miles.toLocaleString('en-US')} points`, match.source,
          match.seats ? `${match.seats} seats` : 'seat count unknown',
          match.taxesUsd !== undefined ? `Taxes: USD ${match.taxesUsd.toFixed(2)}` : '',
          match.totalUsd !== undefined ? `Estimated total: USD ${match.totalUsd.toFixed(2)}` : match.unknownCost ? 'Estimated cost unknown' : '',
          match.existingAvios ? `Requires ${match.existingAvios.toLocaleString('en-US')} eligible existing Avios; acquisition cost excluded` : '',
        ].filter(Boolean).join(' · ')).join('\n') ?? '';
        await send({ subject: row.title, text: `${row.body}\n\n${matches}\n\nReference availability may change. Confirm with the airline before booking.\nOpen AwardScout's Watchlist for details.` });
        db.prepare('UPDATE email_deliveries SET sent_at = ?, attempts = attempts + 1, last_error = NULL WHERE notification_id = ?')
          .run(Date.now(), row.notification_id);
      } catch {
        const message = 'Email delivery failed. Check Gmail configuration and connectivity; an automatic retry is scheduled.';
        console.warn(`[email] Notification ${row.notification_id}: ${message}`);
        db.prepare('UPDATE email_deliveries SET attempts = attempts + 1, next_attempt_at = ?, last_error = ? WHERE notification_id = ?')
          .run(Date.now() + Math.min(360, 5 * 2 ** Math.min(row.attempts, 7)) * 60000, message, row.notification_id);
      }
    }
  } finally {
    processing = false;
  }
}

let testing = false;
export async function testAlertEmail() {
  if (testing || Date.now() - kvGet('email:lastTest', 0) < 60000) {
    throw Object.assign(new Error('Wait one minute before sending another test email.'), { status: 429 });
  }
  testing = true;
  try {
    kvSet('email:lastTest', Date.now());
    await sendAlertEmail({ subject: 'AwardScout email test', text: 'Your Gmail email delivery is working. Watchlist matches will be emailed while the AwardScout backend is running.' });
    return { sent: true };
  } finally {
    testing = false;
  }
}
