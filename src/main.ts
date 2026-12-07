import {
  isMenuNameWithinLimit,
  waitForEvenAppBridge,
  type EvenAppBridge,
  type EvenHubEvent,
} from '@evenrealities/even_hub_sdk';
import {
  DEFAULT_READER_MENU_IDS,
  MarkdownReaderView,
  parseGlassesEvent,
  waitForFlutterBridge,
  type MenuItemSpec,
  type ReaderViewState,
} from 'evenmark/glasses';
import { renderBoxesToHtml, renderListToHtml } from 'evenmark/preview';
import { formatMenuChoiceLabel, parseAgentResponse } from './choices.ts';
import {
  DEFAULT_CONFIG,
  STORAGE_KEY_CONFIG,
  normalizeApiBaseUrl,
  parseStoredConfig,
  type AgentConfig,
} from './config.ts';
import { fetchModels, runChatCompletion, type ChatMessage } from './llm.ts';
import './style.css';

const MENU_RERUN = 101;
const MENU_NEW_CHAT = 102;
const MENU_EXIT = 103;
const MENU_OPEN_CHOICES = 104;
const MENU_CHOICE_BASE = 200;
const MAX_DIRECT_MENU_CHOICES = 4;
const STREAM_RENDER_INTERVAL_MS = 180;

const appState = {
  bridge: null as EvenAppBridge | null,
  config: { ...DEFAULT_CONFIG } as AgentConfig,
  availableModels: [] as string[],
  history: [] as ChatMessage[],
  lastPrompt: '',
  generating: false,
  abortController: null as AbortController | null,
  uiMode: 'reader' as 'reader' | 'choices',
  activeQuestion: '',
  activeChoices: [] as string[],
  choicesSelectedIndex: 0,
};

let reader: MarkdownReaderView;

const appRoot = document.querySelector<HTMLDivElement>('#app')!;
appRoot.innerHTML = `
  <div class="app-shell">
    <div class="topbar">
      <div class="brand">
        <span class="brand-mark">A</span>
        <h1>EvenBetterAgent</h1>
      </div>
      <div class="badges">
        <span id="bridge-badge" class="badge">Connecting…</span>
        <span id="llm-badge" class="badge">Idle</span>
      </div>
    </div>

    <section class="card">
      <div class="card-header">
        <span class="card-title">Even G2 Display Mirror (EvenMark 576×288)</span>
        <span id="hud-meta" class="badge">0 B</span>
      </div>
      <div id="glasses-stage" class="glasses-stage">
        <div id="glasses-scale-wrap" class="glasses-scale-wrap">
          <div id="glasses-screen" class="glasses-screen"></div>
        </div>
      </div>

      <div id="choices-bar" class="choices-bar hidden">
        <div id="choices-question" class="choices-question"></div>
        <div id="choices-pills" class="choices-pills"></div>
      </div>

      <div class="control-row">
        <button id="btn-up" type="button">↑ Up</button>
        <button id="btn-down" type="button">↓ Down</button>
        <button id="btn-tap" type="button">● Tap (Page / Pick)</button>
        <button id="btn-choices-toggle" type="button" disabled>💬 Choices List</button>
        <button id="btn-rerun" type="button">⟳ Re-run</button>
        <button id="btn-startup" type="button">▶ Startup Prompt</button>
        <button id="btn-exit" class="danger" type="button">✕ Exit Glasses</button>
      </div>
    </section>

    <section class="card">
      <div class="card-header">
        <span class="card-title">Send Prompt</span>
        <span id="turn-badge" class="badge">0 turns</span>
      </div>
      <form id="prompt-form" class="form-grid">
        <div class="inline-row">
          <input id="input-prompt" type="text" placeholder="Ask the LLM anything…" />
          <button id="btn-send" class="primary" type="submit">Send</button>
          <button id="btn-stop" class="danger" type="button" disabled>Stop</button>
          <button id="btn-reset" type="button">New Chat</button>
        </div>
      </form>
      <p id="prompt-status" class="status-line">Ready.</p>
    </section>

    <section class="card">
      <div class="card-header">
        <span class="card-title">OpenAI-Compatible API Settings</span>
      </div>
      <form id="settings-form" class="form-grid">
        <label class="field">
          API Base URL (OpenAI-compatible, e.g. http://localhost:11434/v1)
          <input id="cfg-base-url" type="url" required placeholder="http://localhost:11434/v1" />
        </label>

        <label class="field">
          API Token (optional — leave blank for local servers)
          <input id="cfg-api-key" type="password" placeholder="Optional Bearer token" autocomplete="off" />
        </label>

        <label class="field">
          Model Name (pick from /models or type manually)
          <div class="inline-row">
            <select id="cfg-model-select">
              <option value="">-- Load models or type below --</option>
            </select>
            <button id="btn-load-models" type="button">Load Models</button>
          </div>
        </label>

        <label class="field">
          Model Override / Manual Entry
          <input id="cfg-model-input" type="text" placeholder="e.g. llama3.2, qwen2.5, gpt-4o-mini" />
        </label>

        <label class="field">
          Startup Prompt (sent automatically on app launch)
          <input id="cfg-startup-prompt" type="text" />
        </label>

        <label class="field">
          System Prompt
          <textarea id="cfg-system-prompt"></textarea>
        </label>

        <div class="control-row">
          <label class="check">
            <input id="cfg-stream" type="checkbox" />
            Stream responses live (SSE)
          </label>
          <label class="check">
            <input id="cfg-autorun" type="checkbox" />
            Auto-run startup prompt on launch
          </label>
        </div>

        <div class="control-row">
          <button id="btn-save-settings" class="primary" type="submit">Save Settings</button>
          <button id="btn-save-and-run" type="button">Save &amp; Run Startup Prompt</button>
        </div>
      </form>
      <p id="settings-status" class="status-line">Settings persisted locally.</p>
    </section>

    <section class="card">
      <div class="card-header">
        <span class="card-title">Activity Log</span>
      </div>
      <ul id="log" class="log"></ul>
    </section>
  </div>
`;

