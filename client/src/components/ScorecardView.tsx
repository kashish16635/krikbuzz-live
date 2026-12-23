import type { InningsCard, MatchSummary } from '../types/match';

interface ScorecardViewProps {
  match: MatchSummary | null;
}

function InningsTable({ card, label }: { card: InningsCard; label: string }) {
  return (
    <div style={{ marginBottom: 18 }}>
      <h3 style={{ margin: '0 0 8px', fontSize: '0.95rem', color: 'var(--emerald)' }}>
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
                <td>
                  <strong>{b.runs}</strong>
                </td>
                <td>{b.balls}</td>
                <td>{b.fours}</td>
                <td>{b.sixes}</td>
                <td>{b.strikeRate}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', margin: '8px 0 12px' }}>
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
                <td>{bw.overs}</td>
                <td>{bw.runs}</td>
                <td>
                  <strong>{bw.wickets}</strong>
                </td>
                <td>{bw.economy}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function ScorecardView({ match }: ScorecardViewProps) {
  if (!match) {
    return (
      <div className="card">
        <div className="skeleton" />
      </div>
    );
  }

  return (
    <div className="card">
      <InningsTable card={match.fullCard.innings1} label="1st Innings" />
      {match.fullCard.innings2 && (
        <InningsTable card={match.fullCard.innings2} label="2nd Innings" />
      )}
    </div>
  );
}
