import { NextRequest } from 'next/server';
import { createMemoryDb, type MemoryDb } from '../../../__tests__/memoryDb';

const SHOP = '90b72748-bf01-4456-999f-f4ba48091606';
const mockGate = jest.fn();
const mockComplete = jest.fn();
const mockTranscribe = jest.fn();
let provider: unknown = null;
let speech: unknown = null;
let db: MemoryDb = createMemoryDb({});
let spendRows: { cost_usd: number }[] | null = [];
const inserts: Record<string, unknown>[] = [];

jest.mock('@/lib/ai/requestGate', () => ({
  aiGate: (...args: unknown[]) => mockGate(...args),
  AI_DVI_FLAG: 'ai_dvi',
  AI_DVI_FEATURE: 'ai_dvi',
  AI_TRANSLATION_FLAG: 'ai_translation',
}));

jest.mock('@/lib/ai/text/providerFactory', () => ({
  getTextProvider: () => provider,
}));

jest.mock('@/lib/ai/speech/providerFactory', () => ({
  getSpeechProvider: () => speech,
}));

jest.mock('@/lib/supabaseServer', () => ({
  getAdminDb: () => ({
    from: (table: string) => db.from(table),
    storage: {
      from: () => ({
        download: async () => ({ data: new Blob([new Uint8Array(2000)], { type: 'audio/webm' }), error: null }),
      }),
    },
  }),
}));

const usageChain = {
  select() { return this; },
  gte: async () => (spendRows === null
    ? { data: null, error: { message: 'relation does not exist' } }
    : { data: spendRows, error: null }),
  insert: async (row: Record<string, unknown>) => {
    inserts.push(row);
    return { error: null };
  },
};

import { POST as draft } from '../draft/route';
import { POST as transcribe } from '../transcribe/route';
import { POST as review } from '../review/route';

function call(url: string, body: unknown) {
  return new NextRequest(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  inserts.length = 0;
  spendRows = [];
  provider = {
    id: 'xai', model: 'grok-test', pricePerMTok: { input: 1.25, output: 2.5 }, complete: mockComplete,
  };
  speech = { id: 'xai', model: 'grok-stt', usdPerHour: 0.1, transcribe: mockTranscribe };
  mockComplete.mockReset();
  mockTranscribe.mockReset();
  mockGate.mockReset();
  mockGate.mockResolvedValue({ ok: true, userId: 'tech-1', shopId: SHOP, role: 'technician' });
  db = createMemoryDb({
    inspections: [{
      id: 'ins-1', shop_id: SHOP, customer_approval: { decision: 'approved' }, items: [],
    }],
  });
  const realFrom = db.from.bind(db);
  db.from = (table: string) => (table === 'ai_usage_events' ? usageChain : realFrom(table));
});

