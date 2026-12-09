/**
 * The AI draft for one checklist item. Pure: no network.
 *
 * English only. The model may suggest Pass / Attention / Fail and a
 * plain-language explanation. It may not set a price. The caller stores the
 * result on the item as a draft; the customer's report does not show it
 * until a technician marks the inspection reviewed.
 */

export const MAX_DVI_NOTES_CHARS = 1000;
export const MAX_DVI_TRANSCRIPT_CHARS = 2000;
export const MAX_DVI_EXPLANATION_CHARS = 800;
export const MAX_DVI_OUTPUT_TOKENS = 300;

const VIN = /\b[A-HJ-NPR-Z0-9]{17}\b/gi;
const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]+/g;
const PHONE = /\+?\d[\d\s().-]{6,}\d/g;
const MONEY = /(?:[$฿]\s?\d[\d,]*(?:\.\d+)?)|(?:\b\d[\d,]*(?:\.\d+)?\s?(?:USD|THB|LAK|baht|kip)\b)/gi;

export function redactShopPrivate(raw: unknown, maxChars: number): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(VIN, '')
    .replace(EMAIL, '')
    .replace(PHONE, '')
    .replace(MONEY, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxChars);
}

export function dviSystemPrompt(): string {
  return [
    'You help an auto repair technician draft one checklist line for a car owner.',
    'Write in English only.',
    'Return JSON only, with this shape: {"status":"Pass"|"Attention"|"Fail","explanation":"...","confidence":0.0}',
    'status is Pass for green, Attention for yellow, and Fail for red.',
    'explanation is plain language, at most 80 words. Say what is wrong and why it matters. Do not mention price, cost, currency, or money.',
    'Do not include a person\'s name, a phone number, an email address, or a VIN.',
    'Do not invent measurements that are not in the notes, the transcript, or the photo.',
    'If the evidence is thin, use Attention and say what should be checked.',
    'Do not give legal, medical, or safety guarantees.',
  ].join(' ');
}

export function dviUserMessage(input: { itemName: string; notes: string; transcript: string }): string {
  return [
    `Checklist item: ${input.itemName || 'Inspection item'}`,
    `Technician notes: ${input.notes || 'None'}`,
    `Voice transcript: ${input.transcript || 'None'}`,
  ].join('\n');
}

export interface ParsedAiDraft {
  status: 'Pass' | 'Attention' | 'Fail';
  explanation: string;
  confidence: number | null;
}

const STATUS: Record<string, ParsedAiDraft['status']> = {
  pass: 'Pass', green: 'Pass',
  attention: 'Attention', yellow: 'Attention',
  fail: 'Fail', red: 'Fail',
};

/** Pull the JSON object out of a model reply and refuse anything that is not a draft. */
export function parseAiDraft(raw: string): ParsedAiDraft | null {
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  let value: unknown;
  try { value = JSON.parse(raw.slice(start, end + 1)); }
  catch { return null; }
  if (!value || typeof value !== 'object') return null;
  const obj = value as Record<string, unknown>;
  const status = STATUS[String(obj.status ?? '').trim().toLowerCase()];
  if (!status) return null;
  const explanation = redactShopPrivate(obj.explanation, MAX_DVI_EXPLANATION_CHARS);
  if (!explanation) return null;
  const confidenceRaw = typeof obj.confidence === 'number' ? obj.confidence : Number(obj.confidence);
  const confidence = Number.isFinite(confidenceRaw) ? Math.min(1, Math.max(0, confidenceRaw)) : null;
  return { status, explanation, confidence };
}

export function isOwnInspectionAsset(inspectionId: string, path: string): boolean {
  if (!inspectionId || path.includes('..') || path.includes('\\') || path.includes('//')) return false;
  const escaped = inspectionId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^inspections/${escaped}/[a-zA-Z0-9_-]+\\.[a-z0-9]+$`, 'i').test(path);
}

export function isOwnVoicePath(inspectionId: string, path: string): boolean {
  if (!isOwnInspectionAsset(inspectionId, path)) return false;
  return /-voice\.(webm|m4a)$/i.test(path);
}

export function isOwnPhotoPath(inspectionId: string, path: string): boolean {
  if (!isOwnInspectionAsset(inspectionId, path)) return false;
  if (/-voice\.(webm|m4a)$/i.test(path)) return false;
  return /\.(jpe?g|png|webp)$/i.test(path);
}
