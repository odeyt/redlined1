/**
 * The `appointment_reminders` feature flag, for the job and the customer link.
 * It decides which shops may use reminders at all; the shop's own switch in
 * Settings sits on top. Off unless a row says otherwise, and off if the flags
 * cannot be read.
 */
import { evaluateFlag } from '../featureFlags/featureFlagService';
import type { FeatureFlag } from '../featureFlags/types';
import type { ReminderDb } from './runner';

export const REMINDERS_FLAG = 'appointment_reminders';

export async function remindersFlagOn(db: ReminderDb, shopId: string): Promise<boolean> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (db.from('feature_flags') as any).select('*').eq('flag_key', REMINDERS_FLAG);
  if (error) return false;
  // No signed-in user here, so only shop, environment and global rows apply.
  return evaluateFlag((data ?? []) as FeatureFlag[], REMINDERS_FLAG, {
    userId: '', role: '', shopId, environment: 'production',
  });
}
