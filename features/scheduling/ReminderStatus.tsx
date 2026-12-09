import type { ReminderState } from '@/services/appointmentReminderService';

/** The customer's side of one appointment. Separate from the staff's own marker. */
export function ReminderStatus({ state, showNote = false }: { state?: ReminderState; showNote?: boolean }) {
  if (!state) return null;
  let text: string;
  let color = 'var(--muted)';
  if (state.response === 'confirmed') { text = '✓ Customer confirmed'; color = '#00a050'; }
  else if (state.response === 'reschedule_requested') { text = '⟳ Customer asked to reschedule'; color = '#d97706'; }
  else if (state.status === 'sent') text = 'Emailed, no reply yet';
  else if (state.status === 'failed') { text = 'Reminder email failed'; color = '#cc0000'; }
  else text = 'Reminder email not confirmed sent';

  return (
    <div style={{ color, fontSize: 12, fontWeight: 600, marginTop: 4 }}>
      {text}
      {showNote && state.note && <div style={{ fontWeight: 400 }}>“{state.note}”</div>}
    </div>
  );
}
