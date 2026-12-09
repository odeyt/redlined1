/**
 * Picks the speech provider from the environment. Server-only.
 *
 *   AI_SPEECH_PROVIDER = xai | off
 *     default: xai when XAI_API_KEY is set, otherwise off
 *   XAI_API_KEY        = the same key the text provider uses
 *   XAI_STT_MODEL      = optional model override
 *
 * The text provider cannot transcribe audio, so this factory exists beside
 * it. There is no second vendor.
 */
import type { SpeechProvider } from './types';
import { createXaiSpeechProvider } from './xaiSpeech';

export function getSpeechProvider(env: NodeJS.ProcessEnv = process.env): SpeechProvider | null {
  const xaiKey = env.XAI_API_KEY?.trim() ?? '';
  const choice = (env.AI_SPEECH_PROVIDER?.trim().toLowerCase()) || (xaiKey ? 'xai' : 'off');
  switch (choice) {
    case 'xai':
      return xaiKey ? createXaiSpeechProvider(xaiKey, env.XAI_STT_MODEL?.trim() || undefined) : null;
    case 'off':
      return null;
    default:
      console.warn(`[ai] Unknown AI_SPEECH_PROVIDER "${choice}" — transcription stays off.`);
      return null;
  }
}
