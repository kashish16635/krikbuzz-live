import { Bell, LogIn, LogOut, ShieldCheck, WifiOff } from 'lucide-react';
import type { WsConnectionStatus } from '../lib/wsClient';
import type { AuthUser, MatchSummary } from '../types/match';

interface HeaderProps {
  matches: MatchSummary[];
  selectedMatchId: string;
  onSelectMatch(id: string): void;
  wsStatus: WsConnectionStatus;
  lastSeq: number;
  user: AuthUser | null;
  onOpenAuth(): void;
  onLogout(): void;
  pushEnabled: boolean;
  onEnablePush(): void;
}

export function Header({
  matches,
  selectedMatchId,
  onSelectMatch,
  wsStatus,
  lastSeq,
  user,
  onOpenAuth,
  onLogout,
  pushEnabled,
  onEnablePush,
}: HeaderProps) {
  const statusClass =
    wsStatus === 'connected'
      ? 'status-connected'
      : wsStatus === 'offline'
        ? 'status-offline'
        : 'status-reconnecting';

  const statusLabel =
    wsStatus === 'connected'
      ? `LIVE · #${lastSeq}`
      : wsStatus === 'offline'
        ? 'OFFLINE'
        : 'RECONNECTING';

  return (
    <header className="top-header">
      <div className="brand-row">
        <div className="brand-badge" aria-hidden="true">
          KB
        </div>
        <div>
          <h1 className="brand-title">Krikbuzz Live</h1>
          <div className={`status-pill ${statusClass}`} aria-live="polite">
            {wsStatus === 'offline' ? (
              <WifiOff size={12} aria-hidden="true" />
            ) : (
              <span className="pulse-dot" aria-hidden="true" />
            )}
            <span>{statusLabel}</span>
          </div>
        </div>
      </div>

      <div className="header-actions">
        <label htmlFor="match-selector" className="sr-only">
          Select match
        </label>
        <select
          id="match-selector"
          className="match-select"
          value={selectedMatchId}
          onChange={(e) => onSelectMatch(e.target.value)}
        >
          {matches.map((m) => (
            <option key={m.id} value={m.id}>
              {m.team1} vs {m.team2} ({m.id})
            </option>
          ))}
        </select>

        <button
          type="button"
          className={`pill-btn ${pushEnabled ? 'pill-btn-primary' : ''}`}
          onClick={onEnablePush}
          aria-label={pushEnabled ? 'Wicket alerts enabled' : 'Enable wicket push notifications'}
          title="Wicket push notifications"
        >
          <Bell size={14} aria-hidden="true" />
          <span>{pushEnabled ? 'Alerts On' : 'Wicket Alerts'}</span>
        </button>

        {user ? (
          <button
            type="button"
            className="pill-btn"
            onClick={onLogout}
            aria-label={`Log out ${user.name}`}
          >
            {user.role === 'admin' && <ShieldCheck size={14} aria-hidden="true" />}
            <span>{user.name}</span>
            <LogOut size={14} aria-hidden="true" />
          </button>
        ) : (
          <button
            type="button"
            className="pill-btn pill-btn-primary"
            onClick={onOpenAuth}
          >
            <LogIn size={14} aria-hidden="true" />
            <span>Sign In</span>
          </button>
        )}
      </div>
    </header>
  );
}
