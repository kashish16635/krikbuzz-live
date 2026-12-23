import { Sparkles } from 'lucide-react';
import type { BallEvent, InningsSummaryItem } from '../types/match';

interface CommentaryFeedProps {
  balls: BallEvent[];
  summaries: InningsSummaryItem[];
  loading: boolean;
  error: string | null;
  onRetry(): void;
}

export function CommentaryFeed({
  balls,
  summaries,
  loading,
  error,
  onRetry,
}: CommentaryFeedProps) {
  if (loading) {
    return (
      <div className="card feed-list" aria-busy="true">
        <div className="skeleton" />
        <div className="skeleton" />
        <div className="skeleton" />
      </div>
    );
  }

  if (error && balls.length === 0) {
    return (
      <div className="card">
        <div className="alert-error">{error}</div>
        <button type="button" className="pill-btn pill-btn-primary" onClick={onRetry}>
          Retry Feed
        </button>
      </div>
    );
  }

  const ordered = [...balls].sort((a, b) => b.seq - a.seq);

  return (
    <div className="card">
      {summaries.map((sum) => (
        <div className="highlights-card" key={`${sum.innings}-${sum.createdAt}`}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, marginBottom: 6 }}>
            <Sparkles size={16} aria-hidden="true" />
            <span>
              Innings {sum.innings} AI Summary — {sum.battingTeam} {sum.score}
            </span>
          </div>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: '0.86rem', lineHeight: 1.5 }}>
            {sum.highlights.map((h, i) => (
              <li key={i}>{h}</li>
            ))}
          </ul>
        </div>
      ))}

      {ordered.length === 0 ? (
        <p style={{ color: 'var(--text-muted)', textAlign: 'center', margin: '18px 0' }}>
          No deliveries recorded yet. Waiting for the first ball...
        </p>
      ) : (
        <div className="feed-list" aria-label="Ball-by-ball commentary feed">
          {ordered.map((ball) => {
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
                    : '';

            return (
              <article className="ball-row" key={ball.seq}>
                <div className="ball-row-badge">
                  <span className={`ball-dot ${dotClass}`}>{label}</span>
                  <span className="over-tag">
                    In{ball.innings} · {ball.overLabel}
                  </span>
                </div>
                <div>
                  <div className="ball-meta">
                    <strong>{ball.bowler}</strong> to <strong>{ball.batter}</strong> · seq #{ball.seq}
                  </div>
                  <div className="ball-commentary">{ball.commentary}</div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
