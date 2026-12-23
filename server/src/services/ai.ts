import type { AppConfig } from '../config.js';

export interface LlmMessage {
  system: string;
  user: string;
  maxTokens?: number;
  temperature?: number;
  timeoutMs?: number;
}

export interface LlmClient {
  readonly providerName: string;
  readonly isLiveLlmConfigured: boolean;
  complete(prompt: LlmMessage): Promise<string | null>;
}

export function createLlmClient(config: AppConfig): LlmClient {
  const provider = config.llmProvider;

  const isLiveLlmConfigured =
    (provider === 'gemini' && Boolean(config.geminiApiKey)) ||
    (provider === 'groq' && Boolean(config.groqApiKey)) ||
    (provider === 'openrouter' && Boolean(config.openRouterApiKey)) ||
    (provider === 'openai' && Boolean(config.openAiApiKey));

  return {
    providerName: isLiveLlmConfigured ? provider : 'fallback',
    isLiveLlmConfigured,
    async complete(prompt: LlmMessage): Promise<string | null> {
      if (!isLiveLlmConfigured) return null;

      const timeoutMs = prompt.timeoutMs ?? 4500;
      const maxTokens = prompt.maxTokens ?? 220;
      const temperature = prompt.temperature ?? 0.2;

      try {
        if (provider === 'gemini' && config.geminiApiKey) {
          const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(config.geminiModel)}:generateContent?key=${encodeURIComponent(config.geminiApiKey)}`;
          const res = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: AbortSignal.timeout(timeoutMs),
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: prompt.system }] },
              contents: [{ role: 'user', parts: [{ text: prompt.user }] }],
              generationConfig: {
                temperature,
                maxOutputTokens: maxTokens,
              },
            }),
          });
          if (!res.ok) return null;
          const json = (await res.json()) as {
            candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
          };
          return json.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || null;
        }

        const openAiCompatible = resolveOpenAiCompatibleEndpoint(config);
        if (!openAiCompatible) return null;

        const res = await fetch(openAiCompatible.url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${openAiCompatible.apiKey}`,
          },
          signal: AbortSignal.timeout(timeoutMs),
          body: JSON.stringify({
            model: openAiCompatible.model,
            temperature,
            max_tokens: maxTokens,
            messages: [
              { role: 'system', content: prompt.system },
              { role: 'user', content: prompt.user },
            ],
          }),
        });
        if (!res.ok) return null;
        const json = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        return json.choices?.[0]?.message?.content?.trim() || null;
      } catch {
        return null;
      }
    },
  };
}

function resolveOpenAiCompatibleEndpoint(
  config: AppConfig
): { url: string; apiKey: string; model: string } | null {
  if (config.llmProvider === 'groq' && config.groqApiKey) {
    return {
      url: 'https://api.groq.com/openai/v1/chat/completions',
      apiKey: config.groqApiKey,
      model: config.groqModel,
    };
  }
  if (config.llmProvider === 'openrouter' && config.openRouterApiKey) {
    return {
      url: 'https://openrouter.ai/api/v1/chat/completions',
      apiKey: config.openRouterApiKey,
      model: config.openRouterModel,
    };
  }
  if (config.llmProvider === 'openai' && config.openAiApiKey) {
    return {
      url: 'https://api.openai.com/v1/chat/completions',
      apiKey: config.openAiApiKey,
      model: config.openAiModel,
    };
  }
  return null;
}