const bridgeBadgeEl = document.getElementById('bridge-badge')!;
const llmBadgeEl = document.getElementById('llm-badge')!;
const hudMetaEl = document.getElementById('hud-meta')!;
const glassesStageEl = document.getElementById('glasses-stage')!;
const glassesScaleWrapEl = document.getElementById('glasses-scale-wrap')!;
const glassesScreenEl = document.getElementById('glasses-screen')!;
const choicesBarEl = document.getElementById('choices-bar')!;
const choicesQuestionEl = document.getElementById('choices-question')!;
const choicesPillsEl = document.getElementById('choices-pills')!;
const choicesToggleBtnEl = document.getElementById('btn-choices-toggle') as HTMLButtonElement;
const turnBadgeEl = document.getElementById('turn-badge')!;
const promptStatusEl = document.getElementById('prompt-status')!;
const settingsStatusEl = document.getElementById('settings-status')!;
const logEl = document.getElementById('log')!;

const promptFormEl = document.getElementById('prompt-form') as HTMLFormElement;
const promptInputEl = document.getElementById('input-prompt') as HTMLInputElement;
const sendBtnEl = document.getElementById('btn-send') as HTMLButtonElement;
const stopBtnEl = document.getElementById('btn-stop') as HTMLButtonElement;

const settingsFormEl = document.getElementById('settings-form') as HTMLFormElement;
const baseUrlEl = document.getElementById('cfg-base-url') as HTMLInputElement;
const apiKeyEl = document.getElementById('cfg-api-key') as HTMLInputElement;
const modelSelectEl = document.getElementById('cfg-model-select') as HTMLSelectElement;
const modelInputEl = document.getElementById('cfg-model-input') as HTMLInputElement;
const startupPromptEl = document.getElementById('cfg-startup-prompt') as HTMLInputElement;
const systemPromptEl = document.getElementById('cfg-system-prompt') as HTMLTextAreaElement;
const streamEl = document.getElementById('cfg-stream') as HTMLInputElement;
const autorunEl = document.getElementById('cfg-autorun') as HTMLInputElement;

function addLog(msg: string): void {
  const li = document.createElement('li');
  li.textContent = `[${new Date().toLocaleTimeString()}] ${msg}`;
  logEl.prepend(li);
  while (logEl.children.length > 50) {
    logEl.removeChild(logEl.lastChild!);
  }
}

