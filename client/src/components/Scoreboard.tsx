import { useEffect, useState } from 'react';
import type { BallEvent, ScoreboardSnapshot } from '../types/match';

interface ScoreboardProps {
  scoreboard: ScoreboardSnapshot | null;
  latestBall: BallEvent | null;
  oversLimit?: number;
  loading: boolean;
}

function computeWinProbability(s: ScoreboardSnapshot, oversLimit: number): number {
  if (s.status === 'completed' && s.resultText) {
    return s.resultText.startsWith(s.battingTeam) ? 98 : 2;
  }

  const wicketsInHand = Math.max(0, 10 - s.wickets);
  if (s.innings === 1) {
    const rateDelta = s.runRate - 8.5;
    return Math.round(Math.min(88, Math.max(12, 50 + rateDelta * 2.8 - s.wickets * 3.5)));
  }

  if (s.requiredRuns !== null && s.requiredRuns <= 0) return 98;
  const totalBalls = Math.max(1, oversLimit * 6);
  const ballsLeft = Math.max(1, totalBalls - s.legalBalls);
  const reqRate = s.requiredRunRate ?? ((s.requiredRuns ?? 0) * 6) / ballsLeft;
  const pressure = reqRate - Math.max(s.runRate, 6.5);
  return Math.round(Math.min(94, Math.max(6, 55 - pressure * 5.2 + (wicketsInHand - 5) * 3.2)));
}

