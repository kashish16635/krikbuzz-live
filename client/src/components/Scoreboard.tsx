import { useEffect, useState } from 'react';
import type { BallEvent, ScoreboardSnapshot } from '../types/match';

interface ScoreboardProps {
  scoreboard: ScoreboardSnapshot | null;
  latestBall: BallEvent | null;
  loading: boolean;
}

export function Scoreboard({ scoreboard, latestBall, loading }: ScoreboardProps) {
  const [flash, setFlash] = useState<{ label: string; kind: string } | null>(null);

  useEffect(() => {
    if (!latestBall) return;
    if (latestBall.isWicket) {
      setFlash({ label: 'WICKET!', kind: 'flash-wicket' });
    } else if (latestBall.batterRuns === 6) {
      setFlash({ label: 'MAXIMUM 6!', kind: 'flash-six' });
    } else if (latestBall.batterRuns === 4) {
      setFlash({ label: 'FOUR!', kind: 'flash-four' });
    } else {
      setFlash(null);
      return;
    }

    const t = window.setTimeout(() => setFlash(null), 2100);
    return () => window.clearTimeout(t);
  }, [latestBall?.seq]);

  if (loading || !scoreboard) {
    return (
      <section className="card scoreboard-card" aria-label="Live scoreboard loading">
        <div className="skeleton" style={{ height: 140 }} />
      </section>
    );
  }

  return (
    <section className="card scoreboard-card" aria-label="Live scoreboard" aria-live="polite">
      {flash && (
        <div className={`event-flash ${flash.kind}`} role="status">
          {flash.label}
        </div>
      )}

      <div className="score-main-row">
        <div>
          <div className="team-label">
            Innings {scoreboard.innings} · {scoreboard.battingTeam} vs {scoreboard.bowlingTeam}
          </div>
          <div className="score-big">
            {scoreboard.battingTeam} {scoreboard.runs}/{scoreboard.wickets}
            <span className="overs-sub">({scoreboard.overs} ov)</span>
          </div>
          {scoreboard.innings1Summary && (
            <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>
              {scoreboard.innings1Summary.battingTeam}: {scoreboard.innings1Summary.runs}/
              {scoreboard.innings1Summary.wickets} ({scoreboard.innings1Summary.overs} ov)
            </div>
          )}
        </div>

        <div className="rr-badges">
          <div className="metric-chip">
            CRR: <strong>{scoreboard.runRate.toFixed(2)}</strong>
          </div>
          {scoreboard.target !== null && (
            <div className="metric-chip">
              Target: <strong>{scoreboard.target}</strong>
              {scoreboard.requiredRuns !== null && scoreboard.requiredRuns > 0 && (
                <span> · Need {scoreboard.requiredRuns}</span>
              )}
            </div>
          )}
          {scoreboard.requiredRunRate !== null && scoreboard.requiredRuns !== null && scoreboard.requiredRuns > 0 && (
            <div className="metric-chip">
              RRR: <strong>{scoreboard.requiredRunRate.toFixed(2)}</strong>
            </div>
          )}
        </div>
      </div>

      {scoreboard.resultText && (
        <div className="alert-success" style={{ marginTop: 10, marginBottom: 0 }}>
          <strong>Match Complete:</strong> {scoreboard.resultText} (Next live cycle starting shortly)
        </div>
      )}

      <div className="crease-grid">
        <div className="crease-box">
          <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginBottom: 4 }}>
            BATTERS · Partnership {scoreboard.partnership.runs} ({scoreboard.partnership.balls})
          </div>
          {scoreboard.batters.length === 0 ? (
            <div style={{ color: 'var(--text-muted)' }}>Waiting for next delivery...</div>
          ) : (
            scoreboard.batters.map((b) => (
              <div className="crease-line" key={b.name}>
                <span>
                  <strong>{b.name}</strong>
                  {b.onStrike ? ' *' : ''}
                </span>
                <span>
                  <strong>{b.runs}</strong> ({b.balls}) · SR {b.strikeRate}
                </span>
              </div>
            ))
          )}
        </div>

        <div className="crease-box">
          <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginBottom: 4 }}>
            CURRENT BOWLER
          </div>
          <div className="crease-line">
            <strong>{scoreboard.bowler.name}</strong>
            <span>
              {scoreboard.bowler.overs}-{scoreboard.bowler.runs}-{scoreboard.bowler.wickets} · Econ{' '}
              {scoreboard.bowler.economy}
            </span>
          </div>
          <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)', marginTop: 4 }}>
            Next prediction over:{' '}
            <strong>
              {scoreboard.nextPredictableOver !== null
                ? `Over ${scoreboard.nextPredictableOver}`
                : 'Innings break'}
            </strong>
          </div>
        </div>
      </div>

      <div className="recent-balls-strip" aria-label="Recent deliveries">
        <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginRight: 4 }}>
          Recent:
        </span>
        {scoreboard.recentBalls.map((rb) => {
          const cls = rb.isWicket
            ? 'wicket'
            : rb.label === '6'
              ? 'six'
              : rb.label === '4'
                ? 'four'
                : rb.extraType
                  ? 'extra'
                  : '';
          return (
            <span
              key={rb.seq}
              className={`ball-dot ${cls}`}
              title={`Over ${rb.overLabel}: ${rb.label}`}
            >
              {rb.label}
            </span>
          );
        })}
      </div>
    </section>
  );
}
