import fs from 'fs';
import path from 'path';
import { INITIAL_BODY, REMINDER_BODY, REVIEW_SUBJECT, UNSUBSCRIBE_LINE, renderReviewEmail } from '../copy';
import { isGoogleReviewUrl } from '../url';

const REVIEW = 'https://g.page/r/example/review';
const UNSUB = 'https://redlined1.com/api/review-requests/unsubscribe?token=abcdefghijklmnopqrstuvwxyz0123456789ABCDE';

describe('approved review email copy', () => {
  it('keeps the approved words in this file and nowhere marks them as a placeholder', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'copy.ts'), 'utf8');
    expect(src.toLowerCase()).not.toContain('placeholder');
    expect(REVIEW_SUBJECT).toBe('How did we do on your {vehicle}?');
    expect(INITIAL_BODY).toBe(
      'Hi {firstName},\n\n'
      + 'Thanks for trusting {shopName} with your {vehicle}. If you have a minute, '
      + "we'd really appreciate an honest Google review. It helps other drivers find a shop they can trust.\n\n"
      + '[Leave a review]({googleReviewUrl})\n\n'
      + 'Thanks again,\n'
      + '{shopName}\n\n'
      + UNSUBSCRIBE_LINE,
    );
    expect(REMINDER_BODY).toBe(
      'Hi {firstName}, just a quick follow-up. If you have a moment, an honest review of your visit would mean a lot to us: '
      + '[Leave a review]({googleReviewUrl}). Thank you! {shopName}\n\n'
      + UNSUBSCRIBE_LINE,
    );
    expect(UNSUBSCRIBE_LINE).toBe("Don't want these emails? [Unsubscribe]({unsubscribeUrl})");
  });

  it('fills a named customer and vehicle', () => {
    const email = renderReviewEmail({
      kind: 'initial',
      firstName: 'Sam',
      shopName: 'D1 Imports',
      vehicle: '2014 Hilux',
      reviewUrl: REVIEW,
      unsubscribeUrl: UNSUB,
    });
    expect(email.subject).toBe('How did we do on your 2014 Hilux?');
    expect(email.text).toContain('Hi Sam,');
    expect(email.text).toContain('Thanks for trusting D1 Imports with your 2014 Hilux.');
    expect(email.text).toContain(`Leave a review: ${REVIEW}`);
    expect(email.text).toContain('Thanks again,\nD1 Imports');
    expect(email.text).toContain(`Don't want these emails? Unsubscribe: ${UNSUB}`);
    expect(email.html).toContain(`<a href="${REVIEW}">Leave a review</a>`);
    expect(email.html).toContain(`<a href="${UNSUB}">Unsubscribe</a>`);
  });

  it('uses the approved fallbacks when the name or vehicle is missing', () => {
    const email = renderReviewEmail({
      kind: 'initial',
      firstName: null,
      shopName: 'D1 Imports',
      vehicle: ' ',
      reviewUrl: REVIEW,
      unsubscribeUrl: UNSUB,
    });
    expect(email.subject).toBe('How did we do on your vehicle?');
    expect(email.text.startsWith('Hi there,')).toBe(true);
    expect(email.text).toContain('with your vehicle.');
    expect(email.text).not.toContain('your your');
    expect(email.text).not.toContain('{');
  });

  it('the reminder is the short follow-up plus the same unsubscribe line', () => {
    const email = renderReviewEmail({
      kind: 'reminder',
      firstName: 'Sam',
      shopName: 'D1 Imports',
      vehicle: '2014 Hilux',
      reviewUrl: REVIEW,
      unsubscribeUrl: UNSUB,
    });
    expect(email.subject).toBe('How did we do on your 2014 Hilux?');
    expect(email.text).toContain('Hi Sam, just a quick follow-up.');
    expect(email.text).toContain(`Leave a review: ${REVIEW}`);
    expect(email.text).toContain('Thank you! D1 Imports');
    expect(email.text).toContain(`Don't want these emails? Unsubscribe: ${UNSUB}`);
  });

  it('does not offer an incentive or gate the review on satisfaction', () => {
    const combined = `${INITIAL_BODY}\n${REMINDER_BODY}`;
    expect(combined).not.toMatch(/discount|gift card|\$\d|free |only if you|satisfied|5-star|five-star/i);
  });
});

describe('isGoogleReviewUrl', () => {
  it('accepts an https review link and rejects anything else', () => {
    expect(isGoogleReviewUrl('https://g.page/r/example/review')).toBe(true);
    expect(isGoogleReviewUrl('https://search.google.com/local/writereview?placeid=abc')).toBe(true);
    expect(isGoogleReviewUrl(' http://g.page/r/example ')).toBe(false);
    expect(isGoogleReviewUrl('http://g.page/r/example/review')).toBe(false);
    expect(isGoogleReviewUrl('javascript:alert(1)')).toBe(false);
    expect(isGoogleReviewUrl('https://localhost/review')).toBe(false);
    expect(isGoogleReviewUrl('')).toBe(false);
  });
});
