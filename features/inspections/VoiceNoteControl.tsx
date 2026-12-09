'use client';

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useSignedStorageObject } from '@/lib/storage/useSignedStorageUrl';
import { flagRequestHeaders } from '@/lib/featureFlags/requestHeaders';
import {
  deleteStoredInspectionFile, uploadInspectionVoice,
  type InspectionItem,
} from '@/services/inspectionService';

const MAX_SECONDS = 90;

function chooseRecording(): { mime: string; ext: 'webm' | 'm4a' } | null {
  if (typeof MediaRecorder === 'undefined') return null;
  if (MediaRecorder.isTypeSupported('audio/webm;codecs=opus')) return { mime: 'audio/webm;codecs=opus', ext: 'webm' };
  if (MediaRecorder.isTypeSupported('audio/mp4')) return { mime: 'audio/mp4', ext: 'm4a' };
  if (MediaRecorder.isTypeSupported('audio/webm')) return { mime: 'audio/webm', ext: 'webm' };
  return { mime: '', ext: 'webm' };
}

interface Props {
  inspectionId: string | null;
  item: InspectionItem;
  /** When AI inspection is on, the recording is transcribed in English. */
  transcribe: boolean;
  onPatch: (patch: Partial<InspectionItem>) => Promise<void> | void;
}

/**
 * Record, replay, and delete one item's voice note.
 * The file stays in shop-assets until the inspection is deleted.
 */
export function VoiceNoteControl({ inspectionId, item, transcribe, onPatch }: Props) {
  const [recording, setRecording] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [seconds, setSeconds] = useState(0);
  const [localUrl, setLocalUrl] = useState<string | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const stopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const secondsRef = useRef(0);
  const signed = useSignedStorageObject(localUrl ? null : item.voicePath);
  const src = localUrl || signed.src;

  useEffect(() => () => {
    streamRef.current?.getTracks().forEach(track => track.stop());
    if (timerRef.current) clearInterval(timerRef.current);
    if (stopTimerRef.current) clearTimeout(stopTimerRef.current);
  }, []);

  useEffect(() => () => {
    if (localUrl) URL.revokeObjectURL(localUrl);
  }, [localUrl]);

  function clearTimers() {
    if (timerRef.current) clearInterval(timerRef.current);
    if (stopTimerRef.current) clearTimeout(stopTimerRef.current);
    timerRef.current = null;
    stopTimerRef.current = null;
  }

  async function stopRecording() {
    const recorder = recorderRef.current;
    recorderRef.current = null;
    clearTimers();
    setRecording(false);
    streamRef.current?.getTracks().forEach(track => track.stop());
    streamRef.current = null;
    if (recorder && recorder.state !== 'inactive') {
      await new Promise<void>(resolve => {
        recorder.addEventListener('stop', () => resolve(), { once: true });
        recorder.stop();
      });
    }
  }

  async function uploadBlob(blob: Blob, ext: 'webm' | 'm4a', durationSeconds: number) {
    if (!inspectionId) return;
    setBusy(true);
    setError('');
    try {
      const path = await uploadInspectionVoice(inspectionId, item.id, blob, ext);
      await onPatch({ voicePath: path, voiceBytes: blob.size, transcript: '' });
      const preview = URL.createObjectURL(blob);
      setLocalUrl(prev => {
        if (prev) URL.revokeObjectURL(prev);
        return preview;
      });
      if (!transcribe) return;
      const res = await fetch('/api/ai/dvi/transcribe', {
        method: 'POST',
        credentials: 'include',
        headers: flagRequestHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ inspectionId, voicePath: path, durationSeconds }),
      });
      const json = await res.json().catch(() => ({})) as { transcript?: string | null; reason?: string };
      if (json.transcript) {
        await onPatch({ voicePath: path, voiceBytes: blob.size, transcript: json.transcript });
      } else if (json.reason === 'over_budget') {
        setError('AI is paused for this month. The recording is saved. You can type the note yourself.');
      } else if (json.reason && json.reason !== 'flag_off' && json.reason !== 'no_provider') {
        setError('The recording is saved. A transcript was not produced.');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the recording.');
    } finally {
      setBusy(false);
      setSeconds(0);
    }
  }

  async function start() {
    if (!inspectionId || recording || busy) return;
    const choice = chooseRecording();
    if (!choice || !navigator.mediaDevices?.getUserMedia) {
      setError('This browser cannot record audio. Type the note instead.');
      return;
    }
    setError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const recorder = choice.mime ? new MediaRecorder(stream, { mimeType: choice.mime }) : new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = event => {
        if (event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || choice.mime || 'audio/webm' });
        const duration = secondsRef.current;
        if (blob.size > 0) void uploadBlob(blob, choice.ext, duration);
      };
      recorderRef.current = recorder;
      recorder.start();
      setRecording(true);
      setSeconds(0);
      secondsRef.current = 0;
      timerRef.current = setInterval(() => {
        secondsRef.current += 1;
        setSeconds(secondsRef.current);
      }, 1000);
      stopTimerRef.current = setTimeout(() => { void stopRecording(); }, MAX_SECONDS * 1000);
    } catch {
      setError('The microphone is not available. Allow the microphone, or type the note.');
    }
  }

  async function remove() {
    if (!item.voicePath && !localUrl) return;
    if (!window.confirm('Delete this voice note?')) return;
    setBusy(true);
    setError('');
    try {
      if (item.voicePath) await deleteStoredInspectionFile(item.voicePath);
      setLocalUrl(prev => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
      await onPatch({ voicePath: '', voiceBytes: 0, transcript: '' });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not delete the recording.');
    } finally {
      setBusy(false);
    }
  }

  const buttonStyle: CSSProperties = {
    minHeight: 44, padding: '8px 12px', borderRadius: 10, border: '1px solid var(--line)',
    background: 'var(--surface)', color: 'var(--text)', fontWeight: 700, fontSize: 13, cursor: 'pointer',
  };

  return (
    <div style={{ display: 'grid', gap: 8 }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        {recording ? (
          <button type="button" onClick={() => void stopRecording()} style={{ ...buttonStyle, borderColor: '#dc2626', color: '#dc2626' }}>
            Stop {seconds}s
          </button>
        ) : (
          <button type="button" onClick={() => void start()} disabled={!inspectionId || busy} style={{ ...buttonStyle, opacity: !inspectionId || busy ? 0.55 : 1 }}>
            {busy ? 'Saving…' : item.voicePath || localUrl ? 'Replace voice note' : 'Record voice note'}
          </button>
        )}
        {(item.voicePath || localUrl) && !recording && (
          <button type="button" onClick={() => void remove()} disabled={busy} style={buttonStyle}>Delete voice note</button>
        )}
      </div>
      {src && !recording && (
        <audio src={src} controls preload="none" style={{ width: '100%', maxWidth: 360 }} />
      )}
      {item.transcript && (
        <div style={{ fontSize: 13, color: 'var(--text)' }}>
          <span style={{ fontWeight: 700 }}>English transcript: </span>{item.transcript}
        </div>
      )}
      {!inspectionId && <div style={{ fontSize: 12, color: 'var(--muted)' }}>Save the inspection before recording.</div>}
      {error && <div style={{ fontSize: 12, color: '#dc2626' }}>{error}</div>}
    </div>
  );
}
