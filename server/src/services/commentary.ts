import type { EmittedBall } from '../cricket/engine.js';
import type { MatchFactLedger } from '../cricket/ledger.js';
import type { DbClient } from '../db/client.js';
import type { PubSubBus } from '../realtime/pubsub.js';
import type { LlmClient } from './ai.js';

export interface InningsSummaryItem {
  innings: 1 | 2;
  battingTeam: string;
  score: string;
  highlights: [string, string, string];
  generatedBy: 'llm' | 'deterministic';
  createdAt: string;
}

/**
 * Generates a 1-line commentary strictly from the ball data asynchronously so it
 * never blocks the realtime ball fan-out (<1s).
 */
export async function enrichBallCommentaryAsync(params: {
  ball: EmittedBall;
  db: DbClient;
  pubsub: PubSubBus;
  llm: LlmClient;
}): Promise<void> {
  const { ball, db, pubsub, llm } = params;
  if (!llm.isLiveLlmConfigured) {
    return;
  }

  const ballData = {
    overLabel: ball.overLabel,
    innings: ball.innings,
    batter: ball.batter,
    bowler: ball.bowler,
    runs: ball.runs,
    batterRuns: ball.batterRuns,
    extras: ball.extras,
    extraType: ball.extraType,
    isWicket: ball.isWicket,
    wicketType: ball.wicketType,
    teamScore: `${ball.scoreboard.battingTeam} ${ball.scoreboard.runs}/${ball.scoreboard.wickets} (${ball.scoreboard.overs})`,
  };

  const generated = await llm.complete({
    system:
      'You are a concise cricket commentator. Write EXACTLY ONE lively sentence of commentary using ONLY the provided JSON ball data. Never invent any player, shot detail not consistent with runs, or external statistics.',
    user: `Ball JSON: ${JSON.stringify(ballData)}`,
    maxTokens: 70,
    temperature: 0.4,
    timeoutMs: 3500,
  });

  if (!generated) return;

  const oneLine = generated.replace(/\s+/g, ' ').trim();
  if (!oneLine || oneLine.length > 220) return;

  await db.execute(
    'UPDATE balls SET commentary = $1 WHERE match_id = $2 AND seq = $3',
    [oneLine, ball.matchId, ball.seq]
  );

  await pubsub.publish(ball.matchId, {
    type: 'commentary',
    matchId: ball.matchId,
    payload: {
      type: 'commentary',
      matchId: ball.matchId,
      seq: ball.seq,
      commentary: oneLine,
    },
  });
}

function buildDeterministicHighlights(
  ledger: MatchFactLedger,
  innings: 1 | 2
): InningsSummaryItem {
  const summary = ledger.inningsSummaries.find((s) => s.innings === innings);
  const innBatters = ledger.batters
    .filter((b) => b.innings === innings)
    .sort((a, b) => b.runs - a.runs || a.balls - b.balls);
  const innBowlers = ledger.bowlers
    .filter((b) => b.innings === innings)
    .sort((a, b) => b.wickets - a.wickets || a.runs - b.runs);

  const teamScore = summary
    ? `${summary.battingTeam} posted ${summary.runs}/${summary.wickets} in ${summary.overs} overs (RR ${summary.runRate})`
    : `Innings ${innings} concluded`;
  const topBat = innBatters[0]
    ? `Top batter: ${innBatters[0].name} scored ${innBatters[0].runs} off ${innBatters[0].balls} balls (${innBatters[0].fours}x4, ${innBatters[0].sixes}x6)`
    : 'Steady batting effort across the order';
  const topBowl = innBowlers[0]
    ? `Bowling standout: ${innBowlers[0].name} finished with ${innBowlers[0].wickets}/${innBowlers[0].runs} in ${innBowlers[0].overs} overs`
    : `Total boundaries: ${summary?.totalFours ?? 0} fours and ${summary?.totalSixes ?? 0} sixes`;

  return {
    innings,
    battingTeam: summary?.battingTeam ?? ledger.currentScore.battingTeam,
    score: summary ? `${summary.runs}/${summary.wickets} (${summary.overs})` : 'Completed',
    highlights: [teamScore, topBat, topBowl],
    generatedBy: 'deterministic',
    createdAt: new Date().toISOString(),
  };
}

/**
 * G2 Good-to-have: Generates an AI innings summary with 3 grounded highlights
 * whenever an innings completes, persists it, and broadcasts it over WebSocket.
 */
export async function generateInningsSummaryAsync(params: {
  matchId: string;
  innings: 1 | 2;
  ledger: MatchFactLedger;
  db: DbClient;
  pubsub: PubSubBus;
  llm: LlmClient;
}): Promise<InningsSummaryItem> {
  const { matchId, innings, ledger, db, pubsub, llm } = params;
  const fallback = buildDeterministicHighlights(ledger, innings);
  let finalItem: InningsSummaryItem = fallback;

  if (llm.isLiveLlmConfigured) {
    const innSummary = ledger.inningsSummaries.find((s) => s.innings === innings);
    const innBatters = ledger.batters.filter((b) => b.innings === innings);
    const innBowlers = ledger.bowlers.filter((b) => b.innings === innings);

    const raw = await llm.complete({
      system:
        'You summarize a completed cricket innings using ONLY the provided JSON data. Return strictly a JSON object {"highlights":["...","...","..."]} with EXACTLY 3 concise highlight bullets. Never invent any numbers.',
      user: JSON.stringify({ innSummary, batters: innBatters, bowlers: innBowlers }),
      maxTokens: 200,
      temperature: 0.2,
      timeoutMs: 4000,
    });

    if (raw) {
      try {
        const cleaned = raw.replace(/```json|```/g, '').trim();
        const parsed = JSON.parse(cleaned) as { highlights?: unknown };
        if (
          Array.isArray(parsed.highlights) &&
          parsed.highlights.length === 3 &&
          parsed.highlights.every((h) => typeof h === 'string' && h.trim().length > 5)
        ) {
          finalItem = {
            ...fallback,
            highlights: [
              parsed.highlights[0].trim(),
              parsed.highlights[1].trim(),
              parsed.highlights[2].trim(),
            ],
            generatedBy: 'llm',
          };
        }
      } catch {
        // Keep deterministic grounded highlights if JSON parsing fails
      }
    }
  }

  const row = await db.queryOne<{ innings_summaries_json: string }>(
    'SELECT innings_summaries_json FROM matches WHERE id = $1',
    [matchId]
  );
  const existing = row ? (JSON.parse(row.innings_summaries_json) as InningsSummaryItem[]) : [];
  const updated = [...existing.filter((x) => x.innings !== innings), finalItem].sort(
    (a, b) => a.innings - b.innings
  );

  await db.execute(
    'UPDATE matches SET innings_summaries_json = $1 WHERE id = $2',
    [JSON.stringify(updated), matchId]
  );

  await pubsub.publish(matchId, {
    type: 'innings_summary',
    matchId,
    payload: {
      type: 'innings_summary',
      matchId,
      summary: finalItem,
    },
  });

  return finalItem;
}
