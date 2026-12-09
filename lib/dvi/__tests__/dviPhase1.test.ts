import {
  shareExpiryFrom, shareLinkExpired, isMissingColumnError, writeShareToken, SHARE_LINK_TTL_DAYS,
} from '../shareLink';
import { isReportReviewed, toCustomerItem } from '../customerView';
import { priceFromEstimateLine, readEstimateLink, cleanEstimateLink, formatInspectionPrice } from '../estimatePrice';
import { parseAiDraft, redactShopPrivate, dviUserMessage, isOwnVoicePath, isOwnPhotoPath } from '../draft';
import { collectInspectionAssetPaths } from '../storagePaths';
import { cleanItemsForStorage, saveInspectionReview } from '../reviewSave';

const SHOP = '11111111-1111-4111-8111-111111111111';

describe('share link expiry', () => {
  const now = new Date('2026-12-10T00:00:00.000Z');

  it('gives a new link 30 days and leaves a missing expiry valid', () => {
    const expires = shareExpiryFrom(now);
    expect(expires).toBe('2027-01-09T00:00:00.000Z');
    expect(SHARE_LINK_TTL_DAYS).toBe(30);
    expect(shareLinkExpired(null, now)).toBe(false);
    expect(shareLinkExpired(undefined, now)).toBe(false);
    expect(shareLinkExpired('', now)).toBe(false);
    expect(shareLinkExpired('not-a-date', now)).toBe(false);
  });

  it('expires only after the recorded instant', () => {
    expect(shareLinkExpired('2026-12-09T23:59:59.000Z', now)).toBe(true);
    expect(shareLinkExpired('2026-12-10T00:00:00.000Z', now)).toBe(true);
    expect(shareLinkExpired('2026-12-10T00:00:01.000Z', now)).toBe(false);
  });

  it('recognises a missing column and writes the token without it', async () => {
    expect(isMissingColumnError({ code: 'PGRST204', message: "Could not find the 'share_expires_at' column" }, 'share_expires_at')).toBe(true);
    expect(isMissingColumnError({ code: 'PGRST204', message: "Could not find the 'other' column" }, 'share_expires_at')).toBe(false);

    const updates: Record<string, unknown>[] = [];
    const db = {
      from: () => ({
        update: (patch: Record<string, unknown>) => ({
          eq: () => ({
            eq: async () => {
              updates.push(patch);
              if ('share_expires_at' in patch) return { error: { code: 'PGRST204', message: "Could not find the 'share_expires_at' column of 'inspections' in the schema cache" } };
              return { error: null };
            },
          }),
        }),
      }),
    };
    const written = await writeShareToken(db, { id: 'ins', shopId: SHOP, token: 'abc', expiresAt: '2027-01-09T00:00:00.000Z' });
    expect(written).toEqual({ error: null, expiresAt: null });
    expect(updates[1]).toEqual({ share_token: 'abc' });
  });
});

describe('customer view', () => {
  const item = {
    id: 'pads', category: 'Brakes', name: 'Front brake pads', status: 'Fail',
    notes: 'worn', photoUrl: 'https://example.com/photo.jpg',
    voicePath: 'inspections/ins/pads-voice.webm',
    transcript: 'SECRET TRANSCRIPT',
    aiDraft: { status: 'Fail', explanation: 'SECRET DRAFT', confidence: 0.9, model: 'grok', draftedAt: '2026-12-10T00:00:00.000Z' },
    explanation: 'The front pads are worn down.',
    price: { amount: 9999, currency: 'USD' },
    estimateLink: { estimateId: 'est-1', lineIndex: 0, description: 'Front pads', amount: 9999 },
  };

  it('hides AI text until the report is reviewed, and never copies a price off the item', () => {
    expect(isReportReviewed({})).toBe(false);
    expect(isReportReviewed({ ai_reviewed_at: null })).toBe(false);
    const hidden = toCustomerItem(item, false, null);
    expect(hidden.explanation).toBeUndefined();
    expect(hidden.price).toBeUndefined();
    expect(JSON.stringify(hidden)).not.toMatch(/SECRET|voicePath|9999|estimateLink/);
    expect(hidden).toMatchObject({ id: 'pads', status: 'Fail', notes: 'worn', photoUrl: item.photoUrl });
  });

  it('shows the technician explanation and the price it was handed once reviewed', () => {
    expect(isReportReviewed({ ai_reviewed_at: '2026-12-10T00:00:00.000Z' })).toBe(true);
    const shown = toCustomerItem(item, true, { description: 'Front pads', amount: 80, currency: 'USD' });
    expect(shown.explanation).toBe('The front pads are worn down.');
    expect(shown.price).toEqual({ description: 'Front pads', amount: 80, currency: 'USD' });
    expect(JSON.stringify(shown)).not.toMatch(/SECRET|9999/);
  });
});

