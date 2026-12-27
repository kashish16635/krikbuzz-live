import { Trophy } from 'lucide-react';
import { useState } from 'react';
import { api, ApiError } from '../lib/api';
import type {
  AuthUser,
  LeaderboardEntry,
  PredictionBucket,
  PredictionRecord,
  ScoreboardSnapshot,
} from '../types/match';

interface PredictionsPanelProps {
  matchId: string;
  scoreboard: ScoreboardSnapshot | null;
  user: AuthUser | null;
  myPredictions: PredictionRecord[];
  leaderboard: LeaderboardEntry[];
  onPredictionSubmitted(): void;
  onRequireAuth(): void;
}

const BUCKETS: PredictionBucket[] = ['0-5', '6-10', '11+'];

export function PredictionsPanel({
  matchId,
  scoreboard,
  user,
  myPredictions,
  leaderboard,
  onPredictionSubmitted,
  onRequireAuth,
}: PredictionsPanelProps) {
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  const openOver = scoreboard?.nextPredictableOver ?? null;
  const activeInnings = scoreboard?.innings ?? 1;

  const currentPick =
    openOver !== null
      ? myPredictions.find((p) => p.innings === activeInnings && p.over === openOver)
      : undefined;

  async function handlePredict(bucket: PredictionBucket) {
    if (!user) {
      onRequireAuth();
      return;
    }
    if (openOver === null) return;

    setSubmitting(true);
    setFeedback(null);
    try {
      await api.submitPrediction(matchId, {
        innings: activeInnings,
        over: openOver,
        bucket,
      });
      setFeedback({
        kind: 'success',
        text: `Locked "${bucket}" runs for Innings ${activeInnings}, Over ${openOver}!`,
      });
      onPredictionSubmitted();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Failed to submit prediction.';
      setFeedback({ kind: 'error', text: msg });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <section aria-label="Over predictions">
        <h2 style={{ margin: '0 0 6px', fontSize: '0.98rem' }}>Predict Next Over</h2>
        <p style={{ margin: '0 0 10px', fontSize: '0.82rem', color: 'var(--text-muted)' }}>
          +10 pts exact · +3 pts adjacent · Locks when the over starts.
        </p>

        {feedback && (
          <div className={feedback.kind === 'error' ? 'alert-error' : 'alert-success'}>
            {feedback.text}
          </div>
        )}

        {openOver === null ? (
          <div style={{ color: 'var(--text-muted)', fontSize: '0.86rem' }}>
            Waiting for next innings or match cycle...
          </div>
        ) : (
          <div>
            <div style={{ fontSize: '0.85rem', marginBottom: 6 }}>
              Open now: <strong>Innings {activeInnings} · Over {openOver}</strong>
              {currentPick && (
                <span style={{ color: 'var(--brand-dark)', fontWeight: 700, marginLeft: 8 }}>
                  ({currentPick.bucket} picked)
                </span>
              )}
            </div>

            <div className="bucket-grid">
              {BUCKETS.map((bucket) => {
                const isSelected = currentPick?.bucket === bucket;
                return (
                  <button
                    key={bucket}
                    type="button"
                    className={`bucket-card ${isSelected ? 'selected' : ''}`}
                    disabled={submitting || Boolean(currentPick)}
                    onClick={() => void handlePredict(bucket)}
                  >
                    {bucket} runs
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {myPredictions.length > 0 && (
          <div style={{ marginTop: 14 }}>
            <h3 style={{ margin: '0 0 6px', fontSize: '0.82rem', color: 'var(--text-muted)' }}>
              Your Picks
            </h3>
            <div className="table-wrap">
              <table className="stats-table">
                <thead>
                  <tr>
                    <th>Over</th>
                    <th>Pick</th>
                    <th>Actual</th>
                    <th>Pts</th>
                  </tr>
                </thead>
                <tbody>
                  {myPredictions.slice(0, 6).map((p) => (
                    <tr key={p.id}>
                      <td className="mono">
                        In{p.innings}·{p.over}
                      </td>
                      <td>{p.bucket}</td>
                      <td>{p.actualRuns !== null ? `${p.actualRuns}r` : 'Pending'}</td>
                      <td className="mono">
                        <strong>{p.points !== null ? `+${p.points}` : '—'}</strong>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      <section aria-label="Prediction leaderboard" style={{ paddingTop: 14, borderTop: '1px solid var(--border)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
          <Trophy size={16} color="var(--accent-gold)" aria-hidden="true" />
          <h2 style={{ margin: 0, fontSize: '0.98rem' }}>Fan Leaderboard</h2>
        </div>

        {leaderboard.length === 0 ? (
          <p style={{ color: 'var(--text-muted)', fontSize: '0.84rem', margin: 0 }}>
            No scored overs yet—lock a pick above to join!
          </p>
        ) : (
          <div className="table-wrap">
            <table className="stats-table">
              <thead>
                <tr>
                  <th>Rank</th>
                  <th>Fan</th>
                  <th>Exact</th>
                  <th>Close</th>
                  <th>Pts</th>
                </tr>
              </thead>
              <tbody>
                {leaderboard.map((entry) => (
                  <tr key={entry.userId}>
                    <td className="mono">
                      <strong>#{entry.rank}</strong>
                    </td>
                    <td>{entry.userName}</td>
                    <td className="mono">{entry.exactHits}</td>
                    <td className="mono">{entry.closeHits}</td>
                    <td className="mono">
                      <strong style={{ color: 'var(--brand-dark)' }}>{entry.points}</strong>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