function setStatus(
  el: HTMLElement,
  text: string,
  kind: 'neutral' | 'ok' | 'err' = 'neutral',
): void {
  el.textContent = text;
  el.className = kind === 'neutral' ? 'status-line' : `status-line ${kind}`;
}

function setLlmBadge(text: string, kind: 'neutral' | 'ok' | 'err' = 'neutral'): void {
  llmBadgeEl.textContent = text;
  llmBadgeEl.className = kind === 'neutral' ? 'badge' : `badge ${kind}`;
}

function updateTurnBadge(): void {
  const userTurns = appState.history.filter((m) => m.role === 'user').length;
  turnBadgeEl.textContent = `${userTurns} ${userTurns === 1 ? 'turn' : 'turns'}`;
}

function updateHudScale(): void {
  const availWidth = Math.max(240, glassesStageEl.clientWidth - 20);
  const scale = Math.min(1, availWidth / 576);
  glassesScaleWrapEl.style.width = `${Math.round(576 * scale)}px`;
  glassesScaleWrapEl.style.height = `${Math.round(288 * scale)}px`;
  glassesScreenEl.style.transform = `scale(${scale})`;
}

function getChoiceListItems(): string[] {
  return [...appState.activeChoices, '<- Back to answer'];
}

function getChoiceHeaderText(): string {
  const q = appState.activeQuestion.trim();
  return q ? `Reply: ${q}` : 'Choose a reply';
}

function renderChoicesHudPreview(): void {
  const items = getChoiceListItems();
  const header = getChoiceHeaderText();
  hudMetaEl.textContent = `Choices List (${appState.activeChoices.length})`;
  glassesScreenEl.innerHTML = renderListToHtml(header, items, appState.choicesSelectedIndex);
}

function renderHudPreview(viewState: ReaderViewState): void {
  if (appState.uiMode === 'choices') {
    renderChoicesHudPreview();
    return;
  }
  const screen = viewState.screen;
  hudMetaEl.textContent = `${screen.payloadBytes} B • ${screen.boxes.length} box${screen.boxes.length === 1 ? '' : 'es'}`;
  if (screen.mode === 'reader') {
    glassesScreenEl.innerHTML = renderBoxesToHtml(screen.boxes);
  } else {
    glassesScreenEl.innerHTML = renderListToHtml(
      screen.headerText,
      screen.listItems ?? [],
      screen.listSelectedIndex ?? 0,
    );
  }
}

function renderChoicesBar(): void {
  const hasChoices = appState.activeChoices.length > 0;
  choicesToggleBtnEl.disabled = !hasChoices || appState.generating;
  choicesToggleBtnEl.textContent =
    appState.uiMode === 'choices'
      ? '← Back to Answer'
      : `💬 Choices (${appState.activeChoices.length})`;

  if (!hasChoices) {
    choicesBarEl.classList.add('hidden');
    choicesPillsEl.innerHTML = '';
    return;
  }

  choicesBarEl.classList.remove('hidden');
  choicesQuestionEl.textContent = appState.activeQuestion || 'Suggested replies (also in Glasses Hold-Menu & 2xTap):';
  choicesPillsEl.innerHTML = '';

  for (const choice of appState.activeChoices) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'choice-pill';
    btn.textContent = choice;
    btn.disabled = appState.generating;
    btn.addEventListener('click', () => {
      void selectChoice(choice);
    });
    choicesPillsEl.appendChild(btn);
  }
}

async function enterChoicesMode(): Promise<void> {
  if (appState.activeChoices.length === 0) return;
  appState.uiMode = 'choices';
  appState.choicesSelectedIndex = 0;
  renderChoicesBar();
  renderChoicesHudPreview();
  addLog(`Opened Choices list (${appState.activeChoices.length} options)`);

  await reader.getPusher().pushListPage('choices', {
    headerText: getChoiceHeaderText(),
    listItems: getChoiceListItems(),
    containerName: 'agent_choices',
  });
}

async function exitChoicesMode(resyncReader: boolean): Promise<void> {
  if (appState.uiMode !== 'choices') return;
  appState.uiMode = 'reader';
  reader.resetPusherState();
  renderChoicesBar();
  renderHudPreview(reader.getState());
  if (resyncReader) {
    await reader.sync(true);
  }
}

