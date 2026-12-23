import { useState } from 'react';
import { api, ApiError } from '../lib/api';

interface AdminPanelProps {
  matchId: string;
}

export function AdminPanel({ matchId }: AdminPanelProps) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  async function trigger(payload: Record<string, unknown>, label: string) {
    setBusy(true);
    setMsg(null);
    try {
      await api.simulate(matchId, payload);
      setMsg(`Admin simulated: ${label}`);
    } catch (err) {
      setMsg(err instanceof ApiError ? err.message : 'Simulation failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="admin-bar" aria-label="Admin match simulator controls">
      <strong style={{ fontSize: '0.8rem', color: '#ddd6fe', marginRight: 4 }}>
        ADMIN SIMULATOR:
      </strong>
      <button type="button" className="pill-btn" disabled={busy} onClick={() => void trigger({ batterRuns: 0 }, 'Dot ball')}>
        Dot (0)
      </button>
      <button type="button" className="pill-btn" disabled={busy} onClick={() => void trigger({ batterRuns: 4 }, 'Four')}>
        4 Runs
      </button>
      <button type="button" className="pill-btn" disabled={busy} onClick={() => void trigger({ batterRuns: 6 }, 'Six')}>
        6 Runs
      </button>
      <button type="button" className="pill-btn" disabled={busy} onClick={() => void trigger({ batterRuns: 0, isWicket: true, wicketType: 'bowled' }, 'Wicket')}>
        Wicket!
      </button>
      <button type="button" className="pill-btn" disabled={busy} onClick={() => void trigger({ batterRuns: 0, extras: 1, extraType: 'wd' }, 'Wide')}>
        Wide
      </button>
      <button type="button" className="pill-btn" disabled={busy} onClick={() => void trigger({ action: 'complete_over' }, 'Finish Over')}>
        Finish Over
      </button>
      <button type="button" className="pill-btn" disabled={busy} onClick={() => void trigger({ action: 'reset' }, 'Reset Match')}>
        Reset Cycle
      </button>
      {msg && (
        <span style={{ fontSize: '0.76rem', color: '#c4b5fd', marginLeft: 'auto' }}>{msg}</span>
      )}
    </section>
  );
}
