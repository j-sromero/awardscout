import { afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import nodemailer from 'nodemailer';
import { db } from '../server/db.ts';
import { emailStatus, processEmailQueue, queueAlertEmail, sendAlertEmail } from '../server/email.ts';
import { createWatch, runWatch } from '../server/watcher.ts';
import { cacheClear } from '../server/db.ts';
import { mockFetch, seatsRoute } from './helpers.ts';

beforeEach(() => {
  db.exec('DELETE FROM email_deliveries; DELETE FROM notifications; DELETE FROM watches');
  cacheClear();
  process.env.ALERT_EMAIL_ENABLED = '1';
  process.env.GMAIL_USER = 'sender@example.com';
  process.env.GMAIL_APP_PASSWORD = 'abcdefghijklmnop';
  process.env.ALERT_EMAIL_TO = 'recipient@example.com';
});
afterEach(() => {
  mock.restoreAll();
  for (const key of ['ALERT_EMAIL_ENABLED', 'GMAIL_USER', 'GMAIL_APP_PASSWORD', 'ALERT_EMAIL_TO']) delete process.env[key];
});

function notification() {
  return Number(db.prepare('INSERT INTO notifications (created_at, title, body, data) VALUES (?, ?, ?, ?)')
    .run(Date.now(), 'New MAD-JFK award', 'Business award found', '{"matches":[]}').lastInsertRowid);
}

test('email configuration exposes status but never the app password; invalid setup is explicit', () => {
  assert.equal(emailStatus().configured, true);
  assert.equal(emailStatus().recipient, 'recipient@example.com');
  assert.ok(!JSON.stringify(emailStatus()).includes('abcdefghijklmnop'));
  delete process.env.GMAIL_APP_PASSWORD;
  assert.equal(emailStatus().configured, false);
  assert.match(emailStatus().error!, /Configure GMAIL_USER/);
});

test('disabled email never queues or sends existing pending messages', async () => {
  delete process.env.ALERT_EMAIL_ENABLED;
  queueAlertEmail(notification());
  assert.equal(emailStatus().pending, 0);
  let called = false;
  await processEmailQueue(async () => { called = true; });
  assert.equal(called, false);
  await assert.rejects(() => sendAlertEmail({ subject: 'Test', text: 'Test' }), /disabled/);
});

test('persistent queue deduplicates notification IDs and never resends sent messages', async () => {
  const id = notification();
  queueAlertEmail(id); queueAlertEmail(id);
  assert.equal(emailStatus().pending, 1);
  const messages: { subject: string; text: string }[] = [];
  const sender = async (message: { subject: string; text: string }) => { messages.push(message); };
  await processEmailQueue(sender);
  await processEmailQueue(sender);
  assert.equal(messages.length, 1);
  assert.match(messages[0].subject, /MAD-JFK/);
  assert.equal(emailStatus().pending, 0);
  assert.ok(emailStatus().lastSentAt);
});

test('delivery failures remain visible and retry without losing the alert', async () => {
  queueAlertEmail(notification());
  await processEmailQueue(async () => { throw new Error('test failure'); });
  assert.equal(emailStatus().pending, 1);
  assert.match(emailStatus().error!, /delivery failed/);
  let calls = 0;
  await processEmailQueue(async () => { calls++; });
  assert.equal(calls, 0, 'backoff prevents immediate duplicate attempts');
  db.exec('UPDATE email_deliveries SET next_attempt_at = 0');
  await processEmailQueue(async () => { calls++; });
  assert.equal(calls, 1);
  assert.equal(emailStatus().error, null);
});

test('Gmail transport uses TLS, server-side credentials, fixed recipient and sanitized subject', async () => {
  let message: Record<string, unknown> | undefined;
  const close = mock.fn();
  const transport = mock.method(nodemailer, 'createTransport', (options: unknown) => {
    assert.deepEqual(options, {
      host: 'smtp.gmail.com', port: 465, secure: true,
      auth: { user: 'sender@example.com', pass: 'abcdefghijklmnop' },
      connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 20000,
      disableFileAccess: true, disableUrlAccess: true,
    });
    return { sendMail: async (input: Record<string, unknown>) => {
      message = input;
      return { accepted: ['recipient@example.com'], rejected: [] };
    }, close };
  });
  await sendAlertEmail({ subject: 'Test\r\nheader', text: 'A new award' });
  assert.equal(transport.mock.callCount(), 1);
  assert.equal(message?.to, 'recipient@example.com');
  assert.equal(message?.subject, 'Test  header');
  assert.equal(close.mock.callCount(), 1);
});

test('initial watch matches queue email once; unchanged matches do not create duplicate emails', async () => {
  mockFetch(seatsRoute());
  const watch = createWatch({ spec: { kind: 'flight', query: {
    origins: ['MAD'], destinations: ['TYO'], startDate: '2027-03-01', endDate: '2027-03-31', cabins: ['business'],
  } } });
  await runWatch(watch.id, { manual: true });
  assert.equal(emailStatus().pending, 1);
  await runWatch(watch.id, { manual: true });
  assert.equal(emailStatus().pending, 1);
});