async function selectChoice(choice: string): Promise<void> {
  addLog(`Selected quick reply: "${choice}"`);
  await exitChoicesMode(false);
  await sendPrompt(choice);
}

function handleChoicesListEvent(event: EvenHubEvent): void {
  const parsed = parseGlassesEvent(event);
  if (!parsed) return;

  const items = getChoiceListItems();
  if (parsed.type === 'list_scroll') {
    appState.choicesSelectedIndex = Math.max(0, Math.min(items.length - 1, parsed.index));
    renderChoicesHudPreview();
    return;
  }
  if (parsed.type === 'scroll') {
    const delta = parsed.direction === 'down' ? 1 : -1;
    appState.choicesSelectedIndex = Math.max(
      0,
      Math.min(items.length - 1, appState.choicesSelectedIndex + delta),
    );
    renderChoicesHudPreview();
    return;
  }
  if (parsed.type === 'list_select' || parsed.type === 'click') {
    const idx = parsed.type === 'list_select' ? parsed.index : appState.choicesSelectedIndex;
    if (idx >= 0 && idx < appState.activeChoices.length) {
      void selectChoice(appState.activeChoices[idx]);
    } else {
      void exitChoicesMode(true);
    }
    return;
  }
  if (parsed.type === 'list_double_click' || parsed.type === 'double_click') {
    void exitChoicesMode(true);
  }
}

async function loadStoredConfig(): Promise<AgentConfig> {
  if (appState.bridge) {
    try {
      const val = await appState.bridge.getLocalStorage(STORAGE_KEY_CONFIG);
      if (val) return parseStoredConfig(val);
    } catch {
      // Fallback to browser localStorage
    }
  }
  return parseStoredConfig(window.localStorage.getItem(STORAGE_KEY_CONFIG));
}

async function saveStoredConfig(cfg: AgentConfig): Promise<void> {
  const serialized = JSON.stringify(cfg);
  window.localStorage.setItem(STORAGE_KEY_CONFIG, serialized);
  if (appState.bridge) {
    const ok = await appState.bridge.setLocalStorage(STORAGE_KEY_CONFIG, serialized);
    if (!ok) {
      throw new Error('Even Hub bridge failed to save settings.');
    }
  }
}

function populateSettingsForm(cfg: AgentConfig): void {
  baseUrlEl.value = cfg.baseUrl;
  apiKeyEl.value = cfg.apiKey;
  modelInputEl.value = cfg.model;
  startupPromptEl.value = cfg.startupPrompt;
  systemPromptEl.value = cfg.systemPrompt;
  streamEl.checked = cfg.stream;
  autorunEl.checked = cfg.autoRunOnStart;
  syncModelSelectOptions();
}

function readSettingsForm(): AgentConfig {
  const typedModel = modelInputEl.value.trim();
  const pickedModel = modelSelectEl.value.trim();
  return {
    baseUrl: normalizeApiBaseUrl(baseUrlEl.value),
    apiKey: apiKeyEl.value,
    model: typedModel || pickedModel,
    startupPrompt: startupPromptEl.value.trim() || DEFAULT_CONFIG.startupPrompt,
    systemPrompt: systemPromptEl.value.trim(),
    stream: streamEl.checked,
    autoRunOnStart: autorunEl.checked,
  };
}

function syncModelSelectOptions(): void {
  const current = modelInputEl.value.trim() || appState.config.model;
  const models = [...appState.availableModels];
  if (current && !models.includes(current)) {
    models.unshift(current);
  }

  modelSelectEl.innerHTML = '';
  const placeholder = document.createElement('option');
  placeholder.value = '';
  placeholder.textContent =
    models.length > 0 ? `-- Select a model (${models.length}) --` : '-- Click "Load Models" or type below --';
  modelSelectEl.appendChild(placeholder);

  for (const id of models) {
    const opt = document.createElement('option');
    opt.value = id;
    opt.textContent = id;
    if (id === current) opt.selected = true;
    modelSelectEl.appendChild(opt);
  }
}

