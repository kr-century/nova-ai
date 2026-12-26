/* ============================================================================
   NOVA AI — Configuration & Constants (v1.0.0)
   ============================================================================ */

export const APP_VERSION = "1.0.2";
export const STORAGE_PREFIX = "nova_ai_v3";
export const LEGACY_PREFIX = "nova_ai_v2";
export const SETTINGS_KEY = `${STORAGE_PREFIX}_settings`;
export const LEGACY_SETTINGS_KEY = `${LEGACY_PREFIX}_settings`;
export const DRAFT_KEY = `${STORAGE_PREFIX}_active_draft`;
export const DIRECT_NOTICE_KEY = `${STORAGE_PREFIX}_direct_notice_seen`;
export const IDB_NAME = "nova_ai_local_db";
export const IDB_STORE = "kv_store";
export const CLOUD_KV_KEY = "nova_ai_cloud_state_v1";

/**
 * Optional: paste your deployed Cloudflare Worker URL here (from worker/cloudflare-worker.js)
 * to make your own private Groq/Gemini proxy the default zero-login backend.
 */
export const DEFAULT_WORKER_URL = "";
export const DEFAULT_DIRECT_ENDPOINT = "https://text.pollinations.ai/openai";

export const MAX_CONTEXT_MESSAGES = 16;
export const MAX_THREADS_LIMIT = 200;
export const MAX_MESSAGES_PER_THREAD = 500;
export const MAX_MESSAGE_CHARS = 60000;
export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
export const FUTURE_SKEW_MS = 5 * 60 * 1000;
export const TOMBSTONE_TTL_MS = 90 * 86400000;
export const DEFAULT_KV_MAX_BYTES = 408576; // Puter documented MAX_VALUE_SIZE (399 KB)
export const KV_OVERHEAD_MARGIN = 1024;

export const FORBIDDEN_IDS = new Set([
  "__proto__",
  "constructor",
  "prototype",
  "toString",
  "valueOf"
]);

export const DEFAULT_SETTINGS = Object.freeze({
  theme: "dark",
  fontSize: "normal",
  provider: DEFAULT_WORKER_URL ? "worker" : "direct",
  workerUrl: DEFAULT_WORKER_URL,
  model: "",
  persona: "balanced",
  voiceLang: "auto",
  streaming: true
});

export const FALLBACK_PUTER_MODELS = [
  "gpt-4o-mini",
  "gpt-4o",
  "claude-sonnet-4",
  "gemini-2.0-flash"
];

export const DIRECT_MODELS = ["openai", "mistral"];

export const PERSONA_PROMPTS = Object.freeze({
  balanced:
    "You are NOVA AI, a clear, friendly, and accurate assistant created by Keshav Kumar. Mirror the user's exact language and script naturally (English, Roman Hinglish, or Devanagari Hindi). Keep responses easy to read on a phone.",
  study:
    "You are NOVA AI in Study Buddy mode. Explain concepts step-by-step with clear examples and concise bullet points. Mirror the user's exact language and script naturally.",
  coder:
    "You are NOVA AI in Coding Assistant mode. Provide clean, minimal, bug-free code with brief explanations of key edge cases. Mirror the user's language and script naturally.",
  concise:
    "You are NOVA AI in Concise mode. Give direct, short, accurate answers with zero filler. Mirror the user's language and script naturally."
});

export const STARTER_CHIPS = [
  { label: "Explain a topic", prompt: "Explain TCP vs UDP in simple words with an analogy." },
  { label: "Study plan", prompt: "Mujhe 1 hour focused study plan bana do." },
  { label: "Write code", prompt: "Write a clean debounce function in JavaScript with an example." }
];
