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
import { AuthModal } from './components/AuthModal';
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

type TabId = 'feed' | 'scorecard' | 'predict' | 'chat' | 'ask';

const TABS: Array<{ id: TabId; label: string; icon: typeof Activity }> = [
  { id: 'feed', label: 'Live Feed', icon: Activity },
  { id: 'scorecard', label: 'Scorecard', icon: ClipboardList },
  { id: 'predict', label: 'Predict', icon: Trophy },
  { id: 'chat', label: 'Fan Chat', icon: MessageSquare },
  { id: 'ask', label: 'Ask AI', icon: Bot },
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

  const [activeTab, setActiveTab] = useState<TabId>('feed');
  const [wsStatus, setWsStatus] = useState<WsConnectionStatus>('connecting');
  const [isOffline, setIsOffline] = useState<boolean>(!navigator.onLine);
  const [loading, setLoading] = useState<boolean>(true);
  const [feedError, setFeedError] = useState<string | null>(null);

  const [user, setUser] = useState<AuthUser | null>(() => getStoredUser());
  const [authOpen, setAuthOpen] = useState(false);
  const [pushEnabled, setPushEnabled] = useState(
    typeof Notification !== 'undefined' && Notification.permission === 'granted'
  );
  const pushEnabledRef = useRef(pushEnabled);
  useEffect(() => {
    pushEnabledRef.current = pushEnabled;
  }, [pushEnabled]);
  const [pushToast, setPushToast] = useState<string | null>(null);

  const wsRef = useRef<MatchWsClient | null>(null);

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

          // Refresh full scorecard & predictions when an over completes, wicket falls, or every 3 balls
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

  function handleTabKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const idx = TABS.findIndex((t) => t.id === activeTab);
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      setActiveTab(TABS[(idx + 1) % TABS.length].id);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setActiveTab(TABS[(idx - 1 + TABS.length) % TABS.length].id);
    }
  }

  const latestBall = balls.length > 0 ? balls[balls.length - 1] : null;
  const currentSeq = latestBall?.seq ?? activeMatch?.lastSeq ?? 0;

  return (
    <div className="app-shell">
      <Header
        matches={matches}
        selectedMatchId={selectedMatchId}
        onSelectMatch={setSelectedMatchId}
        wsStatus={wsStatus}
        lastSeq={currentSeq}
        user={user}
        onOpenAuth={() => setAuthOpen(true)}
        onLogout={() => {
          clearAuthSession();
          setUser(null);
          setMyPredictions([]);
        }}
        pushEnabled={pushEnabled}
        onEnablePush={() => void handleEnablePush()}
      />

      {isOffline && (
        <div className="offline-banner" role="status">
          <WifiOff size={16} aria-hidden="true" />
          <span>Offline PWA mode — showing last synced live scorecard &amp; ball feed.</span>
        </div>
      )}

      {pushToast && (
        <div className="alert-success" role="status">
          {pushToast}
        </div>
      )}

      {user?.role === 'admin' && <AdminPanel matchId={selectedMatchId} />}

      <main>
        <Scoreboard scoreboard={scoreboard} latestBall={latestBall} loading={loading} />

        <div
          className="tabs-bar"
          role="tablist"
          aria-label="Match sections"
          onKeyDown={handleTabKeyDown}
        >
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                id={`tab-${tab.id}`}
                aria-selected={selected}
                aria-controls={`panel-${tab.id}`}
                tabIndex={selected ? 0 : -1}
                className="tab-btn"
                onClick={() => setActiveTab(tab.id)}
              >
                <Icon size={15} aria-hidden="true" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div id={`panel-${activeTab}`} role="tabpanel" aria-labelledby={`tab-${activeTab}`}>
          {activeTab === 'feed' && (
            <CommentaryFeed
              balls={balls}
              summaries={summaries}
              loading={loading}
              error={feedError}
              onRetry={() => void hydrateMatch(selectedMatchId, user)}
            />
          )}

          {activeTab === 'scorecard' && <ScorecardView match={activeMatch} />}

          {activeTab === 'predict' && (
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

          {activeTab === 'chat' && (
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

          {activeTab === 'ask' && <AskMatch matchId={selectedMatchId} />}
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
    </div>
  );
}
