import type { LlmClient } from './ai.js';

export interface ModerationResult {
  allowed: boolean;
  reason: string | null;
  layer: 'rule' | 'llm' | 'pass';
}

// Curated word/phrase patterns covering English & Romanized Hindi/Hinglish abuse
// plus common leetspeak obfuscations while avoiding false positives on cricket terms.
const ABUSIVE_PATTERNS: RegExp[] = [
  /\b(f+u+c+k+|f+u+k+|f\*+k|fck|sh+i+t+|b+i+t+c+h+|a+s+s+h+o+l+e+|b+a+s+t+a+r+d+|d+i+c+k+h+e+a+d+|c+u+n+t+|w+h+o+r+e+|s+l+u+t+|m+o+t+h+e+r+f+u+c+k+)\b/i,
  /\b(m+a+d+a+r+c+h+o+d+|b+h+e+n+c+h+o+d+|b+c+|m+c+|c+h+u+t+i+y+a+|g+a+n+d+u+|b+h+o+s+d+i+|h+a+r+a+m+i+|l+a+u+d+a+|l+o+d+a+|r+a+n+d+i+)\b/i,
  /\b(k+i+l+l+\s+y+o+u+r+s+e+l+f+|k+y+s+|g+o+\s+d+i+e+|i\s+w+i+l+l+\s+k+i+l+l+\s+y+o+u+)\b/i,
  /\b(idiot|moron|stupid\s+loser|scumbag|trash\s+human|subhuman)\b/i,
];

function normalizeForModeration(text: string): string {
  return text
    .toLowerCase()
    .replace(/[@4]/g, 'a')
    .replace(/[1!|]/g, 'i')
    .replace(/[3]/g, 'e')
    .replace(/[0]/g, 'o')
    .replace(/[$5]/g, 's')
    .replace(/[7]/g, 't')
    .replace(/\s+/g, ' ')
    .trim();
}

export async function moderateChatMessage(
  text: string,
  llm: LlmClient
): Promise<ModerationResult> {
  const normalized = normalizeForModeration(text);

  for (const pattern of ABUSIVE_PATTERNS) {
    if (pattern.test(text) || pattern.test(normalized)) {
      return {
        allowed: false,
        reason: 'Message violates fan chat guidelines (abusive or harassing language detected).',
        layer: 'rule',
      };
    }
  }

  if (llm.isLiveLlmConfigured) {
    const raw = await llm.complete({
      system:
        'You are a strict live sports fan chat moderator. Allow normal sports banter, cheering, and player criticism ("poor shot", "bad bowling"). Block hate speech, slurs, profanity, personal threats, harassment, or sexual abuse. Respond ONLY with JSON: {"allowed":true|false,"reason":"short reason"}.',
      user: `Message: ${JSON.stringify(text)}`,
      maxTokens: 60,
      temperature: 0,
      timeoutMs: 2500,
    });

    if (raw) {
      try {
        const cleaned = raw.replace(/```json|```/g, '').trim();
        const parsed = JSON.parse(cleaned) as { allowed?: boolean; reason?: string };
        if (parsed.allowed === false) {
          return {
            allowed: false,
            reason: parsed.reason || 'Message blocked by AI moderation.',
            layer: 'llm',
          };
        }
      } catch {
        // Ignore unparseable LLM response and allow clean message
      }
    }
  }

  return {
    allowed: true,
    reason: null,
    layer: 'pass',
  };
}
