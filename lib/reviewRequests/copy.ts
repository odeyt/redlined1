/**
 * Google review request emails. Owner-approved wording lives here and only
 * here. The sender fills the braces; it does not add sentences.
 *
 * No first name becomes "Hi there,". No vehicle becomes "your vehicle"
 * (the words that replace "your {vehicle}", so the subject stays grammatical).
 */

export const REVIEW_SUBJECT = 'How did we do on your {vehicle}?';

export const INITIAL_BODY =
  'Hi {firstName},\n\n'
  + 'Thanks for trusting {shopName} with your {vehicle}. If you have a minute, '
  + "we'd really appreciate an honest Google review. It helps other drivers find a shop they can trust.\n\n"
  + '[Leave a review]({googleReviewUrl})\n\n'
  + 'Thanks again,\n'
  + '{shopName}\n\n'
  + "Don't want these emails? [Unsubscribe]({unsubscribeUrl})";

export const REMINDER_BODY =
  'Hi {firstName}, just a quick follow-up. If you have a moment, an honest review of your visit would mean a lot to us: '
  + '[Leave a review]({googleReviewUrl}). Thank you! {shopName}\n\n'
  + "Don't want these emails? [Unsubscribe]({unsubscribeUrl})";

export const UNSUBSCRIBE_LINE = "Don't want these emails? [Unsubscribe]({unsubscribeUrl})";

export type ReviewEmailKind = 'initial' | 'reminder';

export interface ReviewEmailInput {
  kind: ReviewEmailKind;
  firstName: string | null;
  shopName: string;
  vehicle: string | null;
  reviewUrl: string;
  unsubscribeUrl: string;
}

export interface RenderedReviewEmail {
  subject: string;
  text: string;
  html: string;
}

const LINK = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g;

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** One line, with braces removed so a field cannot look like a template slot. */
function plain(value: string, max: number): string {
  return value
    .replace(/[{}]/g, '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

/** First word of the customer name, or null when there is nothing usable. */
export function firstNameOf(fullName: string | null | undefined): string | null {
  const token = (fullName ?? '').trim().split(/\s+/)[0] ?? '';
  const clean = plain(token, 40).replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9'-]+$/g, '');
  return clean || null;
}

/** Vehicle label, or null when the order has none. */
export function vehicleLabel(vehicle: string | null | undefined): string | null {
  const clean = plain(vehicle ?? '', 120);
  return clean || null;
}

function fill(template: string, input: ReviewEmailInput, shopName: string): string {
  const firstName = input.firstName ? plain(input.firstName, 40) : null;
  const vehicle = input.vehicle ? plain(input.vehicle, 120) : null;
  let text = template;
  if (firstName) text = text.replaceAll('{firstName}', firstName);
  else text = text.replaceAll('Hi {firstName},', 'Hi there,');
  if (vehicle) text = text.replaceAll('{vehicle}', vehicle);
  else text = text.replaceAll('your {vehicle}', 'your vehicle');
  text = text
    .replaceAll('{shopName}', shopName)
    .replaceAll('{googleReviewUrl}', input.reviewUrl)
    .replaceAll('{unsubscribeUrl}', input.unsubscribeUrl);
  if (/\{[a-zA-Z]+\}/.test(text)) {
    throw new Error('review email is missing a value');
  }
  return text;
}

function toPlain(body: string): string {
  return body.replace(LINK, (_match, label: string, url: string) => `${label}: ${url}`);
}

function paragraphHtml(paragraph: string): string {
  const parts: string[] = [];
  const re = new RegExp(LINK.source, 'g');
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(paragraph))) {
    parts.push(escapeHtml(paragraph.slice(last, match.index)).replace(/\n/g, '<br>'));
    parts.push(`<a href="${escapeHtml(match[2])}">${escapeHtml(match[1])}</a>`);
    last = match.index + match[0].length;
  }
  parts.push(escapeHtml(paragraph.slice(last)).replace(/\n/g, '<br>'));
  return `<p style="margin:0 0 14px;font-size:15px;line-height:1.6;">${parts.join('')}</p>`;
}

export function renderReviewEmail(input: ReviewEmailInput): RenderedReviewEmail {
  if (!input.reviewUrl || !input.unsubscribeUrl) {
    throw new Error('review email needs a review link and an unsubscribe link');
  }
  const shopName = plain(input.shopName, 80) || 'our shop';
  const subject = fill(REVIEW_SUBJECT, input, shopName);
  const body = fill(input.kind === 'reminder' ? REMINDER_BODY : INITIAL_BODY, input, shopName);
  const text = toPlain(body);
  const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:24px 12px;background:#f4f4f5;font-family:Arial,Helvetica,sans-serif;color:#18181b;">
  <div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:10px;padding:24px;">
    ${body.split(/\n\n/).map(paragraphHtml).join('\n    ')}
  </div>
</body>
</html>`;
  return { subject, text, html };
}
