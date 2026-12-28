import crypto from 'node:crypto';
import net from 'node:net';
import nodemailer from 'nodemailer';
import {
  readStore,
  writeStore,
  type EmailEventType,
  type SignalOutcomeCategory,
  type SignalOutcomeRecord,
  type SmtpConfig,
  type UserAlertRecord,
  type UserRecord,
} from './storage.ts';

const MAX_EMAIL_LOGS = 200;
const MAX_EVENT_KEYS = 600;
const EMAIL_REGEX = /^[^\s@<>(),;:"[\]\\]+@[^\s@<>(),;:"[\]\\]+\.[^\s@<>(),;:"[\]\\]{2,}$/;

export function stripHeaderBreaks(value: string): string {
  return String(value || '').replace(/[\r\n\0]+/g, ' ').trim();
}

export function isValidEmail(email: string): boolean {
  const cleaned = stripHeaderBreaks(email);
  return cleaned.length <= 254 && EMAIL_REGEX.test(cleaned);
}

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeHttpUrl(raw?: string): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function validateSmtpHost(hostRaw: string): { ok: boolean; error?: string; host: string } {
  const host = stripHeaderBreaks(hostRaw).toLowerCase();
  if (!host) {
    return { ok: false, error: 'SMTP host is required', host: '' };
  }
  if (host.length > 253 || /[\s/@?#:]/.test(host)) {
    return { ok: false, error: 'Invalid SMTP hostname format', host: '' };
  }
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host === 'metadata.google.internal' ||
    host.endsWith('.internal') ||
    host.endsWith('.local')
  ) {
    return { ok: false, error: 'Private or loopback SMTP hosts are not permitted', host: '' };
  }
  const ipVersion = net.isIP(host);
  if (ipVersion === 4) {
    const parts = host.split('.').map(Number);
    const [a, b] = parts;
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      a >= 224
    ) {
      return { ok: false, error: 'Private or loopback SMTP IP addresses are not permitted', host: '' };
    }
  } else if (ipVersion === 6) {
    if (
      host === '::1' ||
      host === '::' ||
      host.startsWith('fc') ||
      host.startsWith('fd') ||
      host.startsWith('fe80')
    ) {
      return { ok: false, error: 'Private or loopback SMTP IPv6 addresses are not permitted', host: '' };
    }
  }
  return { ok: true, host };
}

function isSmtpReady(config: SmtpConfig): boolean {
  if (!config.enabled) return false;
  const hostCheck = validateSmtpHost(config.host);
  if (!hostCheck.ok) return false;
  if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535) return false;
  if (!isValidEmail(config.fromEmail)) return false;
  return true;
}

function appendEmailLog(
  eventType: EmailEventType,
  recipient: string,
  subject: string,
  status: 'SENT' | 'FAILED',
  error?: string
): void {
  const store = readStore();
  store.emailLogs.unshift({
    id: `eml_${crypto.randomBytes(4).toString('hex')}`,
    timestamp: new Date().toISOString(),
    eventType,
    recipient,
    subject: stripHeaderBreaks(subject).slice(0, 180),
    status,
    error: error ? String(error).slice(0, 300) : undefined,
  });
  store.emailLogs = store.emailLogs.slice(0, MAX_EMAIL_LOGS);
  writeStore(store);
}

function claimEventKey(eventKey: string): boolean {
  const store = readStore();
  if (store.emailedEventKeys.includes(eventKey)) {
    return false;
  }
  store.emailedEventKeys.unshift(eventKey);
  store.emailedEventKeys = store.emailedEventKeys.slice(0, MAX_EVENT_KEYS);
  writeStore(store);
  return true;
}

function releaseEventKey(eventKey: string): void {
  const store = readStore();
  const next = store.emailedEventKeys.filter((k) => k !== eventKey);
  if (next.length !== store.emailedEventKeys.length) {
    store.emailedEventKeys = next;
    writeStore(store);
  }
}

export function getEligibleEmailUsers(): UserRecord[] {
  const store = readStore();
  return store.users.filter(
    (u) => u.status === 'active' && u.emailEnabled !== false && isValidEmail(u.email)
  );
}

