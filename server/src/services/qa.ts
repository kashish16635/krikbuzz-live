import { buildMatchFactLedger, type MatchFactLedger } from '../cricket/ledger.js';
import type { DbClient } from '../db/client.js';
import type { LlmClient } from './ai.js';

export interface AskMatchResult {
  answer: string;
  grounded: boolean;
  refused: boolean;
  source: 'deterministic' | 'llm-verified' | 'refusal';
}

const OUT_OF_SCOPE_PATTERNS: RegExp[] = [
  /\b(weather|rain|temperature|humidity|forecast|pitch\s+report|ground\s+condition|stadium\s+capacity|ticket\s+price)\b/i,
  /\b(salary|net\s+worth|ipl\s+price|auction|wife|girlfriend|age|birthday|birthplace|career\s+runs|test\s+average|odi\s+average|ranking)\b/i,
  /\b(who\s+will\s+win|predict\s+the\s+winner|prediction\s+for\s+match|future\s+score|next\s+match|tomorrow|odds|betting)\b/i,
  /\b(umpire|referee|coach|captain|toss|playing\s+xi\s+announcement|president|prime\s+minister|capital\s+of|python\s+code|javascript)\b/i,
];

/**
 * Verifies every standalone numeric token in an LLM answer exists in the
 * verified ground-truth ledger so the AI can never invent match statistics.
 */
export function verifyGroundedNumbers(answer: string, allowedNumbers: string[]): boolean {
  const allowed = new Set(allowedNumbers);
  const found = answer.match(/\b\d+(?:\.\d+)?\b/g);
  if (!found) return true;

  for (const num of found) {
    if (allowed.has(num)) continue;
    const stripped = String(Number(num));
    if (allowed.has(stripped)) continue;
    return false;
  }
  return true;
}

function answerDeterministically(question: string, ledger: MatchFactLedger): AskMatchResult | null {
  const q = question.toLowerCase();

  if (OUT_OF_SCOPE_PATTERNS.some((re) => re.test(q))) {
    return {
      answer:
        'I cannot answer that from the stored match data. I can only report verified live facts from deliveries recorded in this match (scores, batters, bowlers, overs, run rates, boundaries, and recent balls).',
      grounded: true,
      refused: true,
      source: 'refusal',
    };
  }

  if (ledger.totalBallsRecorded === 0) {
    return {
      answer: 'No deliveries have been recorded yet in this match, so there are no stats to report yet.',
      grounded: true,
      refused: true,
      source: 'refusal',
    };
  }

  if (/(top\s*scorer|highest\s*scorer|highest\s*run|most\s*runs|leading\s*run)/i.test(q)) {
    if (!ledger.topScorer) {
      return {
        answer: 'No batting runs have been recorded yet in this match.',
        grounded: true,
        refused: true,
        source: 'refusal',
      };
    }
    const s = ledger.topScorer;
    return {
      answer: `The top scorer so far is ${s.name} (${s.team}, Innings ${s.innings}) with ${s.runs} runs off ${s.balls} balls (${s.fours} fours, ${s.sixes} sixes, strike rate ${s.strikeRate}).`,
      grounded: true,
      refused: false,
      source: 'deterministic',
    };
  }

  if (/(top\s*wicket|most\s*wickets|highest\s*wicket|best\s*bowler|leading\s*wicket)/i.test(q)) {
    const b = ledger.topWicketTaker;
    if (!b || b.wickets === 0) {
      return {
        answer: 'No bowler has taken a wicket yet in the recorded match data.',
        grounded: true,
        refused: false,
        source: 'deterministic',
      };
    }
    return {
      answer: `The leading wicket-taker is ${b.name} (${b.team}, Innings ${b.innings}) with ${b.wickets} wicket${b.wickets === 1 ? '' : 's'} for ${b.runs} runs in ${b.overs} overs (economy ${b.economy}).`,
      grounded: true,
      refused: false,
      source: 'deterministic',
    };
  }

  if (/(most\s*sixes|maximum\s*sixes|how\s*many\s*sixes)/i.test(q)) {
    const totalSixes = ledger.inningsSummaries.reduce((sum, s) => sum + s.totalSixes, 0);
    if (!ledger.mostSixes) {
      return {
        answer: `There have been ${totalSixes} sixes hit so far in the recorded match data.`,
        grounded: true,
        refused: false,
        source: 'deterministic',
      };
    }
    return {
      answer: `${totalSixes} sixes have been hit overall. ${ledger.mostSixes.name} leads with ${ledger.mostSixes.sixes} six${ledger.mostSixes.sixes === 1 ? '' : 'es'}.`,
      grounded: true,
      refused: false,
      source: 'deterministic',
    };
  }

  if (/(most\s*fours|how\s*many\s*fours|boundaries)/i.test(q)) {
    const totalFours = ledger.inningsSummaries.reduce((sum, s) => sum + s.totalFours, 0);
    const totalSixes = ledger.inningsSummaries.reduce((sum, s) => sum + s.totalSixes, 0);
    return {
      answer: `There have been ${totalFours} fours and ${totalSixes} sixes recorded so far.${ledger.mostFours ? ` ${ledger.mostFours.name} has the most fours (${ledger.mostFours.fours}).` : ''}`,
      grounded: true,
      refused: false,
      source: 'deterministic',
    };
  }

  if (/(current\s*score|what\s+is\s+the\s+score|score\b|run\s*rate|target|chase|need\s+to\s+win)/i.test(q)) {
    const c = ledger.currentScore;
    const chasePart =
      ledger.target !== null && c.requiredRuns !== null
        ? ` Target is ${ledger.target}; ${c.battingTeam} needs ${c.requiredRuns} more runs${c.requiredRunRate !== null ? ` (required RR ${c.requiredRunRate})` : ''}.`
        : '';
    const resultPart = ledger.resultText ? ` Result: ${ledger.resultText}.` : '';
    return {
      answer: `${c.battingTeam} is ${c.runs}/${c.wickets} in ${c.overs} overs (run rate ${c.runRate}).${chasePart}${resultPart}`,
      grounded: true,
      refused: false,
      source: 'deterministic',
    };
  }

  if (/(partnership|last\s*ball|recent\s*ball)/i.test(q)) {
    const last = ledger.recentBalls[ledger.recentBalls.length - 1];
    const p = ledger.currentScore.partnership;
    return {
      answer: `Current partnership is ${p.runs} runs off ${p.balls} balls. Last delivery (${last.overLabel}): ${last.bowler} to ${last.batter} — ${last.runs} run${last.runs === 1 ? '' : 's'}${last.isWicket ? ' (WICKET)' : ''}.`,
      grounded: true,
      refused: false,
      source: 'deterministic',
    };
  }

  return null;
}

