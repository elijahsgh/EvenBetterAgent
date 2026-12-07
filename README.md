# EvenBetterAgent

An **Even Realities G2** smart glasses LLM agent that connects to any **OpenAI-compatible API** (`/v1/models` + `/v1/chat/completions`), streams Markdown answers natively onto the `576×288` monochrome green display using **[EvenMark](https://github.com/elijahsgh/evenmark)** (zero bitmaps), and lets the LLM offer hands-free contextual quick replies directly on the glasses.

## Screenshots

All glasses screenshots below are captured directly from the **EvenHub Simulator** (`576×288` LVGL display, zero bitmaps):

![EvenBetterAgent Markdown response rendered with EvenMark on Even Realities G2](docs/screenshots/glasses-markdown.png)

| Dynamic Hold-Menu (LLM Quick Replies) | Native OS Choices List (`2xTap` / `Reply`) |
| :---: | :---: |
| ![Glasses dynamic Hold-Menu with LLM choices](docs/screenshots/glasses-menu.png) | ![Native OS Choices list on glasses](docs/screenshots/glasses-choices-list.png) |

| Multi-Turn Follow-Up (EvenMark GFM Table) |
| :---: |
| ![Follow-up response rendered as a multi-column GFM table](docs/screenshots/glasses-followup-table.png) |

<details>
<summary>Companion WebView (live 576×288 HUD mirror, quick-reply pills &amp; API settings)</summary>

<br />

<img src="docs/screenshots/companion-webview.png" alt="EvenBetterAgent companion WebView" width="460" />

</details>

---

## Features

- **Zero-Bitmap Markdown Rendering via [EvenMark](https://github.com/elijahsgh/evenmark):**
  - Renders headings, faux-bold highlights, bullet lists, GitHub callouts, code blocks, and multi-column GFM tables using EvenMark’s calibrated G2 LVGL font metrics and incremental `textContainerUpgrade` packets (~300–600 bytes per update).
  - Throttled live SSE streaming so responses appear smoothly without flooding BTLE.
- **Any OpenAI-Compatible API:**
  - Configurable **Base URL** (Ollama, vLLM, Lemonade, LM Studio, OpenRouter, OpenAI, etc.).
  - Optional **API Token** (defaults to `""` and omits the `Authorization` header when blank for local servers).
  - Automatic **Model Discovery** via `GET <baseUrl>/models` plus manual model entry.
  - Configurable **Startup Prompt** (defaults to `"What are the Even Realities G2 glasses?"`) sent automatically on launch.
- **Hands-Free LLM Interactive Reply Layer (```` ```choices ````):**
  - Instructs the LLM to emit a trailing fenced ```` ```choices ```` block with a short follow-up question and 2–4 contextual reply options (`Yes`, `No`, `Tell me more`, etc.).
  - Strips the ```` ```choices ```` block before passing Markdown to EvenMark (and hides partial fences mid-stream so raw syntax never flashes on the glasses).
  - Surfaces the LLM’s options in **three** places automatically:
    1. **Dynamic Glasses Hold-Menu** (top items in `menuObject`, UTF-8 byte-clamped to firmware limits).
    2. **Native OS Choices List** (`2xTap` or `Reply (N)...` in Hold-Menu, showing the LLM’s question in the bordered header).
    3. **Companion WebView Quick-Reply Pills** right below the 576×288 HUD mirror.

---

## Glasses Controls

| Input | Reading Markdown | Choices List |
| --- | --- | --- |
| **Scroll Up / Down** | Scroll response (3 lines per step) | Highlight previous / next reply |
| **Single Tap** | Advance one full page | Send selected reply to LLM |
| **Double Tap** | Open **Choices List** *(or exit dialogue if no choices)* | Return to Markdown answer |
| **Hold (Context Menu)** | `Reply (N)...`, top 4 direct LLM choices, `Headings`, `Top`, `Re-run`, `Startup Prompt`, `Exit App` | — |

---

## How the ```` ```choices ```` Reply Protocol Works

Instead of relying on brittle inline regex or vendor-specific tool-calling schemas, EvenBetterAgent uses a lightweight fenced Markdown block at the end of each assistant message. This works reliably across both cloud and small local OpenAI-compatible models while keeping SSE Markdown streaming smooth.

### Recommended System Prompt

This prompt is preconfigured as the default in **Settings → System Prompt**:

````text
You are a concise, helpful assistant writing for Even Realities G2 smart glasses (576x288 monochrome green display).
Use clean Markdown with short headings, bullet points, and bold highlights so answers are easy to scan at a glance.

At the end of EVERY response, include a fenced ```choices block with a short follow-up question and 2 to 4 brief contextual reply options (2-5 words each, e.g. "Yes", "No", "Tell me more", "Show an example") so the user can reply hands-free from their glasses.

Rules for the ```choices block:
- Always place it at the very end of your message.
- Keep the question under 40 characters.
- Keep each choice under 28 characters so it fits on one line in the glasses menu.
- Make the choices directly relevant to what you just said (e.g. Yes/No if you asked a yes/no question, or concrete next topics if explaining something).

Example format:
```choices
question: Want to dive deeper?
- Tell me more
- Compare alternatives
- Summarize in 3 bullets
```
````

### Example Model Output

````markdown
# Even Realities G2

Ultra-light everyday smart glasses with a **576x288** monochrome green waveguide HUD.

- **Weight:** ~36g prescription-ready frames
- **Input:** Temple touchpads + optional **R1 ring**
- **Rendering:** Crisp zero-bitmap text over BTLE

```choices
question: What next?
- Compare G1 vs G2
- Explain Even Hub SDK
- Battery life details
```
````

### Parser Behavior (`src/choices.ts`)

- **Streaming-safe:** As soon as a trailing ```` ```choices ```` fence (or partial ```` ```ch ````) starts arriving over SSE, it is withheld from the glasses so raw markup never flickers on screen.
- **Flexible formats:** Accepts bullet lists (`-`, `*`, `•`), numbered lists (`1.`, `1)`), optional `question:` / `prompt:` lines, and JSON arrays or `{ "question": "...", "choices": [...] }` objects inside the fence.
- **Graceful fallback:** If a model omits the ```` ```choices ```` block, the Markdown response still renders normally with no choices bar or reply cue.

---

## Development, Testing & Packaging

EvenBetterAgent depends on **[EvenMark](https://github.com/elijahsgh/evenmark)** (linked locally via `"evenmark": "file:../evenmark"` in this workspace; build `evenmark` with `npm run build:lib` first).

```bash
# Install dependencies
npm install

# Run Vite dev server + EvenHub Simulator together
npm start

# Run browser preview only (http://localhost:5175)
npm run dev

# Run choices parser unit tests
npm test

# Typecheck
npm run typecheck

# Build production bundle (dist/)
npm run build

# Package into evenbetteragent.ehpk
npm run pack
```

*(Tip: for quick testing without changing saved settings, you can override the API endpoint and model via query params, e.g. `http://127.0.0.1:5175/?api=http://localhost:11434/v1&model=qwen2.5`.)*
