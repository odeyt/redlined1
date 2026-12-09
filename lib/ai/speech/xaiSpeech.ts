/**
 * xAI batch speech-to-text.
 *
 *   POST https://api.x.ai/v1/stt
 *   multipart: model, language, file
 *
 * grok-voice-transcribe-2.0 is the batch model (about $0.10 per hour).
 * The text Responses API cannot take this audio, which is why transcription
 * is not a TextModelProvider call.
 *
 * Server-only. Never throws. Tests parse responses with parseXaiSttResponse
 * and do not call transcribe().
 */
import type { SpeechProvider, SpeechRequest, SpeechResult } from './types';

const ENDPOINT = 'https://api.x.ai/v1/stt';
const TIMEOUT_MS = 30_000;

export const DEFAULT_XAI_STT_MODEL = 'grok-voice-transcribe-2.0';
/** Batch price, USD per hour of audio, when the response has no cost. */
export const XAI_STT_USD_PER_HOUR = 0.1;

export function parseXaiSttResponse(body: unknown): { text: string; durationSeconds: number | null; reportedCostUsd: number | null } | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as Record<string, unknown>;
  const text = typeof b.text === 'string' ? b.text.trim() : '';
  if (!text) return null;
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
  const seconds = num(b.duration_seconds) ?? num(b.duration) ?? num(b.audio_duration_seconds);
  const ms = num(b.duration_ms);
  return {
    text,
    durationSeconds: seconds ?? (ms != null ? ms / 1000 : null),
    reportedCostUsd: num(b.cost_usd) ?? num(b.cost),
  };
}

/**
 * Cost to record. Prefer the provider's figure, then its duration, then a
 * rough length from the file size (~16 kbps) capped at 15 minutes so a
 * corrupt length cannot blow the monthly cap in one row.
 */
export function speechCostUsd(
  reported: number | null,
  durationSeconds: number | null,
  byteLength: number,
  usdPerHour = XAI_STT_USD_PER_HOUR,
): number {
  if (reported != null && Number.isFinite(reported) && reported >= 0) return reported;
  const seconds = durationSeconds != null && durationSeconds > 0
    ? durationSeconds
    : Math.min(Math.max(0, byteLength) / 2000, 15 * 60);
  return (seconds / 3600) * usdPerHour;
}

export function createXaiSpeechProvider(
  apiKey: string,
  model = process.env.XAI_STT_MODEL?.trim() || DEFAULT_XAI_STT_MODEL,
): SpeechProvider {
  return {
    id: 'xai',
    model,
    usdPerHour: XAI_STT_USD_PER_HOUR,
    async transcribe(req: SpeechRequest): Promise<SpeechResult | null> {
      try {
        const form = new FormData();
        form.set('model', model);
        form.set('language', req.language);
        const copy = new Uint8Array(req.audio.byteLength);
        copy.set(req.audio);
        form.set('file', new Blob([copy.buffer], { type: req.mimeType || 'application/octet-stream' }), req.filename || 'note.webm');
        const res = await fetch(ENDPOINT, {
          method: 'POST',
          headers: { Authorization: `Bearer ${apiKey}` },
          body: form,
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (!res.ok) {
          console.warn('[ai:xai-stt] request failed', res.status);
          return null;
        }
        const parsed = parseXaiSttResponse(await res.json());
        if (!parsed) return null;
        return { ...parsed, provider: 'xai', model };
      } catch (e) {
        console.warn('[ai:xai-stt] request errored', e instanceof Error ? e.message : e);
        return null;
      }
    },
  };
}
