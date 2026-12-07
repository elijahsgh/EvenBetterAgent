export interface ParsedAgentResponse {
  /** Clean Markdown with any choices block (or in-progress trailing fence) stripped. */
  displayMarkdown: string;
  /** Optional short prompt/question shown in the Choices list header. */
  question: string;
  /** Deduplicated contextual quick-reply labels suggested by the LLM. */
  choices: string[];
  /** True while the LLM is mid-stream inside an unclosed choices block. */
  streamingChoices: boolean;
}

const MAX_CHOICES = 6;
const FENCE_OPEN_RE = /(?:^|\n)[ \t]*```[ \t]*(?:choices?|options|replies)[ \t]*(?:\n|$)/i;
const PARTIAL_TRAILING_FENCE_RE = /\n[ \t]*`{1,3}[ \t]*(?:c(?:h(?:o(?:i(?:c(?:e(?:s)?)?)?)?)?)?|o(?:p(?:t(?:i(?:o(?:n(?:s)?)?)?)?)?)?|r(?:e(?:p(?:l(?:i(?:e(?:s)?)?)?)?)?)?)?[ \t]*$/i;

function cleanChoiceText(raw: string): string {
  return raw
    .trim()
    .replace(/^(?:[-*•]+|\d+[.)])\s*/, '')
    .replace(/^["'`]+|["'`]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseChoicesBlockBody(body: string): { question: string; choices: string[] } {
  const trimmed = body.trim();
  if (!trimmed) return { question: '', choices: [] };

  // Support JSON array or { question, choices } object if a model emits JSON inside ```choices
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as
        | string[]
        | { question?: unknown; prompt?: unknown; choices?: unknown; options?: unknown };
      if (Array.isArray(parsed)) {
        return {
          question: '',
          choices: dedupeChoices(parsed.filter((v): v is string => typeof v === 'string')),
        };
      }
      if (parsed && typeof parsed === 'object') {
        const q =
          typeof parsed.question === 'string'
            ? parsed.question.trim()
            : typeof parsed.prompt === 'string'
              ? parsed.prompt.trim()
              : '';
        const list = Array.isArray(parsed.choices)
          ? parsed.choices
          : Array.isArray(parsed.options)
            ? parsed.options
            : [];
        return {
          question: q,
          choices: dedupeChoices(list.filter((v): v is string => typeof v === 'string')),
        };
      }
    } catch {
      // Fall through to line-based parser
    }
  }

  let question = '';
  const rawChoices: string[] = [];

  for (const rawLine of trimmed.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;

    const qMatch = line.match(/^(?:question|prompt|q)\s*:\s*(.+)$/i);
    if (qMatch) {
      question = qMatch[1].trim().replace(/^["']|["']$/g, '');
      continue;
    }

    const cleaned = cleanChoiceText(line);
    if (cleaned) {
      rawChoices.push(cleaned);
    }
  }

  return {
    question,
    choices: dedupeChoices(rawChoices),
  };
}

function dedupeChoices(items: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const cleaned = cleanChoiceText(raw);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
    if (out.length >= MAX_CHOICES) break;
  }
  return out;
}

/**
 * Extract an optional ```choices block from an LLM Markdown response.
 *
 * Safe to call repeatedly during SSE streaming:
 * - While `isFinal` is false, hides any in-progress ```choices block (or partial trailing fence)
 *   so raw block syntax never flashes on the glasses.
 * - When the block is closed (or `isFinal` is true), extracts `question` and `choices`.
 */
export function parseAgentResponse(rawText: string, isFinal: boolean): ParsedAgentResponse {
  const normalized = rawText.replace(/\r\n/g, '\n');
  const openMatch = FENCE_OPEN_RE.exec(normalized);

  if (!openMatch) {
    if (!isFinal) {
      const partialMatch = PARTIAL_TRAILING_FENCE_RE.exec(normalized);
      if (partialMatch) {
        return {
          displayMarkdown: normalized.slice(0, partialMatch.index).trimEnd(),
          question: '',
          choices: [],
          streamingChoices: true,
        };
      }
    }
    return {
      displayMarkdown: normalized.trim(),
      question: '',
      choices: [],
      streamingChoices: false,
    };
  }

  const beforeFence = normalized.slice(0, openMatch.index).trimEnd();
  const afterOpenIdx = openMatch.index + openMatch[0].length;
  const remainder = normalized.slice(afterOpenIdx);

  const closeMatch = /(?:^|\n)[ \t]*```[ \t]*(?:\n|$)/.exec(remainder);
  if (!closeMatch) {
    if (!isFinal) {
      return {
        displayMarkdown: beforeFence,
        question: '',
        choices: [],
        streamingChoices: true,
      };
    }
    const { question, choices } = parseChoicesBlockBody(remainder);
    return {
      displayMarkdown: beforeFence,
      question,
      choices,
      streamingChoices: false,
    };
  }

  const blockBody = remainder.slice(0, closeMatch.index);
  const afterClose = remainder.slice(closeMatch.index + closeMatch[0].length).trim();
  const displayMarkdown = [beforeFence, afterClose].filter(Boolean).join('\n\n').trim();
  const { question, choices } = parseChoicesBlockBody(blockBody);

  return {
    displayMarkdown,
    question,
    choices,
    streamingChoices: false,
  };
}

/** Truncate a choice label so its UTF-8 encoding fits safely inside G2 menu item limits (<= 32 bytes). */
export function formatMenuChoiceLabel(label: string, maxBytes = 28): string {
  const encoder = new TextEncoder();
  if (encoder.encode(label).length <= maxBytes) {
    return label;
  }
  const suffix = '...';
  const budget = Math.max(0, maxBytes - suffix.length);
  let out = '';
  for (const ch of label) {
    if (encoder.encode(out + ch).length > budget) break;
    out += ch;
  }
  return `${out.trimEnd()}${suffix}`;
}