describe('POST /api/ai/dvi/draft', () => {
  it('does not call the provider when the flag is off or the cap is reached', async () => {
    mockGate.mockResolvedValueOnce({ ok: false, status: 200, reason: 'flag_off' });
    const off = await draft(call('http://localhost/api/ai/dvi/draft', { inspectionId: 'ins-1', itemId: 'pads' }));
    expect((await off.json()).reason).toBe('flag_off');

    spendRows = [{ cost_usd: 20 }];
    const capped = await draft(call('http://localhost/api/ai/dvi/draft', {
      inspectionId: 'ins-1', itemId: 'pads', itemName: 'Front brake pads', notes: 'worn',
    }));
    expect((await capped.json()).reason).toBe('over_budget');
    expect(mockComplete).not.toHaveBeenCalled();
    expect(inserts).toHaveLength(0);
  });

  it('logs ai_dvi, strips private text, and does not return a price', async () => {
    mockComplete.mockResolvedValue({
      text: '{"status":"Fail","explanation":"The pad is at the metal. $40.","confidence":0.8}',
      provider: 'xai', model: 'grok-vision', inputTokens: 20, outputTokens: 12, reportedCostUsd: 0.001,
    });
    const res = await draft(call('http://localhost/api/ai/dvi/draft', {
      inspectionId: 'ins-1',
      itemId: 'pads',
      itemName: 'Front brake pads',
      notes: 'worn MR0FZ29G601234567 call 020 5555 1234',
      transcript: 'metal',
    }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.draft.status).toBe('Fail');
    expect(body.draft.explanation).not.toMatch(/\$40|5555|MR0FZ29G601234567/);
    expect(body.draft.price).toBeUndefined();
    const sent = mockComplete.mock.calls[0][0].user as string;
    expect(sent).not.toMatch(/5555|MR0FZ29G601234567/);
    expect(inserts[0]).toMatchObject({ feature: 'ai_dvi', shop_id: SHOP, user_id: 'tech-1', cost_usd: 0.001 });
    expect(db.tables.inspections[0].items).toEqual([]);
  });
});

describe('POST /api/ai/dvi/transcribe', () => {
  const voice = 'inspections/ins-1/pads-voice.webm';

  it('pauses at the cap and rejects another inspection\'s file', async () => {
    spendRows = [{ cost_usd: 20 }];
    const capped = await transcribe(call('http://localhost/api/ai/dvi/transcribe', { inspectionId: 'ins-1', voicePath: voice }));
    expect((await capped.json()).reason).toBe('over_budget');
    expect(mockTranscribe).not.toHaveBeenCalled();

    spendRows = [];
    const foreign = await transcribe(call('http://localhost/api/ai/dvi/transcribe', {
      inspectionId: 'ins-1', voicePath: 'inspections/other/pads-voice.webm',
    }));
    expect(foreign.status).toBe(400);
    expect(mockTranscribe).not.toHaveBeenCalled();
  });

  it('logs the transcription under ai_dvi and redacts a phone number', async () => {
    mockTranscribe.mockResolvedValue({
      text: 'pads are worn, call 02055551234 tomorrow',
      provider: 'xai', model: 'grok-stt', durationSeconds: 3600, reportedCostUsd: null,
    });
    const res = await transcribe(call('http://localhost/api/ai/dvi/transcribe', { inspectionId: 'ins-1', voicePath: voice }));
    const body = await res.json();
    expect(body.transcript).not.toMatch(/02055551234/);
    expect(body.transcript).toContain('pads are worn');
    expect(inserts[0]).toMatchObject({ feature: 'ai_dvi', model: 'grok-stt', cost_reported: false });
    expect(Number(inserts[0].cost_usd)).toBeCloseTo(0.1, 8);
  });
});

describe('POST /api/ai/dvi/review', () => {
  it('stamps the review without touching the customer decision or inventing a price', async () => {
    const res = await review(call('http://localhost/api/ai/dvi/review', {
      inspectionId: 'ins-1',
      reviewerName: 'Mai',
      items: [{
        id: 'pads', name: 'Front brake pads', status: 'Fail', notes: 'worn', photoUrl: '',
        explanation: 'The pads are worn.',
        price: { amount: 9999 },
        estimateLink: { estimateId: 'est-1', lineIndex: 0, description: 'Pads', amount: 50 },
      }],
    }));
    expect((await res.json()).ok).toBe(true);
    const row = db.tables.inspections[0];
    expect(typeof row.ai_reviewed_at).toBe('string');
    expect(row.ai_reviewed_by).toBe('Mai');
    expect(row.customer_approval).toEqual({ decision: 'approved' });
    expect(JSON.stringify(row.items)).not.toMatch(/9999|"amount"/);
    expect(db.calls.some(callRow => callRow.table === 'estimates')).toBe(false);
  });

  it('does not write when the flag is off', async () => {
    mockGate.mockResolvedValueOnce({ ok: false, status: 200, reason: 'flag_off' });
    const res = await review(call('http://localhost/api/ai/dvi/review', {
      inspectionId: 'ins-1', items: [{ id: 'pads' }],
    }));
    expect((await res.json()).reason).toBe('flag_off');
    expect(db.tables.inspections[0].ai_reviewed_at).toBeUndefined();
    expect(db.calls).toHaveLength(0);
  });
});
