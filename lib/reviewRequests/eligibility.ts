/**
 * Whether one finished repair order gets a review email, a reminder, or nothing.
 *
 * The sender calls this. It does not read the database and it does not send.
 * A repair order is finished only when its current status is Complete or Closed.
 */

export const FINISHED_STATUSES = ['Complete', 'Closed'] as const;
export const REMINDER_DELAY_MS = 3 * 24 * 60 * 60 * 1000;

export type ReviewRequestStatus =
  | 'pending'
  | 'sent'
  | 'reminded'
  | 'skipped_no_email'
  | 'skipped_opt_out'
  | 'skipped_reopened'
  | 'failed';

export interface ExistingReviewRequest {
  status: string;
  initial_sent_at: string | null;
  reminder_sent_at: string | null;
  reminder_due_at: string | null;
  created_at: string;
}

export interface DecideInput {
  flagOn: boolean;
  hasReviewUrl: boolean;
  /** Latest Complete/Closed transition at or after the flag was enabled. */
  finishAt: string | null;
  /** Current repair-order status. Null when the order is gone. */
  currentStatus: string | null;
  email: string | null;
  optedOut: boolean;
  existing: ExistingReviewRequest | null;
  /** ISO time of this pass. */
  now: string;
}

export type ReviewDecision =
  | { kind: 'ignore' }
  | { kind: 'insert'; status: ReviewRequestStatus; skipReason: string | null }
  | { kind: 'send_initial' }
  | { kind: 'send_reminder' }
  | { kind: 'update'; status: ReviewRequestStatus; skipReason: string | null };

export function isFinishedStatus(status: string | null | undefined): boolean {
  return status === 'Complete' || status === 'Closed';
}

export function isUsableEmail(email: string | null | undefined): boolean {
  const v = (email ?? '').trim();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
}

function skipFor(input: DecideInput): ReviewDecision | null {
  if (!isFinishedStatus(input.currentStatus)) {
    return { kind: input.existing ? 'update' : 'insert', status: 'skipped_reopened', skipReason: 'not_finished' };
  }
  if (input.optedOut) {
    return { kind: input.existing ? 'update' : 'insert', status: 'skipped_opt_out', skipReason: 'opt_out' };
  }
  if (!isUsableEmail(input.email)) {
    return { kind: input.existing ? 'update' : 'insert', status: 'skipped_no_email', skipReason: 'no_email' };
  }
  return null;
}

/**
 * One decision for one repair order on this pass.
 *
 * Flag off, or no review link, is ignore: the caller must not insert a row.
 * An order that finished before the flag was enabled never reaches here,
 * because the caller does not pass a finishAt for it and there is no row yet.
 */
export function decideReviewRequest(input: DecideInput): ReviewDecision {
  if (!input.flagOn || !input.hasReviewUrl) return { kind: 'ignore' };

  const existing = input.existing;

  if (!existing) {
    if (!input.finishAt) return { kind: 'ignore' };
    return skipFor(input) ?? { kind: 'send_initial' };
  }

  if (
    existing.status === 'reminded'
    || existing.status === 'skipped_no_email'
    || existing.status === 'skipped_opt_out'
  ) {
    return { kind: 'ignore' };
  }

  // An uncertain send may have gone out. Do not try again.
  if (existing.status === 'failed' && existing.initial_sent_at) return { kind: 'ignore' };

  if (existing.status === 'skipped_reopened') {
    if (existing.initial_sent_at) return { kind: 'ignore' };
    if (!input.finishAt || !isFinishedStatus(input.currentStatus) || input.finishAt <= existing.created_at) {
      return { kind: 'ignore' };
    }
    return skipFor(input) ?? { kind: 'send_initial' };
  }

  if (existing.status === 'pending' || (existing.status === 'failed' && !existing.initial_sent_at)) {
    return skipFor(input) ?? { kind: 'send_initial' };
  }

  if (existing.status === 'sent') {
    if (existing.reminder_sent_at) return { kind: 'ignore' };
    if (input.optedOut) return { kind: 'update', status: 'skipped_opt_out', skipReason: 'opt_out' };
    if (!isFinishedStatus(input.currentStatus)) {
      return { kind: 'update', status: 'skipped_reopened', skipReason: 'not_finished' };
    }
    if (!existing.reminder_due_at || input.now < existing.reminder_due_at) return { kind: 'ignore' };
    if (!isUsableEmail(input.email)) return { kind: 'update', status: 'skipped_no_email', skipReason: 'no_email' };
    return { kind: 'send_reminder' };
  }

  return { kind: 'ignore' };
}