async function refreshModelList(silent = false): Promise<string[]> {
  const baseUrl = normalizeApiBaseUrl(baseUrlEl.value || appState.config.baseUrl);
  const apiKey = apiKeyEl.value ?? appState.config.apiKey;
  if (!silent) {
    setStatus(settingsStatusEl, `Fetching models from ${baseUrl}/models…`);
  }
  try {
    const models = await fetchModels(baseUrl, apiKey);
    appState.availableModels = models;
    if (!modelInputEl.value.trim() && models.length > 0) {
      modelInputEl.value = models[0];
      appState.config.model = models[0];
    }
    syncModelSelectOptions();
    addLog(`Loaded ${models.length} model(s) from ${baseUrl}/models`);
    if (!silent) {
      setStatus(
        settingsStatusEl,
        models.length > 0
          ? `Loaded ${models.length} model(s).`
          : 'Connected, but /models returned an empty list. Enter a model name manually.',
        models.length > 0 ? 'ok' : 'neutral',
      );
    }
    return models;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    addLog(`Model lookup failed: ${msg}`);
    if (!silent) {
      setStatus(settingsStatusEl, `Failed to load models: ${msg}`, 'err');
    }
    return [];
  }
}

function buildSetupMarkdown(reason?: string): string {
  const note = reason ? `> [!WARNING]\n> ${reason}\n\n` : '';
  return [
    '# EvenBetterAgent',
    '',
    note + 'Configure your **OpenAI-compatible API** in the companion view:',
    '',
    `- **URL:** \`${appState.config.baseUrl}\``,
    `- **Model:** \`${appState.config.model || '(not selected)'}\``,
    `- **Startup Prompt:** "${appState.config.startupPrompt}"`,
    '',
    'Click **Load Models**, choose a model, then click **Save & Run Startup Prompt**.',
  ].join('\n');
}

function setGeneratingUI(active: boolean): void {
  appState.generating = active;
  sendBtnEl.disabled = active;
  stopBtnEl.disabled = !active;
  renderChoicesBar();
}

function clearActiveChoices(): void {
  appState.activeQuestion = '';
  appState.activeChoices = [];
  appState.choicesSelectedIndex = 0;
  appState.uiMode = 'reader';
  renderChoicesBar();
}

function stopGeneration(): void {
  if (appState.abortController) {
    appState.abortController.abort();
    appState.abortController = null;
  }
  setGeneratingUI(false);
  setLlmBadge('Stopped');
  setStatus(promptStatusEl, 'Generation stopped.');
}

