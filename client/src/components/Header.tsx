import { Bell, LogIn, Moon, ShieldCheck, Sun, User, WifiOff } from 'lucide-react';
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
  onOpenAccount(): void;
  pushEnabled: boolean;
  onEnablePush(): void;
  theme: 'light' | 'dark';
  onToggleTheme(): void;
}

export function Header({
  matches,
  selectedMatchId,
  onSelectMatch,
  wsStatus,
  lastSeq,
  user,
  onOpenAuth,
  onOpenAccount,
  pushEnabled,
  onEnablePush,
  theme,
  onToggleTheme,
}: HeaderProps) {
  const statusClass =
    wsStatus === 'connected'
      ? 'status-connected'
      : wsStatus === 'offline'
        ? 'status-offline'
        : 'status-reconnecting';

  const statusLabel =
    wsStatus === 'connected'
      ? 'LIVE'
      : wsStatus === 'offline'
        ? 'OFFLINE'
        : 'RECONNECTING';

  return (
    <header className="site-nav">
      <div className="nav-inner">
        <div className="brand-row">
          <div className="brand-mark">
            <span className="brand-dot" aria-hidden="true" />
            <h1 className="brand-title">
              Krikbuzz<span>Live</span>
            </h1>
          </div>
          <div
            className={`status-pill ${statusClass}`}
            aria-live="polite"
            title={`Stream sync #${lastSeq}`}
          >
            {wsStatus === 'offline' ? (
              <WifiOff size={11} aria-hidden="true" />
            ) : (
              <span className="pulse-dot" aria-hidden="true" />
            )}
            <span>{statusLabel}</span>
          </div>
        </div>

        <div className="nav-controls">
          <label htmlFor="match-selector" className="sr-only">
            Select match
          </label>
          <select
            id="match-selector"
            className="nav-select"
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
            className="nav-btn"
            onClick={onToggleTheme}
            aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} theme`}
            title="Toggle theme"
          >
            {theme === 'light' ? <Moon size={14} aria-hidden="true" /> : <Sun size={14} aria-hidden="true" />}
          </button>

          <button
            type="button"
            className={`nav-btn ${pushEnabled ? 'nav-btn-accent' : ''}`}
            onClick={onEnablePush}
            aria-label={pushEnabled ? 'Wicket alerts enabled' : 'Enable wicket push notifications'}
          >
            <Bell size={14} aria-hidden="true" />
            <span>{pushEnabled ? 'Alerts On' : 'Wicket Alerts'}</span>
          </button>

          {user ? (
            <button
              type="button"
              className="nav-btn"
              onClick={onOpenAccount}
              aria-label={`Account options for ${user.name}`}
            >
              {user.role === 'admin' ? (
                <ShieldCheck size={14} aria-hidden="true" />
              ) : (
                <User size={14} aria-hidden="true" />
              )}
              <span>{user.name}</span>
            </button>
          ) : (
            <button type="button" className="nav-btn nav-btn-accent" onClick={onOpenAuth}>
              <LogIn size={14} aria-hidden="true" />
              <span>Sign In</span>
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
