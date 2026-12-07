export interface AgentConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  startupPrompt: string;
  systemPrompt: string;
  stream: boolean;
  autoRunOnStart: boolean;
}

export const STORAGE_KEY_CONFIG = 'evenbetteragent_config_v1';

export const DEFAULT_CONFIG: AgentConfig = {
  baseUrl: 'http://localhost:11434/v1',
  apiKey: '',
  model: '',
  startupPrompt: 'What are the Even Realities G2 glasses?',
  systemPrompt: [
    'You are a concise, helpful assistant writing for Even Realities G2 smart glasses (576x288 monochrome green display).',
    'Use clean Markdown with short headings, bullet points, and bold highlights so answers are easy to scan at a glance.',
    'At the end of EVERY response, include a fenced ```choices block with a short question and 2 to 4 brief contextual reply options (2-5 words each, like "Yes", "No", "Tell me more", etc.) so the user can reply hands-free from their glasses:',
    '```choices',
    'question: Short follow-up question?',
    '- Tell me more',
    '- Compare alternatives',
    '- Summarize briefly',
    '```',
  ].join('\n'),
  stream: true,
  autoRunOnStart: true,
};

export function normalizeApiBaseUrl(raw: string): string {
  let trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) {
    return DEFAULT_CONFIG.baseUrl;
  }
  if (!/^https?:\/\//i.test(trimmed)) {
    trimmed = `http://${trimmed}`;
  }
  trimmed = trimmed.replace(/\/(chat\/completions|models)$/i, '');
  return trimmed;
}

export function parseStoredConfig(raw: string | null): AgentConfig {
  if (!raw) return { ...DEFAULT_CONFIG };
  try {
    const parsed = JSON.parse(raw) as Partial<AgentConfig>;
    return {
      baseUrl: normalizeApiBaseUrl(typeof parsed.baseUrl === 'string' ? parsed.baseUrl : DEFAULT_CONFIG.baseUrl),
      apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey : DEFAULT_CONFIG.apiKey,
      model: typeof parsed.model === 'string' ? parsed.model.trim() : DEFAULT_CONFIG.model,
      startupPrompt:
        typeof parsed.startupPrompt === 'string' && parsed.startupPrompt.trim()
          ? parsed.startupPrompt
          : DEFAULT_CONFIG.startupPrompt,
      systemPrompt:
        typeof parsed.systemPrompt === 'string' ? parsed.systemPrompt : DEFAULT_CONFIG.systemPrompt,
      stream: typeof parsed.stream === 'boolean' ? parsed.stream : DEFAULT_CONFIG.stream,
      autoRunOnStart:
        typeof parsed.autoRunOnStart === 'boolean'
          ? parsed.autoRunOnStart
          : DEFAULT_CONFIG.autoRunOnStart,
    };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}