async function sendPrompt(promptText: string, options: { resetHistory?: boolean } = {}): Promise<void> {
  const trimmed = promptText.trim();
  if (!trimmed) return;

  if (appState.abortController) {
    appState.abortController.abort();
  }

  if (options.resetHistory) {
    appState.history = [];
  }

  clearActiveChoices();

  if (!appState.config.model) {
    const md = buildSetupMarkdown('No model selected yet.');
    reader.setDocument(md, 'Setup', { resetScroll: true, sync: true });
    setLlmBadge('Needs Model', 'err');
    setStatus(promptStatusEl, 'Select or enter a model in Settings first.', 'err');
    return;
  }

  const controller = new AbortController();
  appState.abortController = controller;
  appState.lastPrompt = trimmed;
  setGeneratingUI(true);
  setLlmBadge('Generating…', 'ok');
  setStatus(promptStatusEl, `Sending to ${appState.config.model}…`);
  addLog(`Prompt -> ${appState.config.model}: "${trimmed.slice(0, 60)}"`);

  const requestMessages: ChatMessage[] = [];
  if (appState.config.systemPrompt.trim()) {
    requestMessages.push({ role: 'system', content: appState.config.systemPrompt.trim() });
  }
  requestMessages.push(...appState.history, { role: 'user', content: trimmed });

  reader.setDocument(`# Thinking…\n\n> ${trimmed}\n\nQuerying \`${appState.config.model}\`…`, 'Agent', {
    resetScroll: true,
    sync: true,
  });

  let lastRenderTs = 0;
  let pendingTimer: number | null = null;
  let latestDisplayMd = '';

  const flushMarkdown = (md: string, force = false): void => {
    latestDisplayMd = md;
    const now = performance.now();
    if (force || now - lastRenderTs >= STREAM_RENDER_INTERVAL_MS) {
      if (pendingTimer !== null) {
        window.clearTimeout(pendingTimer);
        pendingTimer = null;
      }
      lastRenderTs = now;
      reader.setDocument(md || '_Waiting for tokens…_', appState.config.model, {
        resetScroll: false,
        sync: true,
        forceRebuild: false,
      });
      return;
    }

    if (pendingTimer === null) {
      pendingTimer = window.setTimeout(() => {
        pendingTimer = null;
        lastRenderTs = performance.now();
        reader.setDocument(latestDisplayMd, appState.config.model, {
          resetScroll: false,
          sync: true,
          forceRebuild: false,
        });
      }, STREAM_RENDER_INTERVAL_MS);
    }
  };

  try {
    let firstToken = true;
    const rawFinal = await runChatCompletion(appState.config, requestMessages, {
      signal: controller.signal,
      onUpdate: (acc) => {
        const partial = parseAgentResponse(acc, false);
        const visible = partial.displayMarkdown;
        if (!visible) return;
        if (firstToken) {
          firstToken = false;
          reader.setDocument(visible, appState.config.model, { resetScroll: true, sync: true });
          lastRenderTs = performance.now();
          return;
        }
        flushMarkdown(visible, false);
      },
    });

    if (pendingTimer !== null) {
      window.clearTimeout(pendingTimer);
      pendingTimer = null;
    }

    const parsedFinal = parseAgentResponse(rawFinal, true);
    const displayMd = parsedFinal.displayMarkdown || '_The model returned an empty response._';

    appState.history.push({ role: 'user', content: trimmed });
    appState.history.push({ role: 'assistant', content: rawFinal });
    appState.activeQuestion = parsedFinal.question;
    appState.activeChoices = parsedFinal.choices;
    appState.choicesSelectedIndex = 0;
    setGeneratingUI(false);
    updateTurnBadge();

    // Force rebuild when choices changed so the glasses Hold-Menu updates immediately
    reader.setDocument(displayMd, appState.config.model, {
      resetScroll: firstToken,
      sync: true,
      forceRebuild: parsedFinal.choices.length > 0,
    });

    setLlmBadge(
      parsedFinal.choices.length > 0 ? `Ready (${parsedFinal.choices.length} replies)` : 'Ready',
      'ok',
    );
    setStatus(
      promptStatusEl,
      parsedFinal.choices.length > 0
        ? `Received ${displayMd.length} chars + ${parsedFinal.choices.length} quick replies.`
        : `Received ${displayMd.length} chars from ${appState.config.model}.`,
      'ok',
    );
    addLog(
      `Response complete (${displayMd.length} chars, ${parsedFinal.choices.length} choice(s))`,
    );
  } catch (err) {
    if (pendingTimer !== null) {
      window.clearTimeout(pendingTimer);
    }
    if (controller.signal.aborted) {
      return;
    }
    const msg = err instanceof Error ? err.message : String(err);
    setLlmBadge('Error', 'err');
    setStatus(promptStatusEl, `Request failed: ${msg}`, 'err');
    addLog(`LLM error: ${msg}`);
    reader.setDocument(buildSetupMarkdown(`API request failed: ${msg}`), 'Error', {
      resetScroll: true,
      sync: true,
    });
  } finally {
    if (appState.abortController === controller) {
      appState.abortController = null;
    }
    setGeneratingUI(false);
  }
}

function buildAgentMenuItems(state: ReaderViewState): MenuItemSpec[] {
  const items: MenuItemSpec[] = [];

  if (appState.activeChoices.length > 0) {
    items.push({
      itemID: MENU_OPEN_CHOICES,
      itemName: formatMenuChoiceLabel(`Reply (${appState.activeChoices.length})...`),
    });
    const directChoices = appState.activeChoices.slice(0, MAX_DIRECT_MENU_CHOICES);
    directChoices.forEach((choice, idx) => {
      const label = formatMenuChoiceLabel(choice);
      if (isMenuNameWithinLimit(label)) {
        items.push({ itemID: MENU_CHOICE_BASE + idx, itemName: label });
      }
    });
  }

  items.push(
    { itemID: DEFAULT_READER_MENU_IDS.HEADINGS, itemName: `Headings (${state.rendered.headings.length})` },
    { itemID: DEFAULT_READER_MENU_IDS.BACK_TO_TOP, itemName: 'Top' },
    { itemID: MENU_RERUN, itemName: 'Re-run' },
    { itemID: MENU_NEW_CHAT, itemName: 'Startup Prompt' },
    { itemID: MENU_EXIT, itemName: 'Exit App' },
  );

  // Firmware allows at most 10 top-level context menu items
  return items.slice(0, 10);
}

