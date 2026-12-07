import type { AgentConfig } from './config.ts';

export type ChatRole = 'system' | 'user' | 'assistant';

export interface ChatMessage {
  role: ChatRole;
  content: string;
}

interface OpenAIModelsResponse {
  data?: Array<{ id?: string }>;
  models?: Array<{ id?: string; name?: string }>;
}

interface OpenAIChatChunk {
  choices?: Array<{
    delta?: { content?: string | null };
    message?: { content?: string | null };
    finish_reason?: string | null;
  }>;
  error?: { message?: string };
}

function buildHeaders(apiKey: string, includeJsonContentType = false): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (includeJsonContentType) {
    headers['Content-Type'] = 'application/json';
  }
  const token = apiKey.trim();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

async function readErrorMessage(res: Response): Promise<string> {
  const fallback = `HTTP ${res.status} ${res.statusText}`.trim();
  try {
    const text = await res.text();
    if (!text) return fallback;
    try {
      const json = JSON.parse(text) as { error?: { message?: string } | string; message?: string };
      if (typeof json.error === 'string' && json.error) return json.error;
      if (typeof json.error === 'object' && json.error?.message) return json.error.message;
      if (json.message) return json.message;
    } catch {
      return text.slice(0, 200);
    }
  } catch {
    // Ignore body read failures
  }
  return fallback;
}

export async function fetchModels(
  baseUrl: string,
  apiKey: string,
  signal?: AbortSignal,
): Promise<string[]> {
  const url = `${baseUrl.replace(/\/+$/, '')}/models`;
  const res = await fetch(url, {
    method: 'GET',
    headers: buildHeaders(apiKey, false),
    signal,
    cache: 'no-store',
  });

  if (!res.ok) {
    throw new Error(await readErrorMessage(res));
  }

  const data = (await res.json()) as OpenAIModelsResponse;
  const ids = new Set<string>();
  for (const item of data.data ?? []) {
    if (typeof item.id === 'string' && item.id.trim()) {
      ids.add(item.id.trim());
    }
  }
  for (const item of data.models ?? []) {
    const id = item.id ?? item.name;
    if (typeof id === 'string' && id.trim()) {
      ids.add(id.trim());
    }
  }

  return Array.from(ids).sort((a, b) => a.localeCompare(b));
}

export interface ChatCompletionOptions {
  onUpdate?: (accumulatedMarkdown: string) => void;
  signal?: AbortSignal;
}

export async function runChatCompletion(
  config: AgentConfig,
  messages: ChatMessage[],
  options: ChatCompletionOptions = {},
): Promise<string> {
  const model = config.model.trim();
  if (!model) {
    throw new Error('No model selected. Click "Load Models" or enter a model name in Settings.');
  }

  const url = `${config.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  const res = await fetch(url, {
    method: 'POST',
    headers: buildHeaders(config.apiKey, true),
    body: JSON.stringify({
      model,
      messages,
      stream: config.stream,
    }),
    signal: options.signal,
  });

  if (!res.ok) {
    throw new Error(await readErrorMessage(res));
  }

  const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
  if (!config.stream || !contentType.includes('text/event-stream') || !res.body) {
    const json = (await res.json()) as OpenAIChatChunk;
    if (json.error?.message) {
      throw new Error(json.error.message);
    }
    const content = json.choices?.[0]?.message?.content ?? '';
    options.onUpdate?.(content);
    return content;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let accumulated = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let nlIdx = buffer.indexOf('\n');
    while (nlIdx !== -1) {
      const rawLine = buffer.slice(0, nlIdx).trim();
      buffer = buffer.slice(nlIdx + 1);

      if (rawLine.startsWith('data:')) {
        const payload = rawLine.slice(5).trim();
        if (payload === '[DONE]') {
          return accumulated;
        }
        if (payload) {
          try {
            const parsed = JSON.parse(payload) as OpenAIChatChunk;
            if (parsed.error?.message) {
              throw new Error(parsed.error.message);
            }
            const delta = parsed.choices?.[0]?.delta?.content;
            if (typeof delta === 'string' && delta.length > 0) {
              accumulated += delta;
              options.onUpdate?.(accumulated);
            }
          } catch (err) {
            if (err instanceof SyntaxError) {
              // Ignore partial or non-JSON SSE keepalive lines
            } else {
              throw err;
            }
          }
        }
      }

      nlIdx = buffer.indexOf('\n');
    }
  }

  return accumulated;
}
