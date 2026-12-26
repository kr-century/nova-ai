# NOVA AI

A minimal, phone-first online AI chat assistant styled with the **Obsidian Aurora** theme — zero build step, zero forced login, automatic local chat history, and one-click GitHub Pages deployment.

## Highlights

- **No Login Required:** Works online immediately without startup popups.
- **Automatic Local History:** Saves conversations automatically on your device using **IndexedDB** (with newest-wins `localStorage` fallback), plus Markdown (`.md`) thread export and JSON (`.json`) full backup/import.
- **Obsidian Aurora UI:** Calm dark default, crisp Light mode, System theme auto-detect, and font-size scaling (`Small / Normal / Large`).
- **Phone-to-Laptop Responsive:** Slide-over mobile drawer, toggleable desktop rail, `visualViewport` iOS keyboard + safe-area handling, and `16px` zoom-free inputs.
- **Animated NOVA Orb:** 4 visual states (`idle`, `listening`, `thinking`, `speaking`).
- **Safe Markdown & Controls:** XSS-hardened Markdown (headings, lists, tables, blockquotes, syntax-ready code cards with Copy), **Stop Generating** (`AbortController`), **Retry**, **Mic** voice input, and **Listen** read-aloud.
- **3 Flexible AI Modes:**
  1. **Free Online (Default):** Zero-login public endpoint (`text.pollinations.ai` with `private: true`).
  2. **Custom Endpoint / Cloudflare Worker (Recommended for reliability):** Deploy `worker/cloudflare-worker.js` with your own free Groq or Gemini key — zero user login, key stays hidden server-side.
  3. **Puter Account (Optional):** Voluntary sign-in for cross-device cloud KV sync (UUID-scoped, message-level merge, tombstone-safe, 399 KB UTF-8 limit enforced).

## Project Structure

```text
nova-ai/
├── index.html                      # Entry document (strict script CSP, zero inline JS)
├── favicon.svg                     # NOVA Aurora orb icon
├── .nojekyll                       # Disables Jekyll processing on GitHub Pages
├── .gitignore
├── LICENSE
├── README.md
├── .github/workflows/deploy.yml    # Automated GitHub Pages workflow
├── css/
│   ├── tokens.css                  # Theme tokens & typography scale
│   ├── layout.css                  # App shell, sidebar drawer/rail, header
│   └── components.css              # Orb, chat stream, Markdown, composer, drawers/modals
├── js/
│   ├── config.js                   # Constants, defaults, personas, starter chips
│   ├── state.js                    # Centralized app state & DOM refs
│   ├── utils.js                    # Safe IDs, URL sanitizers, toasts, dialogs
│   ├── markdown.js                 # Hardened Markdown parser & speech stripper
│   ├── storage.js                  # IndexedDB/localStorage persistence & Puter KV sync
│   ├── providers.js                # Direct, Worker, and optional Puter v2 adapters
│   ├── voice.js                    # SpeechRecognition & speechSynthesis wrappers
│   ├── ui.js                       # Renderers, settings UI, iOS viewport handler
│   └── app.js                      # Turn pipeline, thread actions & bootstrap
└── worker/
    ├── cloudflare-worker.js        # Optional key-safe Cloudflare Worker proxy
    └── wrangler.toml               # Cloudflare Worker config
```

## Quick Start (Local)

Because NOVA AI uses native ES modules (`<script type="module">`), open it via a local HTTP server (not `file://`):

```bash
# Option 1: VS Code Live Server extension -> Right-click index.html -> Open with Live Server
# Option 2: Python built-in server
python -m http.server 8080
```

Then visit `http://localhost:8080`.

## Deploy to GitHub Pages

1. Push this folder to a public GitHub repository (e.g. `nova-ai`) on the `main` branch.
2. In your repository, go to **Settings → Pages → Build and deployment**.
3. Set **Source** to **GitHub Actions**.
4. Push any commit to `main` (or run **Actions → Deploy NOVA AI to GitHub Pages → Run workflow**).
5. Your app goes live at `https://<your-username>.github.io/nova-ai/`.

## Optional: Deploy Private Zero-Login Backend (Cloudflare Worker)

For fast, reliable daily limits without asking users to sign in:

1. Create a free API key at [Groq Console](https://console.groq.com/) (or any OpenAI-compatible provider).
2. Inside `worker/wrangler.toml`, set `ALLOWED_ORIGIN` to your GitHub Pages origin (e.g. `https://kr-century.github.io`).
3. Deploy with Wrangler (or paste `worker/cloudflare-worker.js` into the Cloudflare Dashboard):
   ```bash
   cd worker
   npx wrangler secret put API_KEY
   npx wrangler deploy
   ```
4. Paste your deployed `https://<name>.<subdomain>.workers.dev` URL into **Settings → AI Mode → Custom Endpoint** (or set `DEFAULT_WORKER_URL` in `js/config.js` before pushing).

## Privacy Note

- Local chats stay in your browser's IndexedDB/localStorage.
- Default **Free Online** mode sends conversation prompts to `text.pollinations.ai` (a third-party public API). Do not enter passwords or sensitive personal information in default mode.
- Exported JSON backups automatically redact `workerUrl`.

## License

MIT © 2026 Keshav Kumar