export function normalizeSecurityForPort(
  port: number,
  security: SmtpConfig['security']
): SmtpConfig['security'] {
  if (port === 465) return 'ssl';
  if ((port === 587 || port === 2525) && security === 'ssl') return 'starttls';
  return security;
}

function probeTcpPort(host: string, port: number, timeoutMs = 3000): Promise<boolean> {
  return new Promise((resolve) => {
    const sock = net.createConnection({ host, port, family: 4, timeout: timeoutMs });
    sock.once('connect', () => {
      sock.destroy();
      resolve(true);
    });
    sock.once('timeout', () => {
      sock.destroy();
      resolve(false);
    });
    sock.once('error', () => {
      sock.destroy();
      resolve(false);
    });
  });
}

function buildTransporter(config: SmtpConfig) {
  const hostCheck = validateSmtpHost(config.host);
  if (!hostCheck.ok) {
    throw new Error(hostCheck.error || 'Invalid SMTP host');
  }
  const effectivePort = Number(config.port) || (config.security === 'ssl' ? 465 : 587);
  const effectiveSecurity = normalizeSecurityForPort(effectivePort, config.security);
  const secure = effectiveSecurity === 'ssl';
  const auth =
    config.username && config.password
      ? { user: config.username, pass: config.password }
      : undefined;

  return nodemailer.createTransport({
    host: hostCheck.host,
    port: effectivePort,
    family: 4,
    secure,
    requireTLS: effectiveSecurity === 'starttls',
    ignoreTLS: effectiveSecurity === 'none',
    auth,
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 20000,
    tls: {
      minVersion: 'TLSv1.2',
      servername: hostCheck.host,
    },
  } as Parameters<typeof nodemailer.createTransport>[0]);
}