export function Scoreboard({ scoreboard, latestBall, oversLimit = 10, loading }: ScoreboardProps) {
  const [flash, setFlash] = useState<{ label: string; kind: string } | null>(null);

  useEffect(() => {
    if (!latestBall) return;
    if (latestBall.isWicket) {
      setFlash({ label: 'WICKET!', kind: 'flash-wicket' });
    } else if (latestBall.batterRuns === 6) {
      setFlash({ label: 'SIX! +6', kind: 'flash-six' });
    } else if (latestBall.batterRuns === 4) {
      setFlash({ label: 'FOUR! +4', kind: 'flash-four' });
    } else {
      setFlash(null);
      return;
    }

    const t = window.setTimeout(() => setFlash(null), 2100);
    return () => window.clearTimeout(t);
  }, [latestBall?.seq]);

  if (loading || !scoreboard) {
    return (
      <section className="hero-band" aria-label="Live scoreboard loading">
        <div className="hero-inner">
          <div className="skeleton" style={{ height: 150, opacity: 0.2 }} />
        </div>
      </section>
    );
  }

  const batProb = computeWinProbability(scoreboard, oversLimit);
  const bowlProb = 100 - batProb;
  const ballsRemaining = Math.max(0, oversLimit * 6 - scoreboard.legalBalls);

  return (
    <section className="hero-band" aria-label="Live scoreboard" aria-live="polite">
      <div className="hero-inner">
        <div className="hero-top-meta">
          <div className="hero-kicker">
            <span>{scoreboard.title}</span>
            <span>·</span>
            <span>Innings {scoreboard.innings} of 2</span>
          </div>
          {flash && (
            <div className={`event-flash ${flash.kind}`} role="status">
              {flash.label}
            </div>
          )}
        </div>

        <div className="hero-grid">
          <div>
            <div className="hero-score-line">
              <span className="hero-team">{scoreboard.battingTeam}</span>
              <span className="hero-runs mono">
                {scoreboard.runs}/{scoreboard.wickets}
              </span>
              <span className="hero-overs mono">({scoreboard.overs} / {oversLimit} ov)</span>
            </div>

            <div className="hero-subline">
              <span>
                CRR <strong className="mono">{scoreboard.runRate.toFixed(2)}</strong>
              </span>
              {scoreboard.innings1Summary && (
                <>
                  <span className="hero-divider" aria-hidden="true" />
                  <span>
                    {scoreboard.innings1Summary.battingTeam}:{' '}
                    <strong className="mono">
                      {scoreboard.innings1Summary.runs}/{scoreboard.innings1Summary.wickets}
                    </strong>{' '}
                    ({scoreboard.innings1Summary.overs} ov)
                  </span>
                </>
              )}
              {scoreboard.target !== null && scoreboard.requiredRuns !== null && scoreboard.requiredRuns > 0 && (
                <>
                  <span className="hero-divider" aria-hidden="true" />
                  <span>
                    Need <strong className="mono">{scoreboard.requiredRuns}</strong> in{' '}
                    <strong className="mono">{ballsRemaining}</strong> balls · RRR{' '}
                    <strong className="mono">{scoreboard.requiredRunRate?.toFixed(2)}</strong>
                  </span>
                </>
              )}
            </div>

            {scoreboard.resultText && (
              <div
                style={{
                  marginTop: 10,
                  padding: '6px 12px',
                  borderRadius: 6,
                  background: 'rgba(16, 185, 129, 0.2)',
                  color: '#a7f3d0',
                  fontSize: '0.84rem',
                  fontWeight: 700,
                }}
              >
                {scoreboard.resultText} · Next match cycle starting shortly
              </div>
            )}

            <div className="hero-balls-row" aria-label="Recent deliveries">
              <span style={{ fontSize: '0.73rem', color: '#94a3b8', fontWeight: 600, marginRight: 2 }}>
                This spell:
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
                    className={`ball-dot mono ${cls}`}
                    title={`Over ${rb.overLabel}: ${rb.label}`}
                  >
                    {rb.label}
                  </span>
                );
              })}
            </div>
          </div>

          <div className="crease-strip">
            <div>
              <div className="crease-col-title">
                Batters · Partnership {scoreboard.partnership.runs} ({scoreboard.partnership.balls})
              </div>
              {scoreboard.batters.length === 0 ? (
                <div style={{ color: '#94a3b8', fontSize: '0.82rem' }}>Waiting for delivery...</div>
              ) : (
                scoreboard.batters.map((b) => (
                  <div className="crease-row" key={b.name}>
                    <span>
                      <strong>{b.name}</strong>
                      {b.onStrike ? ' *' : ''}
                    </span>
                    <span className="mono" style={{ fontSize: '0.8rem' }}>
                      <strong>{b.runs}</strong>({b.balls}) · {b.strikeRate} SR
                    </span>
                  </div>
                ))
              )}
            </div>

            <div>
              <div className="crease-col-title">Bowler</div>
              <div className="crease-row">
                <strong>{scoreboard.bowler.name}</strong>
                <span className="mono" style={{ fontSize: '0.8rem' }}>
                  {scoreboard.bowler.overs}-{scoreboard.bowler.runs}-{scoreboard.bowler.wickets}
                </span>
              </div>
              <div style={{ fontSize: '0.76rem', color: '#94a3b8', marginTop: 4 }}>
                Economy <strong className="mono" style={{ color: '#e2e8f0' }}>{scoreboard.bowler.economy}</strong> ·{' '}
                {scoreboard.bowler.wickets} wkt{scoreboard.bowler.wickets === 1 ? '' : 's'} conceded{' '}
                {scoreboard.bowler.runs}
              </div>
            </div>
          </div>
        </div>

        <div className="hero-win-bar" aria-label="Live win probability">
          <div className="win-labels">
            <span>
              <span style={{ color: '#38bdf8' }}>●</span> {scoreboard.battingTeam}{' '}
              <strong className="mono" style={{ color: '#ffffff' }}>{batProb}%</strong>
            </span>
            <span style={{ color: '#94a3b8', fontWeight: 600, fontSize: '0.68rem', letterSpacing: '0.08em' }}>
              LIVE WIN PROBABILITY
            </span>
            <span>
              <strong className="mono" style={{ color: '#ffffff' }}>{bowlProb}%</strong>{' '}
              {scoreboard.bowlingTeam} <span style={{ color: '#fbbf24' }}>●</span>
            </span>
          </div>
          <div className="win-track">
            <div className="win-fill" style={{ width: `${batProb}%` }} />
            <div className="win-fill-away" style={{ width: `${bowlProb}%` }} />
          </div>
        </div>
      </div>
    </section>
  );
}
