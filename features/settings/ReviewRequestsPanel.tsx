'use client';

/**
 * Settings → Google review link, for the active shop.
 *
 * Renders nothing unless the review_requests flag is on. The field is the
 * HTTPS review URL. When one is saved, the counter card shows a QR code
 * for the same link. Email and this card are the only ways a customer is
 * asked. There is no SMS.
 */
import { useEffect, useState, type FormEvent } from 'react';
import { Panel } from '@/components/Panel';
import { useFeatureFlag } from '@/components/featureFlags/FeatureFlagProvider';
import { isGoogleReviewUrl } from '@/lib/reviewRequests/url';
import { fetchGoogleReviewUrl, saveGoogleReviewUrl } from '@/services/reviewRequestSettings';

export function ReviewRequestsPanel() {
  const enabled = useFeatureFlag('review_requests');
  if (!enabled) return null;
  return <ReviewRequestForm />;
}

function ReviewRequestForm() {
  const [url, setUrl] = useState('');
  const [savedUrl, setSavedUrl] = useState('');
  const [ready, setReady] = useState(false);
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [svg, setSvg] = useState('');

  useEffect(() => {
    let cancelled = false;
    fetchGoogleReviewUrl().then(result => {
      if (cancelled) return;
      if (!result.ok) {
        setMissing(result.reason === 'missing_column');
        setMessage(result.reason === 'missing_column'
          ? 'Review links are not available yet. The database update has not been applied.'
          : 'Could not load the review link.');
        setReady(true);
        return;
      }
      setUrl(result.url);
      setSavedUrl(result.url);
      setReady(true);
    }).catch(() => {
      if (!cancelled) {
        setMessage('Could not load the review link.');
        setReady(true);
      }
    });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!isGoogleReviewUrl(savedUrl)) {
      setSvg('');
      return;
    }
    let cancelled = false;
    import('qrcode')
      .then(QR => QR.toString(savedUrl, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', width: 280 }))
      .then(next => { if (!cancelled) setSvg(next); })
      .catch(() => { if (!cancelled) setSvg(''); });
    return () => { cancelled = true; };
  }, [savedUrl]);

  async function save(e: FormEvent) {
    e.preventDefault();
    const trimmed = url.trim();
    if (trimmed && !isGoogleReviewUrl(trimmed)) {
      setMessage('Enter an https link, like the Google review page for this shop.');
      return;
    }
    setBusy(true);
    setMessage('');
    try {
      await saveGoogleReviewUrl(trimmed);
      setSavedUrl(trimmed);
      setUrl(trimmed);
      setMessage(trimmed ? 'Saved.' : 'Cleared. Review emails will not send until a link is saved.');
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Could not save the review link.');
    } finally {
      setBusy(false);
    }
  }

  function printCard() {
    if (!isGoogleReviewUrl(savedUrl) || !svg.includes('<svg') || /<script/i.test(svg)) return;
    const popup = window.open('', '_blank', 'noopener,noreferrer');
    if (!popup) {
      setMessage('Allow pop-ups to print the card.');
      return;
    }
    const safeUrl = savedUrl.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    popup.document.write(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Google review card</title>
<style>
  body { font-family: Arial, Helvetica, sans-serif; text-align: center; margin: 48px; color: #18181b; }
  h1 { font-size: 28px; margin: 0 0 8px; }
  p { font-size: 16px; }
  .qr svg { width: 280px; height: 280px; }
  button { margin-top: 16px; padding: 10px 18px; font-size: 15px; }
  @media print { button { display: none; } }
</style></head><body>
<h1>Leave us a Google review</h1>
<p>Scan this code at the counter.</p>
<div class="qr">${svg}</div>
<p>${safeUrl}</p>
<button type="button" onclick="print()">Print</button>
</body></html>`);
    popup.document.close();
    popup.focus();
  }

  return (
    <Panel
      title="Google reviews"
      hint="One email when a repair order is finished, and one reminder three days later. No incentive. Customers who opt out or have no email are skipped."
    >
      {!ready ? <p style={{ fontSize: 13, color: 'var(--muted)' }}>Loading…</p> : (
        <form onSubmit={save} style={{ display: 'flex', flexDirection: 'column', gap: 14, maxWidth: 520 }}>
          <div className="login-field">
            <label htmlFor="google-review-url">Google review link</label>
            <input
              id="google-review-url"
              type="url"
              inputMode="url"
              placeholder="https://"
              value={url}
              disabled={missing}
              onChange={e => { setUrl(e.target.value); setMessage(''); }}
              autoComplete="off"
            />
          </div>
          <p style={{ fontSize: 12, color: 'var(--muted)', margin: 0 }}>
            Use the https link to this shop&apos;s Google review page. Clear the field to stop emails.
            The counter card below is the same link as a QR code.
          </p>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <button type="submit" className="btn btn-primary" disabled={busy || missing}>Save</button>
            {message && <span role="status" style={{ fontSize: 13 }}>{message}</span>}
          </div>
          {isGoogleReviewUrl(savedUrl) && (
            <section
              aria-label="Printable review card"
              style={{
                marginTop: 8,
                padding: 20,
                border: '1px solid var(--line)',
                borderRadius: 12,
                textAlign: 'center',
                background: 'var(--surface)',
                maxWidth: 320,
              }}
            >
              <h3 style={{ margin: '0 0 8px', fontSize: 16 }}>Scan to leave a Google review</h3>
              {svg
                ? <div role="img" aria-label="QR code for the Google review link" dangerouslySetInnerHTML={{ __html: svg }} />
                : <p style={{ fontSize: 13, color: 'var(--muted)' }}>QR code unavailable.</p>}
              <p style={{ fontSize: 12, wordBreak: 'break-all', color: 'var(--muted)' }}>{savedUrl}</p>
              <button type="button" className="btn" onClick={printCard} disabled={!svg}>Print card</button>
            </section>
          )}
        </form>
      )}
    </Panel>
  );
}