function formatFromHeader(config: SmtpConfig): string {
  const safeName = stripHeaderBreaks(config.fromName || 'SignalDesk Alerts').replace(/"/g, '');
  const safeEmail = stripHeaderBreaks(config.fromEmail);
  return safeName ? `"${safeName}" <${safeEmail}>` : safeEmail;
}

function wrapEmailLayout(
  badgeText: string,
  badgeColor: string,
  title: string,
  bodyHtml: string
): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${escapeHtml(title)}</title>
</head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
          <tr>
            <td style="padding:18px 24px;background:#0f172a;color:#ffffff;">
              <span style="font-size:16px;font-weight:700;letter-spacing:-0.01em;">SignalDesk</span>
              <span style="display:inline-block;margin-left:10px;padding:3px 8px;border-radius:4px;font-size:10px;font-weight:700;letter-spacing:0.05em;text-transform:uppercase;background:${badgeColor};color:#ffffff;">${escapeHtml(badgeText)}</span>
            </td>
          </tr>
          <tr>
            <td style="padding:24px;">
              <h1 style="margin:0 0 12px;font-size:20px;line-height:1.3;color:#0f172a;">${escapeHtml(title)}</h1>
              ${bodyHtml}
            </td>
          </tr>
          <tr>
            <td style="padding:14px 24px;background:#f8fafc;border-top:1px solid #e2e8f0;font-size:11px;color:#64748b;line-height:1.5;">
              Automated notification from SignalDesk · Market research &amp; advisory only (not SEBI-registered investment advice).<br/>
              You can turn off email alerts anytime inside the Alerts tab of your dashboard.
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function formatPriceWithUnit(value: number, category?: SignalOutcomeCategory, unit?: string): string {
  const safeVal = Number.isFinite(value) ? value : 0;
  if (unit === '$') {
    return `$${safeVal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  const formatted = safeVal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (category === 'INDICES') return formatted;
  return `₹${formatted}`;
}

function categoryLabel(category?: SignalOutcomeCategory): string {
  if (category === 'INDICES') return 'F&O';
  if (category === 'COMMODITIES') return 'Commodities';
  return 'Stocks';
}

async function sendSingleEmail(
  config: SmtpConfig,
  eventType: EmailEventType,
  recipient: string,
  subject: string,
  html: string,
  text: string
): Promise<{ ok: boolean; error?: string }> {
  const cleanRecipient = stripHeaderBreaks(recipient);
  const cleanSubject = stripHeaderBreaks(subject);
  if (!isValidEmail(cleanRecipient)) {
    appendEmailLog(eventType, cleanRecipient || '(invalid)', cleanSubject, 'FAILED', 'Invalid recipient email');
    return { ok: false, error: 'Invalid recipient email address' };
  }
  try {
    const transporter = buildTransporter(config);
    await transporter.sendMail({
      from: formatFromHeader(config),
      to: cleanRecipient,
      replyTo: isValidEmail(config.replyTo) ? stripHeaderBreaks(config.replyTo) : undefined,
      subject: cleanSubject,
      text,
      html,
    });
    appendEmailLog(eventType, cleanRecipient, cleanSubject, 'SENT');
    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'SMTP delivery failed';
    appendEmailLog(eventType, cleanRecipient, cleanSubject, 'FAILED', msg);
    return { ok: false, error: msg };
  }
}

async function sendBulkEmail(
  config: SmtpConfig,
  eventType: EmailEventType,
  recipients: string[],
  subject: string,
  html: string,
  text: string
): Promise<{ sentCount: number; failedCount: number }> {
  let sentCount = 0;
  let failedCount = 0;
  const uniqueRecipients = Array.from(
    new Set(recipients.map((r) => stripHeaderBreaks(r).toLowerCase()).filter(isValidEmail))
  );
  if (uniqueRecipients.length === 0) return { sentCount: 0, failedCount: 0 };

  let transporter: ReturnType<typeof nodemailer.createTransport>;
  try {
    transporter = buildTransporter(config);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Invalid SMTP configuration';
    appendEmailLog(eventType, `${uniqueRecipients.length} users`, subject, 'FAILED', msg);
    return { sentCount: 0, failedCount: uniqueRecipients.length };
  }

  const from = formatFromHeader(config);
  const replyTo = isValidEmail(config.replyTo) ? stripHeaderBreaks(config.replyTo) : undefined;
  const cleanSubject = stripHeaderBreaks(subject);

  for (const recipient of uniqueRecipients) {
    try {
      await transporter.sendMail({
        from,
        to: recipient,
        replyTo,
        subject: cleanSubject,
        text,
        html,
      });
      appendEmailLog(eventType, recipient, cleanSubject, 'SENT');
      sentCount += 1;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'SMTP delivery failed';
      appendEmailLog(eventType, recipient, cleanSubject, 'FAILED', msg);
      failedCount += 1;
    }
  }
  return { sentCount, failedCount };
}

export async function sendTestSmtpEmail(
  config: SmtpConfig,
  recipient: string
): Promise<{ ok: boolean; message: string }> {
  const hostCheck = validateSmtpHost(config.host);
  if (!hostCheck.ok) {
    return { ok: false, message: hostCheck.error || 'Invalid SMTP host' };
  }
  if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535) {
    return { ok: false, message: 'SMTP port must be between 1 and 65535' };
  }
  if (!isValidEmail(config.fromEmail)) {
    return { ok: false, message: 'Please provide a valid From Email address' };
  }
  if (!isValidEmail(recipient)) {
    return { ok: false, message: 'Please enter a valid test recipient email address' };
  }

  const subject = 'SignalDesk SMTP Test Email — Configuration Verified';
  const sentAtIST = new Date().toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  const html = wrapEmailLayout(
    'SMTP Test',
    '#2563eb',
    'Your Email SMTP Setup Is Working',
    `<p style="margin:0 0 12px;font-size:14px;line-height:1.6;color:#334155;">
      This test message confirms that SignalDesk can connect to your SMTP server and send automatic alerts to registered users.
    </p>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;font-size:13px;">
      <tr><td style="padding:10px 14px;color:#64748b;border-bottom:1px solid #e2e8f0;">SMTP Host</td><td style="padding:10px 14px;font-family:monospace;font-weight:600;border-bottom:1px solid #e2e8f0;">${escapeHtml(config.host)}:${escapeHtml(config.port)}</td></tr>
      <tr><td style="padding:10px 14px;color:#64748b;border-bottom:1px solid #e2e8f0;">Security</td><td style="padding:10px 14px;font-family:monospace;font-weight:600;border-bottom:1px solid #e2e8f0;">${escapeHtml(config.security.toUpperCase())}</td></tr>
      <tr><td style="padding:10px 14px;color:#64748b;">Sent At (IST)</td><td style="padding:10px 14px;font-family:monospace;">${escapeHtml(sentAtIST)}</td></tr>
    </table>`
  );
  const text = `SignalDesk SMTP Test Email\n\nYour SMTP configuration (${config.host}:${config.port}, ${config.security.toUpperCase()}) is working.\nSent at (IST): ${sentAtIST}`;

  const effectiveSecurity = normalizeSecurityForPort(config.port, config.security);
  const effectiveConfig: SmtpConfig = {
    ...config,
    host: hostCheck.host,
    security: effectiveSecurity,
  };

  const res = await sendSingleEmail(effectiveConfig, 'TEST', recipient, subject, html, text);

  let finalMessage = res.ok
    ? `Test email sent successfully to ${stripHeaderBreaks(recipient)}`
    : res.error || 'Failed to send test email';

  if (!res.ok && res.error && /timeout|timed?\s*out|greeting never received|econnrefused/i.test(res.error)) {
    const altPort = effectiveConfig.port === 465 ? 587 : 465;
    const altLabel = altPort === 465 ? '465 (SSL/TLS)' : '587 (STARTTLS)';
    const altReachable = await probeTcpPort(hostCheck.host, altPort, 3000);

    if (effectiveConfig.port === 25) {
      finalMessage = `Connection timeout on port 25 — cloud hosting blocks outbound port 25 by default.${
        altReachable
          ? ` Switch to Port ${altLabel} (reachable) and try again.`
          : ' Try Port 587 (STARTTLS) or 465 (SSL/TLS).'
      }`;
    } else if (altReachable) {
      finalMessage = `${res.error} on ${hostCheck.host}:${effectiveConfig.port} (${effectiveSecurity.toUpperCase()}). Port ${altLabel} is reachable — switch to ${altLabel}, save, and test again.`;
    } else {
      finalMessage = `${res.error} connecting to ${hostCheck.host}:${effectiveConfig.port} (${effectiveSecurity.toUpperCase()}). Double-check the SMTP host name, firewall rules, or try Port 465 (SSL/TLS) / 587 (STARTTLS).`;
    }
  }

  const store = readStore();
  store.smtpConfig.lastTestedAt = new Date().toISOString();
  store.smtpConfig.lastStatus = res.ok
    ? `Verified — test email sent to ${stripHeaderBreaks(recipient)}`
    : `Test failed: ${finalMessage.slice(0, 180)}`;
  writeStore(store);

  return { ok: res.ok, message: finalMessage };
}

export interface NewRecommendationEmailInput {
  dateIST: string;
  category: SignalOutcomeCategory;
  symbol: string;
  name?: string;
  sector?: string;
  direction: 'BUY' | 'SELL';
  entryPrice: number;
  targetPrice1: number;
  targetPrice2?: number;
  stopLoss: number;
  riskRewardRatio?: string;
  score?: number;
  conviction?: 'HIGH' | 'MODERATE';
  aiThesis?: string;
  signalTimeIST?: string;
  unit?: string;
}

export async function notifyNewRecommendation(rec: NewRecommendationEmailInput): Promise<void> {
  const { smtpConfig } = readStore();
  if (!isSmtpReady(smtpConfig) || !smtpConfig.notifyNewRecommendation) return;

  const recipients = getEligibleEmailUsers().map((u) => u.email);
  if (recipients.length === 0) return;

  const key = `new_rec:${rec.dateIST}:${rec.category}:${rec.symbol}:${rec.direction}`;
  if (!claimEventKey(key)) return;

  const isBuy = rec.direction === 'BUY';
  const cat = categoryLabel(rec.category);
  const badgeColor = isBuy ? '#059669' : '#dc2626';
  const subject = `[New ${cat} ${rec.direction}] ${rec.symbol} — Entry ${formatPriceWithUnit(rec.entryPrice, rec.category, rec.unit)}`;
  const t2Row =
    typeof rec.targetPrice2 === 'number' && rec.targetPrice2 > 0
      ? `<tr><td style="padding:10px 14px;color:#64748b;border-bottom:1px solid #e2e8f0;">Target 2</td><td style="padding:10px 14px;font-family:monospace;font-weight:700;color:#047857;border-bottom:1px solid #e2e8f0;">${escapeHtml(formatPriceWithUnit(rec.targetPrice2, rec.category, rec.unit))}</td></tr>`
      : '';
  const thesisBlock = rec.aiThesis
    ? `<p style="margin:16px 0 0;padding:12px 14px;background:#f8fafc;border-left:3px solid #2563eb;font-size:13px;line-height:1.5;color:#334155;"><strong>Research Note:</strong> ${escapeHtml(rec.aiThesis)}</p>`
    : '';

  const html = wrapEmailLayout(
    `New ${cat} ${rec.direction}`,
    badgeColor,
    `${rec.symbol}${rec.name ? ` · ${rec.name}` : ''}`,
    `<p style="margin:0 0 14px;font-size:14px;line-height:1.5;color:#334155;">
      A new qualified <strong>${escapeHtml(rec.direction)}</strong> setup has been issued in the <strong>${escapeHtml(cat)}</strong> desk${rec.signalTimeIST ? ` at ${escapeHtml(rec.signalTimeIST)} IST` : ''}.
    </p>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;font-size:13px;">
      <tr><td style="padding:10px 14px;color:#64748b;border-bottom:1px solid #e2e8f0;">Entry Level</td><td style="padding:10px 14px;font-family:monospace;font-weight:700;color:#1d4ed8;border-bottom:1px solid #e2e8f0;">${escapeHtml(formatPriceWithUnit(rec.entryPrice, rec.category, rec.unit))}</td></tr>
      <tr><td style="padding:10px 14px;color:#64748b;border-bottom:1px solid #e2e8f0;">Target 1</td><td style="padding:10px 14px;font-family:monospace;font-weight:700;color:#047857;border-bottom:1px solid #e2e8f0;">${escapeHtml(formatPriceWithUnit(rec.targetPrice1, rec.category, rec.unit))}</td></tr>
      ${t2Row}
      <tr><td style="padding:10px 14px;color:#64748b;border-bottom:1px solid #e2e8f0;">Stop Loss</td><td style="padding:10px 14px;font-family:monospace;font-weight:700;color:#b91c1c;border-bottom:1px solid #e2e8f0;">${escapeHtml(formatPriceWithUnit(rec.stopLoss, rec.category, rec.unit))}</td></tr>
      <tr><td style="padding:10px 14px;color:#64748b;">Conviction / Score</td><td style="padding:10px 14px;font-family:monospace;">${escapeHtml(rec.conviction || 'HIGH')}${rec.score ? ` · Score ${escapeHtml(rec.score.toFixed(1))}` : ''}${rec.riskRewardRatio ? ` · R:R ${escapeHtml(rec.riskRewardRatio)}` : ''}</td></tr>
    </table>
    ${thesisBlock}`
  );

  const text = `New ${cat} ${rec.direction} Recommendation: ${rec.symbol}\nEntry: ${formatPriceWithUnit(rec.entryPrice, rec.category, rec.unit)}\nTarget 1: ${formatPriceWithUnit(rec.targetPrice1, rec.category, rec.unit)}\n${rec.targetPrice2 ? `Target 2: ${formatPriceWithUnit(rec.targetPrice2, rec.category, rec.unit)}\n` : ''}Stop Loss: ${formatPriceWithUnit(rec.stopLoss, rec.category, rec.unit)}\n${rec.aiThesis ? `Note: ${rec.aiThesis}\n` : ''}`;

  const { sentCount } = await sendBulkEmail(smtpConfig, 'NEW_RECOMMENDATION', recipients, subject, html, text);
  if (sentCount === 0) {
    releaseEventKey(key);
  }
}

export async function notifyAlertTriggered(alert: UserAlertRecord, user: UserRecord): Promise<void> {
  const { smtpConfig } = readStore();
  if (!isSmtpReady(smtpConfig) || !smtpConfig.notifyAlertTriggered) return;
  if (user.status !== 'active' || user.emailEnabled === false || !isValidEmail(user.email)) return;

  const stamp = alert.lastTriggeredAt || new Date().toISOString().slice(0, 16);
  const key = `alert:${alert.id}:${stamp}`;
  if (!claimEventKey(key)) return;

  const isBuy = alert.side === 'BUY';
  const badgeColor = isBuy ? '#059669' : '#dc2626';
  const condLabel = alert.condition.replace(/_/g, ' ').toUpperCase();
  const subject = `[Alert Triggered] ${alert.symbol} (${alert.side}) — ${condLabel}`;

  const html = wrapEmailLayout(
    'Alert Triggered',
    badgeColor,
    `${alert.symbol} · ${alert.companyName || alert.symbol}`,
    `<p style="margin:0 0 14px;font-size:14px;line-height:1.5;color:#334155;">
      Your custom <strong>${escapeHtml(alert.side)}</strong> alert just triggered on live market data.
    </p>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;font-size:13px;">
      <tr><td style="padding:10px 14px;color:#64748b;border-bottom:1px solid #e2e8f0;">Condition</td><td style="padding:10px 14px;font-family:monospace;font-weight:600;border-bottom:1px solid #e2e8f0;">${escapeHtml(condLabel)}${alert.threshold ? ` (${escapeHtml(alert.threshold)})` : ''}</td></tr>
      <tr><td style="padding:10px 14px;color:#64748b;border-bottom:1px solid #e2e8f0;">Trigger Details</td><td style="padding:10px 14px;color:#0f172a;border-bottom:1px solid #e2e8f0;">${escapeHtml(alert.lastMessage || 'Condition matched')}</td></tr>
      <tr><td style="padding:10px 14px;color:#64748b;">Triggered At</td><td style="padding:10px 14px;font-family:monospace;">${escapeHtml(new Date(alert.lastTriggeredAt || Date.now()).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }))} IST</td></tr>
    </table>`
  );

  const text = `Your SignalDesk Alert Triggered: ${alert.symbol} (${alert.side})\nCondition: ${condLabel}${alert.threshold ? ` (${alert.threshold})` : ''}\nDetails: ${alert.lastMessage || 'Condition matched'}`;

  const res = await sendSingleEmail(smtpConfig, 'ALERT_TRIGGERED', user.email, subject, html, text);
  if (!res.ok) {
    releaseEventKey(key);
  }
}

export async function notifyRecommendationTriggered(outcome: SignalOutcomeRecord): Promise<void> {
  const { smtpConfig } = readStore();
  if (!isSmtpReady(smtpConfig) || !smtpConfig.notifyRecommendationTriggered) return;

  const recipients = getEligibleEmailUsers().map((u) => u.email);
  if (recipients.length === 0) return;

  const hitLevel = outcome.hitLevel || (outcome.status === 'TARGET_HIT' ? 'TARGET_1' : 'STOP_LOSS');
  const key = `outcome:${outcome.id}:${hitLevel}`;
  if (!claimEventKey(key)) return;

  const cat = categoryLabel(outcome.category);
  const isTarget = outcome.status === 'TARGET_HIT';
  const hitLabel =
    hitLevel === 'TARGET_2' ? 'Target 2 Hit' : hitLevel === 'TARGET_1' ? 'Target 1 Hit' : 'Stop Loss Hit';
  const badgeColor = isTarget ? '#059669' : '#dc2626';
  const hitPriceStr =
    typeof outcome.hitPrice === 'number'
      ? formatPriceWithUnit(outcome.hitPrice, outcome.category)
      : '—';
  const pctStr =
    typeof outcome.gainPct === 'number'
      ? `${outcome.gainPct >= 0 ? '+' : ''}${outcome.gainPct.toFixed(2)}%`
      : '—';
  const rStr =
    typeof outcome.returnR === 'number'
      ? `${outcome.returnR >= 0 ? '+' : ''}${outcome.returnR.toFixed(2)}R`
      : '—';

  const subject = `[${hitLabel}] ${outcome.symbol} (${cat} ${outcome.direction}) · ${pctStr}`;
  const html = wrapEmailLayout(
    hitLabel,
    badgeColor,
    `${outcome.symbol}${outcome.name ? ` · ${outcome.name}` : ''}`,
    `<p style="margin:0 0 14px;font-size:14px;line-height:1.5;color:#334155;">
      A tracked <strong>${escapeHtml(cat)} ${escapeHtml(outcome.direction)}</strong> recommendation has reached <strong>${escapeHtml(hitLabel)}</strong>${outcome.hitTimeIST ? ` at ${escapeHtml(outcome.hitTimeIST)} IST` : ''}.
    </p>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;font-size:13px;">
      <tr><td style="padding:10px 14px;color:#64748b;border-bottom:1px solid #e2e8f0;">Entry Price</td><td style="padding:10px 14px;font-family:monospace;border-bottom:1px solid #e2e8f0;">${escapeHtml(formatPriceWithUnit(outcome.entryPrice, outcome.category))}</td></tr>
      <tr><td style="padding:10px 14px;color:#64748b;border-bottom:1px solid #e2e8f0;">Trigger / Hit Price</td><td style="padding:10px 14px;font-family:monospace;font-weight:700;color:${badgeColor};border-bottom:1px solid #e2e8f0;">${escapeHtml(hitPriceStr)}</td></tr>
      <tr><td style="padding:10px 14px;color:#64748b;">Move / Return</td><td style="padding:10px 14px;font-family:monospace;font-weight:700;color:${badgeColor};">${escapeHtml(pctStr)} (${escapeHtml(rStr)})</td></tr>
    </table>`
  );

  const text = `${hitLabel}: ${outcome.symbol} (${cat} ${outcome.direction})\nEntry: ${formatPriceWithUnit(outcome.entryPrice, outcome.category)}\nHit Price: ${hitPriceStr}\nMove: ${pctStr} (${rStr})`;

  const { sentCount } = await sendBulkEmail(
    smtpConfig,
    'RECOMMENDATION_TRIGGERED',
    recipients,
    subject,
    html,
    text
  );
  if (sentCount === 0) {
    releaseEventKey(key);
  }
}

export interface MarketNewsEmailInput {
  title: string;
  uri?: string;
  source?: string;
  publishedAt?: string;
}

const CRITICAL_NEWS_PATTERNS: Array<{ regex: RegExp; tag: string }> = [
  { regex: /\b(rbi|reserve bank of india)\b.*\b(rate|repo|hike|cut|policy|crr|shock|surprise|governor)\b/i, tag: 'RBI Policy' },
  { regex: /\b(fed|federal reserve|fomc|powell)\b.*\b(rate|hike|cut|pause|policy|minutes|inflation|shock)\b/i, tag: 'US Fed / FOMC' },
  { regex: /\b(union budget|interim budget|finance minister|nirmala sitharaman)\b/i, tag: 'Union Budget' },
  { regex: /\b(circuit breaker|trading halt|market crash|black monday|flash crash)\b/i, tag: 'Market Alert' },
  { regex: /\b(war|airstrike|missile|invasion|nuclear|military strike|ceasefire|sanction)\b/i, tag: 'Geopolitical' },
  { regex: /\b(tariff|trade war|export ban|import duty)\b/i, tag: 'Trade / Tariff' },
  { regex: /\b(sebi)\b.*\b(ban|order|circular|rule|regulation|crackdown|penalty|margin)\b/i, tag: 'SEBI Notice' },
  { regex: /\b(recession|banking crisis|bank collapse|sovereign default|credit downgrade|moody's|s&p downgrade|fitch downgrade)\b/i, tag: 'Macro Risk' },
];

const HIGH_NEWS_PATTERNS: Array<{ regex: RegExp; tag: string }> = [
  { regex: /\b(cpi|wpi|inflation|gdp|pmi|nonfarm|payroll|jobs data|unemployment)\b/i, tag: 'Macro Data' },
  { regex: /\b(opec|crude oil|brent)\b.*\b(cut|surge|plunge|spike|rally|crash|shock|output)\b/i, tag: 'Crude Oil Move' },
  { regex: /\b(nifty|sensex|bank nifty|dow|nasdaq|s&p 500)\b.*\b(crash|plunge|slump|tumble|surge|rally|soar|record high|all-time high|tank|sell-off|selloff)\b/i, tag: 'Index Move' },
  { regex: /\b(rupee|usd\/inr|dollar index)\b.*\b(low|high|plunge|crash|surge|record|fall)\b/i, tag: 'FX / Rupee' },
  { regex: /\b(q[1-4]|quarterly|annual)\b.*\b(results|earnings|profit|loss|guidance)\b.*\b(beat|miss|surge|plunge|jump|drop|shock|cut)\b/i, tag: 'Major Earnings' },
  { regex: /\b(fii|fpi)\b.*\b(outflow|inflow|sell|buy)\b.*\b(record|crore|billion|surge|heavy)\b/i, tag: 'Institutional Flows' },
  { regex: /\b(merger|acquisition|demerger|ipo|buyback|bonus|stock split|block deal)\b.*\b(billion|crore|record|mega|approved)\b/i, tag: 'Corporate Action' },
  { regex: /\b(election result|exit poll|supreme court|parliament|cabinet)\b/i, tag: 'Policy / Event' },
];

export function classifyHighImpactNews(
  item: MarketNewsEmailInput
): { impactLevel: 'CRITICAL' | 'HIGH'; tag: string } | null {
  const title = String(item.title || '').trim();
  if (title.length < 15) return null;
  for (const rule of CRITICAL_NEWS_PATTERNS) {
    if (rule.regex.test(title)) {
      return { impactLevel: 'CRITICAL', tag: rule.tag };
    }
  }
  for (const rule of HIGH_NEWS_PATTERNS) {
    if (rule.regex.test(title)) {
      return { impactLevel: 'HIGH', tag: rule.tag };
    }
  }
  return null;
}

export async function processHighImpactNewsEmails(newsItems: MarketNewsEmailInput[]): Promise<void> {
  const { smtpConfig } = readStore();
  if (!isSmtpReady(smtpConfig) || !smtpConfig.notifyMarketNews) return;
  if (!Array.isArray(newsItems) || newsItems.length === 0) return;

  const recipients = getEligibleEmailUsers().map((u) => u.email);
  if (recipients.length === 0) return;

  // Send at most 2 major news alerts per scan cycle to avoid inbox flooding
  let dispatched = 0;
  for (const item of newsItems) {
    if (dispatched >= 2) break;
    const classified = classifyHighImpactNews(item);
    if (!classified) continue;

    const normTitle = stripHeaderBreaks(item.title).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const hash = crypto.createHash('sha1').update(normTitle).digest('hex').slice(0, 12);
    const key = `news:${hash}`;
    if (!claimEventKey(key)) continue;

    const safeLink = safeHttpUrl(item.uri);
    const badgeColor = classified.impactLevel === 'CRITICAL' ? '#dc2626' : '#d97706';
    const subject = `[${classified.impactLevel} Market News · ${classified.tag}] ${stripHeaderBreaks(item.title).slice(0, 95)}`;
    const linkHtml = safeLink
      ? `<p style="margin:14px 0 0;"><a href="${escapeHtml(safeLink)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:9px 14px;background:#0f172a;color:#ffffff;text-decoration:none;border-radius:6px;font-size:12px;font-weight:600;">Read Full Report</a></p>`
      : '';

    const html = wrapEmailLayout(
      `${classified.impactLevel} Impact News`,
      badgeColor,
      item.title,
      `<p style="margin:0 0 12px;font-size:14px;line-height:1.5;color:#334155;">
        A high-impact announcement has been detected under <strong>${escapeHtml(classified.tag)}</strong> that may create sharp volatility across stocks, F&amp;O indices, or commodities.
      </p>
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;font-size:13px;">
        <tr><td style="padding:10px 14px;color:#64748b;border-bottom:1px solid #e2e8f0;">Category</td><td style="padding:10px 14px;font-weight:600;border-bottom:1px solid #e2e8f0;">${escapeHtml(classified.tag)}</td></tr>
        <tr><td style="padding:10px 14px;color:#64748b;border-bottom:1px solid #e2e8f0;">Source</td><td style="padding:10px 14px;border-bottom:1px solid #e2e8f0;">${escapeHtml(item.source || 'Market Feed')}</td></tr>
        <tr><td style="padding:10px 14px;color:#64748b;">Published</td><td style="padding:10px 14px;font-family:monospace;">${escapeHtml(item.publishedAt || 'Just now')}</td></tr>
      </table>
      ${linkHtml}`
    );

    const text = `[${classified.impactLevel} Market News · ${classified.tag}]\n${item.title}\nSource: ${item.source || 'Market Feed'}${safeLink ? `\nLink: ${safeLink}` : ''}`;

    dispatched += 1;
    const { sentCount } = await sendBulkEmail(smtpConfig, 'MARKET_NEWS', recipients, subject, html, text);
    if (sentCount === 0) {
      releaseEventKey(key);
    }
  }
}
