import {
  Activity,
  Bot,
  ClipboardList,
  MessageSquare,
  Trophy,
  WifiOff,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { AdminPanel } from './components/AdminPanel';
import { AskMatch } from './components/AskMatch';
import { AccountModal, AuthModal } from './components/AuthModal';
import { CommentaryFeed } from './components/CommentaryFeed';
import { FanChat } from './components/FanChat';
import { Header } from './components/Header';
import { PredictionsPanel } from './components/PredictionsPanel';
import { ScorecardView } from './components/ScorecardView';
import { Scoreboard } from './components/Scoreboard';
import {
  api,
  clearAuthSession,
  getStoredToken,
  getStoredUser,
  loadOfflineSnapshot,
  saveOfflineSnapshot,
} from './lib/api';
import { enableWicketAlerts, triggerInAppWicketNotification } from './lib/push';
import { MatchWsClient, type WsConnectionStatus } from './lib/wsClient';
import type {
  AuthUser,
  BallEvent,
  ChatMessage,
  InningsSummaryItem,
  LeaderboardEntry,
  MatchSummary,
  PredictionRecord,
  ScoreboardSnapshot,
} from './types/match';

type LeftTabId = 'feed' | 'scorecard';
type RightTabId = 'ask' | 'predict' | 'chat';

const LEFT_TABS: Array<{ id: LeftTabId; label: string; icon: typeof Activity }> = [
  { id: 'feed', label: 'Commentary', icon: Activity },
  { id: 'scorecard', label: 'Scorecard & Over Graph', icon: ClipboardList },
];

const RIGHT_TABS: Array<{ id: RightTabId; label: string; icon: typeof Bot }> = [
  { id: 'ask', label: 'Ask AI', icon: Bot },
  { id: 'predict', label: 'Over Predict', icon: Trophy },
  { id: 'chat', label: 'Fan Zone', icon: MessageSquare },
];

export default function App() {
  const [matches, setMatches] = useState<MatchSummary[]>([]);
  const [selectedMatchId, setSelectedMatchId] = useState<string>('demo');
  const [activeMatch, setActiveMatch] = useState<MatchSummary | null>(null);
  const [scoreboard, setScoreboard] = useState<ScoreboardSnapshot | null>(null);
  const [balls, setBalls] = useState<BallEvent[]>([]);
  const [summaries, setSummaries] = useState<InningsSummaryItem[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [myPredictions, setMyPredictions] = useState<PredictionRecord[]>([]);

  const [leftTab, setLeftTab] = useState<LeftTabId>('feed');
  const [rightTab, setRightTab] = useState<RightTabId>('ask');
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      return localStorage.getItem('krikbuzz_theme') === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });

  const [wsStatus, setWsStatus] = useState<WsConnectionStatus>('connecting');
  const [isOffline, setIsOffline] = useState<boolean>(!navigator.onLine);
  const [loading, setLoading] = useState<boolean>(true);
  const [feedError, setFeedError] = useState<string | null>(null);

  const [user, setUser] = useState<AuthUser | null>(() => getStoredUser());
  const [authOpen, setAuthOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [pushEnabled, setPushEnabled] = useState(
    typeof Notification !== 'undefined' && Notification.permission === 'granted'
  );
  const pushEnabledRef = useRef(pushEnabled);
  useEffect(() => {
    pushEnabledRef.current = pushEnabled;
  }, [pushEnabled]);
  const [pushToast, setPushToast] = useState<string | null>(null);

  const wsRef = useRef<MatchWsClient | null>(null);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      localStorage.setItem('krikbuzz_theme', theme);
    } catch {
      // Ignore storage error
    }
  }, [theme]);

  const refreshMatchExtras = useCallback(async (matchId: string, currentUser: AuthUser | null) => {
    try {
      const [matchRes, lbRes, chatRes] = await Promise.all([
        api.getMatch(matchId),
        api.getLeaderboard(matchId),
        api.getChat(matchId),
      ]);
      setActiveMatch(matchRes.match);
      setScoreboard(matchRes.match.scoreboard);
      setSummaries(matchRes.match.inningsSummaries ?? []);
      setLeaderboard(lbRes.leaderboard);
      setChatMessages(chatRes.messages);

      if (currentUser) {
        const predRes = await api.getMyPredictions(matchId);
        setMyPredictions(predRes.predictions);
      } else {
        setMyPredictions([]);
      }
    } catch {
      // Handled by initial load / offline fallback
    }
  }, []);

  const hydrateMatch = useCallback(async (matchId: string, currentUser: AuthUser | null) => {
    setLoading(true);
    setFeedError(null);
    try {
      const [matchesRes, ballsRes] = await Promise.all([
        api.getMatches(),
        api.getBalls(matchId, 0),
      ]);
      setMatches(matchesRes.matches);
      const current = matchesRes.matches.find((m) => m.id === matchId) ?? matchesRes.matches[0];
      if (current) {
        setActiveMatch(current);
        setScoreboard(current.scoreboard);
        setSummaries(current.inningsSummaries ?? []);
      }
      setBalls(ballsRes.balls);
      saveOfflineSnapshot(matchId, matchesRes.matches, ballsRes.balls);

      await refreshMatchExtras(matchId, currentUser);

      const maxSeq = ballsRes.balls.reduce((acc, b) => Math.max(acc, b.seq), 0);
      wsRef.current?.disconnect();
      const wsClient = new MatchWsClient(matchId, maxSeq, {
        onStatus: setWsStatus,
        onBall: (ball) => {
          setBalls((prev) => {
            if (prev.some((b) => b.seq === ball.seq)) return prev;
            const sameCycle = prev.filter((b) => b.cycle === ball.cycle);
            const next = [...sameCycle, ball].slice(-250);
            saveOfflineSnapshot(matchId, matchesRes.matches, next);
            return next;
          });
          setScoreboard(ball.scoreboard);

          if (ball.isWicket && pushEnabledRef.current) {
            triggerInAppWicketNotification({
              team: ball.scoreboard.battingTeam,
              runs: ball.scoreboard.runs,
              wickets: ball.scoreboard.wickets,
              batter: ball.batter,
              bowler: ball.bowler,
              wicketType: ball.wicketType,
              overLabel: ball.overLabel,
            });
          }

          if (ball.ballInOver === 6 || ball.isWicket || ball.seq % 3 === 0) {
            void refreshMatchExtras(matchId, getStoredUser());
          }
        },
        onCommentary: (patch) => {
          setBalls((prev) =>
            prev.map((b) => (b.seq === patch.seq ? { ...b, commentary: patch.commentary } : b))
          );
        },
        onChat: (msg) => {
          setChatMessages((prev) =>
            prev.some((m) => m.id === msg.id) ? prev : [...prev.slice(-79), msg]
          );
        },
        onLeaderboard: (lb) => {
          setLeaderboard(lb);
          if (getStoredUser()) {
            void api.getMyPredictions(matchId).then((r) => setMyPredictions(r.predictions)).catch(() => {});
          }
        },
        onInningsSummary: (sum) => {
          setSummaries((prev) =>
            [...prev.filter((x) => x.innings !== sum.innings), sum].sort((a, b) => a.innings - b.innings)
          );
        },
        onMatchReset: () => {
          setSummaries([]);
          setMyPredictions([]);
          void refreshMatchExtras(matchId, getStoredUser());
        },
      });
      wsClient.connect();
      wsRef.current = wsClient;
    } catch {
      const cached = loadOfflineSnapshot(matchId);
      if (cached.matches.length > 0) {
        setMatches(cached.matches);
        const m = cached.matches.find((x) => x.id === matchId) ?? cached.matches[0];
        if (m) {
          setActiveMatch(m);
          setScoreboard(m.scoreboard);
        }
        setBalls(cached.balls);
        setWsStatus('offline');
      } else {
        setFeedError('Unable to load live match data. Please check your connection and retry.');
      }
    } finally {
      setLoading(false);
    }
  }, [refreshMatchExtras]);

  useEffect(() => {
    const token = getStoredToken();
    if (token) {
      api
        .me()
        .then((r) => setUser(r.user))
        .catch(() => {
          clearAuthSession();
          setUser(null);
        });
    }
  }, []);

  useEffect(() => {
    void hydrateMatch(selectedMatchId, user);
    return () => {
      wsRef.current?.disconnect();
    };
  }, [selectedMatchId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onOnline = () => setIsOffline(false);
    const onOffline = () => {
      setIsOffline(true);
      setWsStatus('offline');
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  async function handleEnablePush() {
    try {
      const res = await enableWicketAlerts(selectedMatchId);
      setPushEnabled(res.enabled);
      setPushToast(`Wicket alerts enabled (${res.mode}).`);
      window.setTimeout(() => setPushToast(null), 3500);
    } catch (err) {
      setPushToast(err instanceof Error ? err.message : 'Could not enable alerts.');
      window.setTimeout(() => setPushToast(null), 3500);
    }
  }

  function handleLeftKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const idx = LEFT_TABS.findIndex((t) => t.id === leftTab);
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      const next = (idx + (e.key === 'ArrowRight' ? 1 : -1) + LEFT_TABS.length) % LEFT_TABS.length;
      setLeftTab(LEFT_TABS[next].id);
    }
  }

  function handleRightKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const idx = RIGHT_TABS.findIndex((t) => t.id === rightTab);
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      const next = (idx + (e.key === 'ArrowRight' ? 1 : -1) + RIGHT_TABS.length) % RIGHT_TABS.length;
      setRightTab(RIGHT_TABS[next].id);
    }
  }

  const latestBall = balls.length > 0 ? balls[balls.length - 1] : null;
  const currentSeq = latestBall?.seq ?? activeMatch?.lastSeq ?? 0;

  return (
    <div>
      <Header
        matches={matches}
        selectedMatchId={selectedMatchId}
        onSelectMatch={setSelectedMatchId}
        wsStatus={wsStatus}
        lastSeq={currentSeq}
        user={user}
        onOpenAuth={() => setAuthOpen(true)}
        onOpenAccount={() => setAccountOpen(true)}
        pushEnabled={pushEnabled}
        onEnablePush={() => void handleEnablePush()}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
      />

      {isOffline && (
        <div className="offline-banner" role="status">
          <WifiOff size={15} aria-hidden="true" />
          <span>Offline mode — showing last synced live scorecard &amp; ball feed.</span>
        </div>
      )}

      <Scoreboard
        scoreboard={scoreboard}
        latestBall={latestBall}
        oversLimit={activeMatch?.oversLimit ?? 10}
        loading={loading}
      />

      {pushToast && (
        <div style={{ maxWidth: 1280, margin: '12px auto 0', padding: '0 20px' }}>
          <div className="alert-success" role="status">
            {pushToast}
          </div>
        </div>
      )}

      {user?.role === 'admin' && <AdminPanel matchId={selectedMatchId} />}

      <main className="workspace">
        <div className="workspace-grid">
          <div>
            <div
              className="underline-tabs"
              role="tablist"
              aria-label="Match commentary and scorecard"
              onKeyDown={handleLeftKeyDown}
            >
              {LEFT_TABS.map((tab) => {
                const Icon = tab.icon;
                const selected = leftTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    id={`tab-${tab.id}`}
                    aria-selected={selected}
                    aria-controls={`panel-${tab.id}`}
                    tabIndex={selected ? 0 : -1}
                    className="utab-btn"
                    onClick={() => setLeftTab(tab.id)}
                  >
                    <Icon size={15} aria-hidden="true" />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>

            <div id={`panel-${leftTab}`} role="tabpanel" aria-labelledby={`tab-${leftTab}`}>
              {leftTab === 'feed' && (
                <CommentaryFeed
                  balls={balls}
                  summaries={summaries}
                  loading={loading}
                  error={feedError}
                  onRetry={() => void hydrateMatch(selectedMatchId, user)}
                />
              )}

              {leftTab === 'scorecard' && <ScorecardView match={activeMatch} balls={balls} />}
            </div>
          </div>

          <aside className="right-column" aria-label="Interactive AI, Predictions and Fan Chat">
            <div
              className="underline-tabs"
              role="tablist"
              aria-label="Interactive fan and AI tools"
              onKeyDown={handleRightKeyDown}
            >
              {RIGHT_TABS.map((tab) => {
                const Icon = tab.icon;
                const selected = rightTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    id={`tab-${tab.id}`}
                    aria-selected={selected}
                    aria-controls={`panel-${tab.id}`}
                    tabIndex={selected ? 0 : -1}
                    className="utab-btn"
                    onClick={() => setRightTab(tab.id)}
                  >
                    <Icon size={15} aria-hidden="true" />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>

            <div id={`panel-${rightTab}`} role="tabpanel" aria-labelledby={`tab-${rightTab}`}>
              {rightTab === 'ask' && <AskMatch matchId={selectedMatchId} />}

              {rightTab === 'predict' && (
                <PredictionsPanel
                  matchId={selectedMatchId}
                  scoreboard={scoreboard}
                  user={user}
                  myPredictions={myPredictions}
                  leaderboard={leaderboard}
                  onPredictionSubmitted={() => void refreshMatchExtras(selectedMatchId, user)}
                  onRequireAuth={() => setAuthOpen(true)}
                />
              )}

              {rightTab === 'chat' && (
                <FanChat
                  matchId={selectedMatchId}
                  messages={chatMessages}
                  user={user}
                  onRequireAuth={() => setAuthOpen(true)}
                  onMessageAccepted={(msg) =>
                    setChatMessages((prev) =>
                      prev.some((m) => m.id === msg.id) ? prev : [...prev.slice(-79), msg]
                    )
                  }
                />
              )}
            </div>
          </aside>
        </div>
      </main>

      <AuthModal
        open={authOpen}
        onClose={() => setAuthOpen(false)}
        onSuccess={(loggedInUser) => {
          setUser(loggedInUser);
          void refreshMatchExtras(selectedMatchId, loggedInUser);
        }}
      />

      <AccountModal
        open={accountOpen}
        user={user}
        onClose={() => setAccountOpen(false)}
        onConfirmLogout={() => {
          clearAuthSession();
          setUser(null);
          setMyPredictions([]);
        }}
      />
    </div>
  );
}