export async function askTheMatch(params: {
  db: DbClient;
  matchId: string;
  question: string;
  llm: LlmClient;
}): Promise<AskMatchResult> {
  const { db, matchId, question, llm } = params;
  const ledger = await buildMatchFactLedger(db, matchId);

  if (!ledger) {
    return {
      answer: `Match "${matchId}" was not found in stored data.`,
      grounded: true,
      refused: true,
      source: 'refusal',
    };
  }

  const deterministic = answerDeterministically(question, ledger);
  if (deterministic) {
    return deterministic;
  }

  if (llm.isLiveLlmConfigured) {
    const ledgerForPrompt = {
      title: ledger.title,
      status: ledger.status,
      activeInnings: ledger.activeInnings,
      target: ledger.target,
      resultText: ledger.resultText,
      currentScore: ledger.currentScore,
      inningsSummaries: ledger.inningsSummaries,
      batters: ledger.batters,
      bowlers: ledger.bowlers,
      topScorer: ledger.topScorer,
      topWicketTaker: ledger.topWicketTaker,
      recentBalls: ledger.recentBalls,
    };

    const raw = await llm.complete({
      system: [
        'You are Krikbuzz AI Match Analyst.',
        'STRICT GROUNDING RULES:',
        '1. Answer ONLY using facts explicitly present in the provided MATCH_LEDGER JSON.',
        '2. NEVER invent, estimate, or extrapolate any statistic, score, player, or event.',
        '3. If the question cannot be answered from MATCH_LEDGER (such as weather, career stats, future winners, pitch report, or anything missing), refuse clearly starting with "I cannot answer that from the stored match data."',
        '4. Keep the response concise (1-3 sentences) and cite exact numbers from MATCH_LEDGER.',
      ].join('\n'),
      user: `MATCH_LEDGER:\n${JSON.stringify(ledgerForPrompt)}\n\nQUESTION: ${question}`,
      maxTokens: 160,
      temperature: 0,
      timeoutMs: 4500,
    });

    if (raw) {
      const normalized = raw.replace(/\s+/g, ' ').trim();
      const refused = /cannot answer|not in the|don't have|do not have|no data|cannot determine/i.test(
        normalized
      );
      if (refused) {
        return {
          answer: normalized,
          grounded: true,
          refused: true,
          source: 'refusal',
        };
      }

      // Post-generation numeric guardrail: reject any hallucinated number!
      if (verifyGroundedNumbers(normalized, ledger.allowedNumbers)) {
        return {
          answer: normalized,
          grounded: true,
          refused: false,
          source: 'llm-verified',
        };
      }
    }
  }

  // Safe fallback if question wasn't matched and LLM unavailable or failed numeric check:
  // check if it mentions a specific player in our ledger!
  const qLower = question.toLowerCase();
  const matchedBatter = ledger.batters.find((b) =>
    qLower.includes(b.name.toLowerCase()) ||
    qLower.includes(b.name.split('.').pop()?.trim().toLowerCase() ?? '')
  );
  if (matchedBatter) {
    return {
      answer: `${matchedBatter.name} (${matchedBatter.team}, Innings ${matchedBatter.innings}) has scored ${matchedBatter.runs} runs off ${matchedBatter.balls} balls (${matchedBatter.fours} fours, ${matchedBatter.sixes} sixes, SR ${matchedBatter.strikeRate})${matchedBatter.out ? `, dismissed (${matchedBatter.dismissal})` : ', not out'}.`,
      grounded: true,
      refused: false,
      source: 'deterministic',
    };
  }

  const matchedBowler = ledger.bowlers.find((b) =>
    qLower.includes(b.name.toLowerCase()) ||
    qLower.includes(b.name.split('.').pop()?.trim().toLowerCase() ?? '')
  );
  if (matchedBowler) {
    return {
      answer: `${matchedBowler.name} (${matchedBowler.team}, Innings ${matchedBowler.innings}) has bowled ${matchedBowler.overs} overs, conceding ${matchedBowler.runs} runs and taking ${matchedBowler.wickets} wicket${matchedBowler.wickets === 1 ? '' : 's'} (economy ${matchedBowler.economy}).`,
      grounded: true,
      refused: false,
      source: 'deterministic',
    };
  }

  return {
    answer:
      'I cannot answer that from the stored match data. Try asking about the current score, top scorer, leading wicket-taker, boundaries, partnership, or a specific player in this match.',
    grounded: true,
    refused: true,
    source: 'refusal',
  };
}