describe('estimate price', () => {
  const estimate = {
    currency: 'USD',
    lines: [
      { description: 'Front pads', qty: 1, rate: 80, currency: 'THB' },
      { description: 'Labor', qty: 2, rate: 15 },
    ],
  };

  it('uses the linked line and ignores an amount stored on the link', () => {
    const link = readEstimateLink({
      estimateLink: { estimateId: 'est-1', lineIndex: 0, description: 'Front pads', amount: 1 },
    });
    expect(link).toEqual({ estimateId: 'est-1', lineIndex: 0, description: 'Front pads' });
    expect(priceFromEstimateLine(estimate, link!)).toEqual({ description: 'Front pads', amount: 80, currency: 'THB' });
    expect(formatInspectionPrice(80, 'THB')).toBe('THB 80.00');
  });

  it('shows nothing when the line has moved', () => {
    expect(priceFromEstimateLine(estimate, { estimateId: 'est-1', lineIndex: 0, description: 'Rear pads' })).toBeNull();
    expect(priceFromEstimateLine(estimate, { estimateId: 'est-1', lineIndex: 5, description: 'Front pads' })).toBeNull();
  });

  it('drops prices the client tried to store', () => {
    const cleaned = cleanEstimateLink({
      id: 'pads', price: { amount: 1 }, amount: 2, currency: 'USD',
      estimateLink: { estimateId: 'est-1', lineIndex: 1, description: 'Labor', rate: 15, amount: 30 },
    });
    expect(cleaned.price).toBeUndefined();
    expect(cleaned.amount).toBeUndefined();
    expect(cleaned.estimateLink).toEqual({ estimateId: 'est-1', lineIndex: 1, description: 'Labor' });
  });
});

describe('AI draft', () => {
  it('strips VIN, phone, email and money before anything is sent', () => {
    const text = redactShopPrivate('Pads MR0FZ29G601234567 call 020 5555 1234 or a@b.co $40', 200);
    expect(text).not.toMatch(/MR0FZ29G601234567|5555|a@b\.co|\$40/);
    expect(dviUserMessage({ itemName: 'Front brake pads', notes: text, transcript: '' })).not.toMatch(/VIN|customer/i);
  });

  it('accepts a status and an explanation, and does not return a price', () => {
    const parsed = parseAiDraft('Here you go {"status":"red","explanation":"The pad is at the metal. $40 to replace.","confidence":1.4,"price":40}');
    expect(parsed?.status).toBe('Fail');
    expect(parsed?.explanation).not.toMatch(/\$40|40/);
    expect(parsed?.confidence).toBe(1);
    expect(parsed && 'price' in parsed).toBe(false);
    expect(parseAiDraft('sorry, no json')).toBeNull();
    expect(parseAiDraft('{"status":"N/A","explanation":"skip"}')).toBeNull();
  });

  it('only accepts this inspection\'s own photo and voice keys', () => {
    const id = '11111111-1111-4111-8111-111111111111';
    expect(isOwnVoicePath(id, `inspections/${id}/pads-voice.webm`)).toBe(true);
    expect(isOwnVoicePath(id, `inspections/${id}/pads-voice.m4a`)).toBe(true);
    expect(isOwnVoicePath(id, `inspections/other/pads-voice.webm`)).toBe(false);
    expect(isOwnVoicePath(id, `inspections/${id}/../secret-voice.webm`)).toBe(false);
    expect(isOwnPhotoPath(id, `inspections/${id}/pads.jpg`)).toBe(true);
    expect(isOwnPhotoPath(id, `inspections/${id}/pads-voice.webm`)).toBe(false);
  });
});

describe('storage retention', () => {
  it('collects this inspection\'s photo and voice keys and nothing else', () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const paths = collectInspectionAssetPaths(id, [
      {
        photoUrl: `https://x.supabase.co/storage/v1/object/public/shop-assets/inspections/${id}/pads.jpg?t=1`,
        voicePath: `inspections/${id}/pads-voice.webm`,
      },
      { voicePath: 'inspections/someone-else/pads-voice.webm', photoUrl: 'https://cdn.example/not-ours.jpg' },
    ]);
    expect(paths.sort()).toEqual([
      `inspections/${id}/pads-voice.webm`,
      `inspections/${id}/pads.jpg`,
    ].sort());
  });
});

describe('review save', () => {
  it('stamps the review and strips a client price', async () => {
    const row: Record<string, unknown> = { id: 'ins', shop_id: SHOP, customer_approval: { decision: 'approved' }, items: [] };
    const db = {
      from: (table: string) => ({
        update: (patch: Record<string, unknown>) => ({
          eq: () => ({
            eq: async () => {
              if (table !== 'inspections') throw new Error(table);
              Object.assign(row, patch);
              return { error: null };
            },
          }),
        }),
      }),
    };
    const items = cleanItemsForStorage([
      { id: 'pads', name: 'Front brake pads', explanation: 'Worn', price: { amount: 5 }, estimateLink: { estimateId: 'e', lineIndex: 0, description: 'Pads', amount: 5 } },
    ]);
    const result = await saveInspectionReview(db, { id: 'ins', shopId: SHOP, items: items!, reviewedAt: '2026-12-10T00:00:00.000Z', reviewedBy: 'Mai' });
    expect(result.ok).toBe(true);
    expect(row.ai_reviewed_at).toBe('2026-12-10T00:00:00.000Z');
    expect(row.ai_reviewed_by).toBe('Mai');
    expect(row.customer_approval).toEqual({ decision: 'approved' });
    expect(JSON.stringify(row.items)).not.toMatch(/"amount"/);
  });

  it('saves the checklist and stays unreviewed when the column is missing', async () => {
    let patches: Record<string, unknown>[] = [];
    const db = {
      from: () => ({
        update: (patch: Record<string, unknown>) => ({
          eq: () => ({
            eq: async () => {
              patches.push(patch);
              if ('ai_reviewed_at' in patch) return { error: { code: '42703', message: 'column "ai_reviewed_at" does not exist' } };
              return { error: null };
            },
          }),
        }),
      }),
    };
    const result = await saveInspectionReview(db, { id: 'ins', shopId: SHOP, items: [{ id: 'pads' }], reviewedAt: 't', reviewedBy: 'Mai' });
    expect(result).toEqual({ ok: false, reason: 'migration_required', itemsSaved: true });
    expect(patches[1]).toEqual({ items: [{ id: 'pads' }] });
    patches = [];
  });
});
