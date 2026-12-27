import { ChevronDown, ChevronUp, Sparkles } from 'lucide-react';
import { Fragment, useState } from 'react';
import type { BallEvent, InningsSummaryItem } from '../types/match';

interface CommentaryFeedProps {
  balls: BallEvent[];
  summaries: InningsSummaryItem[];
  loading: boolean;
  error: string | null;
  onRetry(): void;
}

const DEFAULT_VISIBLE = 10;

export function CommentaryFeed({
  balls,
  summaries,
  loading,
  error,
  onRetry,
}: CommentaryFeedProps) {
  const [showAll, setShowAll] = useState(false);

  if (loading) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }} aria-busy="true">
        <div className="skeleton" />
        <div className="skeleton" />
        <div className="skeleton" />
      </div>
    );
  }

  if (error && balls.length === 0) {
    return (
      <div style={{ padding: '12px 0' }}>
        <div className="alert-error">{error}</div>
        <button type="button" className="pill-btn pill-btn-primary" onClick={onRetry}>
          Retry Feed
        </button>
      </div>
    );
  }

  const ordered = [...balls].sort((a, b) => b.seq - a.seq);
  const visible = showAll ? ordered : ordered.slice(0, DEFAULT_VISIBLE);
  const hiddenCount = Math.max(0, ordered.length - DEFAULT_VISIBLE);

  // Compute total runs scored in each (innings, over) for clean end-of-over banners
  const overTotals = new Map<string, number>();
  for (const b of balls) {
    const key = `${b.innings}-${b.over}`;
    overTotals.set(key, (overTotals.get(key) ?? 0) + b.runs);
  }

  return (
    <div>
      {summaries.map((sum) => (
        <div className="highlights-strip" key={`${sum.innings}-${sum.createdAt}`}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, marginBottom: 6 }}>
            <Sparkles size={15} color="var(--brand)" aria-hidden="true" />
            <span>
              Innings {sum.innings} Summary — {sum.battingTeam} {sum.score}
            </span>
          </div>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: '0.86rem', lineHeight: 1.55 }}>
            {sum.highlights.map((h, i) => (
              <li key={i}>{h}</li>
            ))}
          </ul>
        </div>
      ))}

      {ordered.length === 0 ? (
        <p style={{ color: 'var(--text-muted)', textAlign: 'center', margin: '24px 0' }}>
          No deliveries recorded yet. Waiting for the first ball...
        </p>
      ) : (
        <>
          <div aria-label="Ball-by-ball commentary feed">
            {visible.map((ball) => {
              const label = ball.isWicket
                ? 'W'
                : ball.extraType
                  ? `${ball.runs}${ball.extraType}`
                  : String(ball.runs);

              const dotClass = ball.isWicket
                ? 'wicket'
                : ball.batterRuns === 6
                  ? 'six'
                  : ball.batterRuns === 4
                    ? 'four'
                    : ball.extraType
                      ? 'extra'
                      : 'light-bg';

              const rowAccent = ball.isWicket
                ? 'is-wicket'
                : ball.batterRuns === 6
                  ? 'is-six'
                  : '';

              const showEndOfOver = ball.isLegal && ball.ballInOver === 6;
              const overRuns = overTotals.get(`${ball.innings}-${ball.over}`) ?? 0;

              return (
                <Fragment key={ball.seq}>
                  {showEndOfOver && (
                    <div className="over-divider">
                      <span>
                        END OF OVER {ball.over} · {overRuns} runs scored
                      </span>
                      <span className="mono">
                        {ball.scoreboard.battingTeam} {ball.scoreboard.runs}/{ball.scoreboard.wickets}
                      </span>
                    </div>
                  )}
                  <article className={`comm-row ${rowAccent}`} title={`Ball #${ball.seq}`}>
                    <div className="comm-left">
                      <span className={`ball-dot mono ${dotClass}`}>{label}</span>
                      <span className="over-tag mono">
                        {ball.innings === 2 ? '2nd' : '1st'} · {ball.overLabel}
                      </span>
                    </div>
                    <div>
                      <div className="comm-meta">
                        <strong>{ball.bowler}</strong> to <strong>{ball.batter}</strong>
                      </div>
                      <div className="comm-text">{ball.commentary}</div>
                    </div>
                  </article>
                </Fragment>
              );
            })}
          </div>

          {hiddenCount > 0 && (
            <div style={{ display: 'flex', justifyContent: 'center', marginTop: 16 }}>
              <button
                type="button"
                className="pill-btn"
                onClick={() => setShowAll((v) => !v)}
              >
                {showAll ? (
                  <>
                    <ChevronUp size={15} aria-hidden="true" />
                    <span>Show Latest {DEFAULT_VISIBLE} Balls</span>
                  </>
                ) : (
                  <>
                    <ChevronDown size={15} aria-hidden="true" />
                    <span>Load {hiddenCount} Earlier Deliveries</span>
                  </>
                )}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
