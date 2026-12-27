import { BarChart3 } from 'lucide-react';
import type { BallEvent, InningsCard, MatchSummary } from '../types/match';

interface ScorecardViewProps {
  match: MatchSummary | null;
  balls: BallEvent[];
}

interface OverBar {
  over: number;
  runs: number;
  wickets: number;
}

function buildOverBars(balls: BallEvent[], innings: 1 | 2): OverBar[] {
  const map = new Map<number, OverBar>();
  for (const b of balls) {
    if (b.innings !== innings) continue;
    const prev = map.get(b.over) ?? { over: b.over, runs: 0, wickets: 0 };
    prev.runs += b.runs;
    if (b.isWicket) prev.wickets += 1;
    map.set(b.over, prev);
  }
  return Array.from(map.values()).sort((a, b) => a.over - b.over);
}

function OverManhattanChart({ bars, label }: { bars: OverBar[]; label: string }) {
  if (bars.length === 0) return null;
  const maxRuns = Math.max(12, ...bars.map((b) => b.runs));

  return (
    <div className="over-chart-box">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, fontSize: '0.88rem' }}>
          <BarChart3 size={16} color="var(--brand)" aria-hidden="true" />
          <span>{label} — Over-by-Over Runs</span>
        </div>
        <span style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>
          Red dot = Wicket
        </span>
      </div>

      <svg
        viewBox={`0 0 ${Math.max(320, bars.length * 42 + 24)} 130`}
        style={{ width: '100%', height: 135, display: 'block' }}
        role="img"
        aria-label={`${label} runs per over chart`}
      >
        {bars.map((bar, idx) => {
          const x = 16 + idx * 40;
          const barH = Math.max(6, Math.round((bar.runs / maxRuns) * 78));
          const y = 96 - barH;
          return (
            <g key={bar.over}>
              <rect x={x} y={y} width={24} height={barH} rx={4} fill="var(--brand)" opacity={0.9} />
              <text
                x={x + 12}
                y={y - 5}
                textAnchor="middle"
                fontSize="10"
                fontWeight="700"
                fill="var(--text-main)"
              >
                {bar.runs}
              </text>
              {bar.wickets > 0 && (
                <circle cx={x + 12} cy={Math.max(10, y - 16)} r={4.5} fill="var(--accent-rose)" />
              )}
              <text
                x={x + 12}
                y={114}
                textAnchor="middle"
                fontSize="10"
                fontWeight="600"
                fill="var(--text-muted)"
              >
                Ov {bar.over}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function InningsTable({ card, label }: { card: InningsCard; label: string }) {
  return (
    <div style={{ marginBottom: 22 }}>
      <h3 style={{ margin: '0 0 10px', fontSize: '0.96rem', color: 'var(--brand-dark)' }}>
        {label}: {card.battingTeam} {card.runs}/{card.wickets} ({card.overs} ov)
      </h3>

      <div className="table-wrap">
        <table className="stats-table">
          <thead>
            <tr>
              <th>Batter</th>
              <th>Status</th>
              <th>R</th>
              <th>B</th>
              <th>4s</th>
              <th>6s</th>
              <th>SR</th>
            </tr>
          </thead>
          <tbody>
            {card.batters.map((b) => (
              <tr key={b.name}>
                <td>
                  <strong>{b.name}</strong>
                </td>
                <td style={{ color: 'var(--text-muted)' }}>
                  {b.out ? b.dismissal : 'not out'}
                </td>
                <td className="mono">
                  <strong>{b.runs}</strong>
                </td>
                <td className="mono">{b.balls}</td>
                <td className="mono">{b.fours}</td>
                <td className="mono">{b.sixes}</td>
                <td className="mono">{b.strikeRate}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', margin: '8px 0 14px' }}>
        Extras: {card.extras.total} (wd {card.extras.wides}, nb {card.extras.noBalls}, b{' '}
        {card.extras.byes}, lb {card.extras.legByes})
      </div>

      <div className="table-wrap">
        <table className="stats-table">
          <thead>
            <tr>
              <th>Bowler</th>
              <th>O</th>
              <th>R</th>
              <th>W</th>
              <th>Econ</th>
            </tr>
          </thead>
          <tbody>
            {card.bowlers.map((bw) => (
              <tr key={bw.name}>
                <td>
                  <strong>{bw.name}</strong>
                </td>
                <td className="mono">{bw.overs}</td>
                <td className="mono">{bw.runs}</td>
                <td className="mono">
                  <strong>{bw.wickets}</strong>
                </td>
                <td className="mono">{bw.economy}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function ScorecardView({ match, balls }: ScorecardViewProps) {
  if (!match) {
    return <div className="skeleton" />;
  }

  const innings1Bars = buildOverBars(balls, 1);
  const innings2Bars = buildOverBars(balls, 2);

  return (
    <div>
      <OverManhattanChart
        bars={match.innings === 2 && innings2Bars.length > 0 ? innings2Bars : innings1Bars}
        label={
          match.innings === 2 && innings2Bars.length > 0
            ? `2nd Innings (${match.battingTeam})`
            : `1st Innings (${match.fullCard.innings1.battingTeam})`
        }
      />
      <InningsTable card={match.fullCard.innings1} label="1st Innings" />
      {match.fullCard.innings2 && (
        <InningsTable card={match.fullCard.innings2} label="2nd Innings" />
      )}
    </div>
  );
}
