/**
 * Speech-to-text, separate from the text provider.
 *
 * The text provider (lib/ai/text) sends a system string and a user string.
 * It cannot take audio. xAI transcribes on a different endpoint
 * (POST /v1/stt), so this is its own provider. It uses the same XAI_API_KEY.
 * No second vendor.
 *
 * Adapters never throw. A missing key, a timeout, or an empty transcript
 * comes back as null, and the inspection keeps the recording without text.
 */

export interface SpeechRequest {
  audio: Uint8Array;
  mimeType: string;
  filename: string;
  /** BCP-47. Phase 1 is English only. */
  language: 'en';
}

export interface SpeechResult {
  text: string;
  provider: string;
  model: string;
  /** Seconds of audio, when the provider reports it. */
  durationSeconds: number | null;
  /** What the provider says the call cost, in USD, when it reports one. */
  reportedCostUsd: number | null;
}

export interface SpeechProvider {
  readonly id: string;
  readonly model: string;
  /** USD per hour of audio, used when the provider reports no cost. */
  readonly usdPerHour: number;
  transcribe(req: SpeechRequest): Promise<SpeechResult | null>;
}
