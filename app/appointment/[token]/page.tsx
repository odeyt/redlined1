'use client';

import { use, useEffect, useState } from 'react';
import type { CustomerAnswer, LinkView } from '@/lib/appointmentReminders/response';

const button: React.CSSProperties = {
  padding: '12px 20px', borderRadius: 8, border: '1px solid #cc0000', fontSize: 15, fontWeight: 700, cursor: 'pointer',
};

export default function AppointmentPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const [view, setView] = useState<LinkView | null>(null);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch(`/api/appointment-response?token=${encodeURIComponent(token)}`)
      .then(async res => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error);
        setView(json as LinkView);
      })
      .catch(e => setError(e instanceof Error && e.message ? e.message : 'Could not load your appointment.'));
  }, [token]);

  async function answer(value: CustomerAnswer) {
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/appointment-response', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, answer: value, note }),
      });
      if (!res.ok) throw new Error((await res.json()).error);
      setView(v => (v ? { ...v, response: value } : v));
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : 'Could not send your answer.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main style={{ maxWidth: 460, margin: '0 auto', padding: 24, fontFamily: 'Arial, sans-serif', lineHeight: 1.6, textTransform: 'none' }}>
      <h1 style={{ fontSize: 22 }}>Your appointment</h1>
      {error && <p role="alert" style={{ color: '#cc0000' }}>{error}</p>}
      {!view && !error && <p>Loading…</p>}
      {view && (
        <>
          <p><strong>{view.shopName}</strong><br />{view.when}<br />{view.service}</p>
          {view.response === 'confirmed' && <p role="status">✓ Thank you, your appointment is confirmed.</p>}
          {view.response === 'reschedule_requested' && (
            <p role="status">Your request to reschedule was sent. Your appointment has not been moved; the shop will contact you.</p>
          )}
          {view.response !== 'confirmed' && (
            <button type="button" disabled={busy} onClick={() => answer('confirmed')}
              style={{ ...button, background: '#cc0000', color: '#fff' }}>
              Confirm appointment
            </button>
          )}
          {view.response !== 'reschedule_requested' && (
            <div style={{ marginTop: 24 }}>
              <label htmlFor="note">Need a different time? Tell the shop what works for you.</label>
              <textarea id="note" value={note} onChange={e => setNote(e.target.value)} maxLength={500} rows={3}
                style={{ display: 'block', width: '100%', boxSizing: 'border-box', margin: '8px 0', padding: 8 }} />
              <button type="button" disabled={busy} onClick={() => answer('reschedule_requested')}
                style={{ ...button, background: '#fff', color: '#cc0000' }}>
                Ask to reschedule
              </button>
            </div>
          )}
          {view.shopPhone && <p style={{ marginTop: 24 }}>Or call {view.shopPhone}.</p>}
        </>
      )}
    </main>
  );
}