async function bootstrap(): Promise<void> {
  updateHudScale();
  window.addEventListener('resize', updateHudScale);

  reader = new MarkdownReaderView({
    useStartupPage: true,
    title: 'EvenBetterAgent',
    markdown: '# EvenBetterAgent\n\nInitializing…',
    style: 'unicode',
    scrollStep: 3,
    brightness: 4,
    formatHeader: (ctx) => {
      const stateTag = appState.generating ? 'LIVE' : `${ctx.currentPage}/${ctx.totalPages}`;
      const label = ctx.title.length > 26 ? `${ctx.title.slice(0, 23)}...` : ctx.title;
      return `${label}  |  ${stateTag}`;
    },
    formatFooter: (ctx) => {
      if (appState.activeChoices.length > 0 && !appState.generating) {
        return `2xTap/Hold: Reply (${appState.activeChoices.length})  |  Pg ${ctx.currentPage}/${ctx.totalPages}`;
      }
      return `Scroll: Read  |  Tap: Next  |  Pg ${ctx.currentPage}/${ctx.totalPages}`;
    },
    buildMenuItems: buildAgentMenuItems,
    onMenuSelect: (itemID) => {
      if (itemID === MENU_OPEN_CHOICES) {
        void enterChoicesMode();
        return true;
      }
      if (
        itemID >= MENU_CHOICE_BASE &&
        itemID < MENU_CHOICE_BASE + MAX_DIRECT_MENU_CHOICES
      ) {
        const chosen = appState.activeChoices[itemID - MENU_CHOICE_BASE];
        if (chosen) {
          void selectChoice(chosen);
        }
        return true;
      }
      if (itemID === MENU_RERUN) {
        void sendPrompt(appState.lastPrompt || appState.config.startupPrompt);
        return true;
      }
      if (itemID === MENU_NEW_CHAT) {
        void sendPrompt(appState.config.startupPrompt, { resetHistory: true });
        return true;
      }
      if (itemID === MENU_EXIT) {
        void appState.bridge?.shutDownPageContainer(0);
        return true;
      }
      return false;
    },
    onDoubleTap: () => {
      if (appState.activeChoices.length > 0 && !appState.generating) {
        void enterChoicesMode();
      } else {
        void appState.bridge?.shutDownPageContainer(1);
      }
    },
  });

  reader.subscribe((viewState) => {
    renderHudPreview(viewState);
  });
  renderHudPreview(reader.getState());

  const hasBridge = await waitForFlutterBridge(1500);
  if (hasBridge) {
    try {
      appState.bridge = await waitForEvenAppBridge();
      reader.setBridge(appState.bridge, { useStartupPage: true });
      appState.bridge.onEvenHubEvent((event) => {
        if (appState.uiMode === 'choices') {
          handleChoicesListEvent(event);
        } else {
          reader.handleEvent(event);
        }
      });
      bridgeBadgeEl.textContent = 'Bridge Connected';
      bridgeBadgeEl.className = 'badge ok';
      addLog('Connected to Even Hub Bridge');
    } catch (err) {
      bridgeBadgeEl.textContent = 'Browser Preview';
      addLog(`Bridge connect failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  } else {
    bridgeBadgeEl.textContent = 'Browser Preview';
    addLog('Running in browser preview mode (no Even Hub bridge)');
  }

  appState.config = await loadStoredConfig();
  const urlParams = new URLSearchParams(window.location.search);
  const queryApi = urlParams.get('api');
  const queryModel = urlParams.get('model');
  if (queryApi) {
    appState.config.baseUrl = normalizeApiBaseUrl(queryApi);
  }
  if (queryModel) {
    appState.config.model = queryModel.trim();
  }
  populateSettingsForm(appState.config);

  modelSelectEl.addEventListener('change', () => {
    if (modelSelectEl.value) {
      modelInputEl.value = modelSelectEl.value;
    }
  });

  document.getElementById('btn-load-models')?.addEventListener('click', () => {
    void refreshModelList(false);
  });

  settingsFormEl.addEventListener('submit', async (e) => {
    e.preventDefault();
    const next = readSettingsForm();
    appState.config = next;
    populateSettingsForm(next);
    try {
      await saveStoredConfig(next);
      setStatus(settingsStatusEl, `Saved (${next.baseUrl} • ${next.model || 'no model'}).`, 'ok');
      addLog(`Saved settings (${next.baseUrl}, model=${next.model || 'none'})`);
    } catch (err) {
      setStatus(settingsStatusEl, err instanceof Error ? err.message : String(err), 'err');
    }
  });

  document.getElementById('btn-save-and-run')?.addEventListener('click', async () => {
    const next = readSettingsForm();
    appState.config = next;
    populateSettingsForm(next);
    try {
      await saveStoredConfig(next);
      setStatus(settingsStatusEl, 'Saved. Running startup prompt…', 'ok');
      await sendPrompt(next.startupPrompt, { resetHistory: true });
    } catch (err) {
      setStatus(settingsStatusEl, err instanceof Error ? err.message : String(err), 'err');
    }
  });

  promptFormEl.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = promptInputEl.value.trim();
    if (!text) return;
    promptInputEl.value = '';
    void sendPrompt(text);
  });

  stopBtnEl.addEventListener('click', stopGeneration);
  document.getElementById('btn-reset')?.addEventListener('click', () => {
    stopGeneration();
    clearActiveChoices();
    appState.history = [];
    updateTurnBadge();
    reader.setDocument(buildSetupMarkdown(), 'New Chat', { resetScroll: true, sync: true });
    setStatus(promptStatusEl, 'Conversation cleared.');
  });

  choicesToggleBtnEl.addEventListener('click', () => {
    if (appState.uiMode === 'choices') {
      void exitChoicesMode(true);
    } else {
      void enterChoicesMode();
    }
  });

  document.getElementById('btn-up')?.addEventListener('click', () => {
    if (appState.uiMode === 'choices') {
      appState.choicesSelectedIndex = Math.max(0, appState.choicesSelectedIndex - 1);
      renderChoicesHudPreview();
    } else {
      reader.simulateInput('up');
    }
  });
  document.getElementById('btn-down')?.addEventListener('click', () => {
    if (appState.uiMode === 'choices') {
      const maxIdx = getChoiceListItems().length - 1;
      appState.choicesSelectedIndex = Math.min(maxIdx, appState.choicesSelectedIndex + 1);
      renderChoicesHudPreview();
    } else {
      reader.simulateInput('down');
    }
  });
  document.getElementById('btn-tap')?.addEventListener('click', () => {
    if (appState.uiMode === 'choices') {
      if (appState.choicesSelectedIndex < appState.activeChoices.length) {
        void selectChoice(appState.activeChoices[appState.choicesSelectedIndex]);
      } else {
        void exitChoicesMode(true);
      }
    } else {
      reader.simulateInput('click');
    }
  });
  document.getElementById('btn-rerun')?.addEventListener('click', () => {
    void sendPrompt(appState.lastPrompt || appState.config.startupPrompt);
  });
  document.getElementById('btn-startup')?.addEventListener('click', () => {
    void sendPrompt(appState.config.startupPrompt, { resetHistory: true });
  });
  document.getElementById('btn-exit')?.addEventListener('click', () => {
    void appState.bridge?.shutDownPageContainer(0);
  });

  window.addEventListener('pagehide', () => {
    void appState.bridge?.shutDownPageContainer(0);
  });

  const discovered = await refreshModelList(true);
  if (!appState.config.model && discovered.length > 0) {
    appState.config.model = discovered[0];
    populateSettingsForm(appState.config);
  }

  if (appState.config.autoRunOnStart && appState.config.model) {
    await sendPrompt(appState.config.startupPrompt, { resetHistory: true });
  } else {
    reader.setDocument(buildSetupMarkdown(), 'EvenBetterAgent', { resetScroll: true, sync: true });
  }
}

void bootstrap();
