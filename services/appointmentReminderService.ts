/**
 * The shop's side of appointment reminders: what customers answered, which
 * customer a booking is for, and the per-shop setting.
 *
 * Everything here is optional to the calendar. Until
 * 2026-12-09_appointment_reminders.sql is applied these queries fail, and the
 * callers carry on as before.
 */
import { supabase } from '@/lib/supabase';
import { getShopId, getShopIds } from '@/lib/shopStore';
import { DEFAULT_LEAD_HOURS, reminderTimezone } from '@/lib/appointmentReminders/core';

export interface ReminderState {
  status: 'claimed' | 'sent' | 'failed' | 'uncertain';
  response: 'confirmed' | 'reschedule_requested' | null;
  note: string;
}

/** Keyed by slot, so an answer about an old time is not shown after a move. */
export const slotKey = (appointmentId: string, date: string, time: string) => `${appointmentId}|${date}|${time}`;

export async function fetchReminderStates(): Promise<Record<string, ReminderState>> {
  try {
    const since = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    const { data, error } = await supabase
      .from('appointment_reminders')
      .select('appointment_id, appt_date, appt_time, status, response, response_note')
      .in('shop_id', getShopIds())
      .gte('appt_date', since);
    if (error) return {};
    return Object.fromEntries((data ?? []).map(r => [
      slotKey(String(r.appointment_id), r.appt_date, r.appt_time),
      { status: r.status, response: r.response, note: r.response_note ?? '' } as ReminderState,
    ]));
  } catch {
    return {};
  }
}

/**
 * Record which customer a booking is for. A separate write on purpose: saving
 * an appointment must not depend on this column existing.
 */
export async function linkAppointmentCustomer(appointmentId: string, customerId: string | null): Promise<void> {
  try {
    await supabase.from('appointments').update({ customer_id: customerId }).eq('id', appointmentId);
  } catch { /* reminders are optional */ }
}

export interface ReminderSettings {
  enabled: boolean;
  leadHours: number;
  /** Chosen by the shop; empty means "work it out from the address". */
  timezone: string;
  profileTimezone: string;
  address: string;
}

export const effectiveTimezone = (s: ReminderSettings) =>
  reminderTimezone([s.timezone, s.profileTimezone], s.address);

/** Null when the feature is not set up in this database. */
export async function fetchReminderSettings(): Promise<ReminderSettings | null> {
  const shopId = getShopId();
  if (!shopId) return null;
  const [setting, profile] = await Promise.all([
    supabase.from('appointment_reminder_settings').select('*').eq('shop_id', shopId).maybeSingle(),
    supabase.from('shop_settings').select('*').eq('shop_id', shopId).maybeSingle(),
  ]);
  if (setting.error) return null;
  return {
    enabled: setting.data?.enabled ?? false,
    leadHours: setting.data?.lead_hours ?? DEFAULT_LEAD_HOURS,
    timezone: setting.data?.timezone ?? '',
    profileTimezone: profile.data?.timezone ?? '',
    address: profile.data?.address ?? '',
  };
}

export async function saveReminderSettings(s: ReminderSettings): Promise<void> {
  const { error } = await supabase.from('appointment_reminder_settings').upsert({
    shop_id: getShopId(),
    enabled: s.enabled,
    lead_hours: s.leadHours,
    timezone: s.timezone.trim() || null,
    updated_at: new Date().toISOString(),
  }, { onConflict: 'shop_id' });
  if (error) throw new Error(error.message);
}
