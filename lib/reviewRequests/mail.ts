/**
 * Resend transport for the review-request cron route.
 *
 * A 4xx was refused and can be retried. No status, a 5xx, or a 409 may
 * already have been accepted, so that send is not retried.
 */
import 'server-only';
import { Resend } from 'resend';
import type { MailTransport, SendResult } from '@/lib/trialTips/runner';

interface ResendError { name?: string; statusCode?: number | null; message?: string }

function classify(error: ResendError): 'rejected' | 'uncertain' {
  const status = typeof error.statusCode === 'number' ? error.statusCode : null;
  if (status === null) return 'uncertain';
  if (status >= 500 || status === 408 || status === 409) return 'uncertain';
  if (status >= 400) return 'rejected';
  return 'uncertain';
}

export function reviewMailTransport(apiKey: string): MailTransport {
  const resend = new Resend(apiKey);
  return {
    async send(message, idempotencyKey): Promise<SendResult> {
      const { data, error } = await resend.emails.send({
        from: message.from,
        to: [message.to],
        replyTo: message.replyTo,
        subject: message.subject,
        html: message.html,
        text: message.text,
        headers: message.headers,
        tags: message.tags,
      }, { idempotencyKey });
      if (!error && data?.id) return { ok: true, id: data.id };
      const e = (error ?? {}) as ResendError;
      return {
        ok: false,
        certainty: error ? classify(e) : 'uncertain',
        message: `${e.name ?? 'unknown'} (${e.statusCode ?? 'no status'})`,
      };
    },
  };
}
