'use client';

/**
 * Settings → Appointment reminders, for the active shop. Off until switched on.
 * Renders nothing, and asks for nothing, unless the `appointment_reminders`
 * feature flag is on for the shop; also nothing where the tables do not exist.
 */
import { useEffect, useState } from 'react';
import { Panel } from '@/components/Panel';
import { useFeatureFlag } from '@/components/featureFlags/FeatureFlagProvider';
import { isValidTimezone } from '@/lib/morningBrief/timezone';
import {
  effectiveTimezone, fetchReminderSettings, saveReminderSettings, type ReminderSettings,
} from '@/services/appointmentReminderService';

export function AppointmentRemindersPanel() {
  const enabled = useFeatureFlag('appointment_reminders');
  if (!enabled) return null;
  return <ReminderSettingsForm />;
}

function ReminderSettingsForm() {
  const [settings, setSettings] = useState<ReminderSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    fetchReminderSettings().then(setSettings).catch(() => {});
  }, []);

  if (!settings) return null;
  const zone = effectiveTimezone(settings);
  const change = (patch: Partial<ReminderSettings>) => {
    setSettings({ ...settings, ...patch });
    setMessage('');
  };

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!settings) return;
    const typed = settings.timezone.trim();
    if (typed && !isValidTimezone(typed)) { setMessage('Unknown time zone. Use a name like America/New_York.'); return; }
    if (settings.enabled && !zone) { setMessage('Set a time zone before switching reminders on.'); return; }
    setBusy(true);
    try {
      await saveReminderSettings(settings);
      setMessage('Saved.');
    } catch (err) {
      setMessage('Could not save: ' + (err instanceof Error ? err.message : 'please try again.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel title="Appointment reminders" hint="Email customers before their appointment, with a link to confirm or ask to reschedule">
      <form onSubmit={save} style={{ display: 'flex', flexDirection: 'column', gap: 14, maxWidth: 420 }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14 }}>
          <input type="checkbox" checked={settings.enabled} onChange={e => change({ enabled: e.target.checked })} />
          Send appointment reminders
        </label>
        <div className="login-field">
          <label htmlFor="reminder-lead">Hours before the appointment</label>
          <input id="reminder-lead" type="number" min={1} max={168} step={1} required value={settings.leadHours}
            onChange={e => change({ leadHours: Number(e.target.value) })} />
        </div>
        <div className="login-field">
          <label htmlFor="reminder-zone">Time zone</label>
          <input id="reminder-zone" placeholder="America/New_York" value={settings.timezone}
            onChange={e => change({ timezone: e.target.value })} />
          <span style={{ fontSize: 12, color: 'var(--muted)' }}>
            {zone ? `Appointment times are read as ${zone}.` : 'No time zone found from the shop address.'}
          </span>
        </div>
        <p style={{ fontSize: 12, color: 'var(--muted)', margin: 0 }}>
          Only customers with an email on file are reminded. Appointments booked before this was
          set up need to be opened and saved once.
        </p>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <button type="submit" className="btn btn-primary" disabled={busy}>Save</button>
          {message && <span role="status" style={{ fontSize: 13 }}>{message}</span>}
        </div>
      </form>
    </Panel>
  );
}
