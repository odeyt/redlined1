'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { Panel } from '@/components/Panel';
import { flagRequestHeaders } from '@/lib/featureFlags/requestHeaders';
import { fetchEstimates } from '@/services/estimateService';
import type { EstimateFull } from '@/lib/domain/estimates';
import {
  formatInspectionPrice, priceFromEstimateLine, readEstimateLink,
} from '@/lib/dvi/estimatePrice';
import type { AiItemDraft, Inspection, InspectionItem } from '@/services/inspectionService';

interface DraftButtonProps {
  inspectionId: string | null;
  item: InspectionItem;
  onDraft: (draft: AiItemDraft | null, reason: string | null) => void;
}

/** Asks for a draft. Does not change the item's status or the customer report. */
export function AiDraftButton({ inspectionId, item, onDraft }: DraftButtonProps) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  async function run() {
    if (!inspectionId || busy) return;
    setBusy(true);
    setMessage('');
    try {
      const res = await fetch('/api/ai/dvi/draft', {
        method: 'POST',
        credentials: 'include',
        headers: flagRequestHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          inspectionId,
          itemId: item.id,
          itemName: item.name,
          notes: item.notes,
          transcript: item.transcript ?? '',
          photoUrl: item.photoUrl,
        }),
      });
      const json = await res.json().catch(() => ({})) as {
        draft?: AiItemDraft | null; reason?: string;
      };
      if (json.draft) {
        onDraft(json.draft, null);
        setMessage(`Suggested ${json.draft.status}. Review it before the customer sees it.`);
      } else if (json.reason === 'over_budget') {
        onDraft(null, json.reason);
        setMessage('AI is paused for this month. Set the status and the explanation yourself.');
      } else if (json.reason === 'flag_off' || json.reason === 'no_provider') {
        onDraft(null, json.reason ?? 'unavailable');
        setMessage('AI draft is not available. The inspection still works without it.');
      } else {
        onDraft(null, json.reason ?? 'error');
        setMessage('No draft came back. Your status and notes are unchanged.');
      }
    } catch {
      setMessage('No draft came back. Your status and notes are unchanged.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: 'grid', gap: 6 }}>
      <button type="button" onClick={() => void run()} disabled={!inspectionId || busy}
        style={{ minHeight: 44, padding: '8px 12px', borderRadius: 10, border: '1px solid rgba(99,102,241,0.45)', background: 'transparent', color: '#4f46e5', fontWeight: 700, fontSize: 13, cursor: 'pointer', opacity: !inspectionId || busy ? 0.55 : 1 }}>
        {busy ? 'Drafting…' : 'AI draft'}
      </button>
      {!inspectionId && <div style={{ fontSize: 12, color: 'var(--muted)' }}>Save the inspection before asking for a draft.</div>}
      {message && <div style={{ fontSize: 12, color: 'var(--muted)' }}>{message}</div>}
    </div>
  );
}

interface PanelProps {
  inspection: Inspection;
  onPatchItem: (itemId: string, patch: Partial<InspectionItem>) => Promise<void> | void;
  onReviewed: (reviewedAt: string, reviewedBy: string) => void;
  voice: (item: InspectionItem) => ReactNode;
}

export function AiDviReviewPanel({ inspection, onPatchItem, onReviewed, voice }: PanelProps) {
  const [estimates, setEstimates] = useState<EstimateFull[]>([]);
  const [reviewError, setReviewError] = useState('');
  const [busy, setBusy] = useState(false);
  const focus = inspection.items.filter(item =>
    item.status === 'Attention' || item.status === 'Fail' || item.aiDraft || item.explanation || item.estimateLink || item.voicePath,
  );

  useEffect(() => {
    let cancelled = false;
    fetchEstimates()
      .then(rows => { if (!cancelled) setEstimates(rows); })
      .catch(() => { if (!cancelled) setEstimates([]); });
    return () => { cancelled = true; };
  }, [inspection.id]);

  const customerName = inspection.customerName.trim().toLowerCase();
  const matching = estimates.filter(est => customerName && est.customerName.trim().toLowerCase() === customerName);
  const shown = matching.length > 0 ? matching : estimates;

  async function markReviewed() {
    setBusy(true);
    setReviewError('');
    try {
      const res = await fetch('/api/ai/dvi/review', {
        method: 'POST',
        credentials: 'include',
        headers: flagRequestHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          inspectionId: inspection.id,
          reviewerName: inspection.technician,
          items: inspection.items,
        }),
      });
      const json = await res.json().catch(() => ({})) as { ok?: boolean; reason?: string; reviewedBy?: string };
      if (json.ok) {
        onReviewed(new Date().toISOString(), json.reviewedBy || inspection.technician);
        return;
      }
      if (json.reason === 'migration_required') {
        setReviewError('The review could not be stamped yet. Customers still will not see AI text. Apply the AI inspection database update, then mark it reviewed again.');
        return;
      }
      if (json.reason === 'over_budget' || json.reason === 'flag_off') {
        setReviewError('AI inspection is not available for this shop. The manual report is unchanged.');
        return;
      }
      setReviewError('The report was not marked reviewed.');
    } catch {
      setReviewError('The report was not marked reviewed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel
      title="AI inspection review"
      hint="English only. Customers see an explanation only after you mark this report reviewed. The price is the estimate line you pick. AI does not set a price."
    >
      {inspection.aiReviewedAt && (
        <div style={{ fontSize: 13, marginBottom: 12, color: '#166534' }}>
          Reviewed {new Date(inspection.aiReviewedAt).toLocaleString('en-US')}
          {inspection.aiReviewedBy ? ` by ${inspection.aiReviewedBy}` : ''}.
          Mark it again after you edit the text.
        </div>
      )}
      {focus.length === 0 && (
        <div style={{ fontSize: 13, color: 'var(--muted)', marginBottom: 12 }}>
          Flag an item, add a note, or draft one. Pass and N/A lines stay as they are.
        </div>
      )}
      <div style={{ display: 'grid', gap: 14 }}>
        {focus.map(item => {
          const link = item.estimateLink ? readEstimateLink(item as unknown as Record<string, unknown>) : null;
          const estimate = link ? shown.find(est => est.id === link.estimateId) ?? estimates.find(est => est.id === link.estimateId) : undefined;
          const price = link && estimate ? priceFromEstimateLine(estimate, link) : null;
          return (
            <div key={item.id} style={{ border: '1px solid var(--line)', borderRadius: 12, padding: 12, display: 'grid', gap: 8 }}>
              <div style={{ fontWeight: 800 }}>{item.name}</div>
              <div style={{ fontSize: 12, color: 'var(--muted)' }}>Status on the report: {item.status}</div>
              {voice(item)}
              <AiDraftButton
                inspectionId={inspection.id}
                item={item}
                onDraft={draft => { if (draft) void onPatchItem(item.id, { aiDraft: draft }); }}
              />
              {item.aiDraft && (
                <div style={{ background: 'rgba(99,102,241,0.06)', borderRadius: 8, padding: 10, display: 'grid', gap: 6 }}>
                  <div style={{ fontSize: 12, fontWeight: 700, color: '#4f46e5' }}>AI suggestion, not on the customer report yet</div>
                  <div style={{ fontSize: 13 }}>Suggested status: {item.aiDraft.status}</div>
                  <div style={{ fontSize: 13 }}>{item.aiDraft.explanation}</div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button type="button" onClick={() => void onPatchItem(item.id, { status: item.aiDraft!.status })}
                      style={{ minHeight: 40, padding: '6px 10px', borderRadius: 8, border: '1px solid var(--line)', background: 'var(--surface)', cursor: 'pointer', fontWeight: 700 }}>
                      Use this status
                    </button>
                    <button type="button" onClick={() => void onPatchItem(item.id, { explanation: item.aiDraft!.explanation })}
                      style={{ minHeight: 40, padding: '6px 10px', borderRadius: 8, border: '1px solid var(--line)', background: 'var(--surface)', cursor: 'pointer', fontWeight: 700 }}>
                      Use this explanation
                    </button>
                  </div>
                </div>
              )}
              <label style={{ fontSize: 12, fontWeight: 700 }}>
                Explanation the customer will see after review
                <textarea
                  value={item.explanation ?? ''}
                  onChange={e => void onPatchItem(item.id, { explanation: e.target.value })}
                  rows={3}
                  style={{ display: 'block', width: '100%', marginTop: 4, boxSizing: 'border-box', fontSize: 16, padding: 8, borderRadius: 8, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--text)' }}
                />
              </label>
              <label style={{ fontSize: 12, fontWeight: 700 }}>
                Price from an estimate line
                <select
                  value={link ? `${link.estimateId}:${link.lineIndex}` : ''}
                  onChange={e => {
                    if (!e.target.value) {
                      void onPatchItem(item.id, { estimateLink: null });
                      return;
                    }
                    const [estimateId, indexText] = e.target.value.split(':');
                    const est = shown.find(row => row.id === estimateId) ?? estimates.find(row => row.id === estimateId);
                    const lineIndex = Number(indexText);
                    const line = est?.lines[lineIndex];
                    if (!est || !line) return;
                    void onPatchItem(item.id, {
                      estimateLink: {
                        estimateId: est.id,
                        estimateNumber: est.estimateNumber,
                        lineIndex,
                        description: line.description,
                      },
                    });
                  }}
                  style={{ display: 'block', width: '100%', marginTop: 4, minHeight: 44, fontSize: 14, borderRadius: 8, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--text)' }}
                >
                  <option value="">No linked price</option>
                  {shown.flatMap(est => est.lines.map((line, lineIndex) => (
                    <option key={`${est.id}:${lineIndex}`} value={`${est.id}:${lineIndex}`}>
                      {est.estimateNumber}: {line.description} — {formatInspectionPrice(Math.round(line.qty * line.rate * 100) / 100, (line.currency || est.currency || 'USD'))}
                    </option>
                  )))}
                </select>
              </label>
              {price && (
                <div style={{ fontSize: 13, fontWeight: 700 }}>
                  Customer will see {formatInspectionPrice(price.amount, price.currency)}
                  {price.description ? ` for ${price.description}` : ''}
                </div>
              )}
              {link && !price && (
                <div style={{ fontSize: 12, color: '#b45309' }}>
                  That estimate line no longer matches. Pick it again. No price is shown until it matches.
                </div>
              )}
            </div>
          );
        })}
      </div>
      <div style={{ marginTop: 14, display: 'grid', gap: 8 }}>
        <button type="button" onClick={() => void markReviewed()} disabled={busy}
          style={{ minHeight: 48, borderRadius: 12, border: 'none', background: 'linear-gradient(135deg, var(--accent), var(--accent-2))', color: '#fff', fontWeight: 800, fontSize: 15, cursor: 'pointer' }}>
          {busy ? 'Saving…' : inspection.aiReviewedAt ? 'Mark reviewed again' : 'Mark report reviewed'}
        </button>
        <div style={{ fontSize: 12, color: 'var(--muted)' }}>
          Until you do, the customer sees the status, notes, and photo only. Approving a line does not change the estimate.
        </div>
        {reviewError && <div style={{ fontSize: 13, color: '#dc2626' }}>{reviewError}</div>}
      </div>
    </Panel>
  );
}
