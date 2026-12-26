/* ============================================================================
   NOVA AI — AI Providers (Direct Free, Cloudflare Worker, Optional Puter v2)
   ============================================================================ */

import {
  DEFAULT_WORKER_URL,
  DIRECT_MODELS,
  FALLBACK_PUTER_MODELS
} from "./config.js";
import { state, el } from "./state.js";
import {
  getPlainDeletedObject,
  isSafeId,
  openConfirm,
  sanitizeHttpUrl,
  showToast
} from "./utils.js";
import {
  loadLocalData,
  mergeCloudPayload,
  saveLocalData,
  saveSettings,
  syncWithCloud,
  updateSyncIndicator
} from "./storage.js";
import { stopListening, stopSpeech } from "./voice.js";

const hooks = {
  onStopGeneration: () => {},
  onRenderSidebar: () => {},
  onRenderActiveChat: () => {},
  onApplySettings: () => {}
};

export function registerProviderHooks(nextHooks) {
  Object.assign(hooks, nextHooks);
}

export function refreshSdkFlags() {
  state.sdkReady = typeof puter !== "undefined" && Boolean(puter.ai) && Boolean(puter.auth);
  state.hasKv = state.sdkReady && Boolean(puter.kv);
}

export function updateHeaderStatus() {
  const provider = state.settings.provider;
  if (provider === "puter") {
    if (state.isFileProtocol || !state.sdkReady) {
      el.headerStatusDot.className = "status-dot offline";
      el.headerStatusDot.title = "Puter requires HTTPS / localhost";
    } else if (state.user) {
      el.headerStatusDot.className = "status-dot online";
      el.headerStatusDot.title = `Puter: ${state.user.username}`;
    } else {
      el.headerStatusDot.className = "status-dot warn";
      el.headerStatusDot.title = "Sign in to use Puter mode";
    }
  } else if (provider === "worker") {
    const hasUrl = Boolean(sanitizeHttpUrl(state.settings.workerUrl));
    el.headerStatusDot.className = hasUrl ? "status-dot online" : "status-dot warn";
    el.headerStatusDot.title = hasUrl ? "Custom endpoint ready" : "Set HTTPS Worker URL in Settings";
  } else {
    el.headerStatusDot.className = "status-dot online";
    el.headerStatusDot.title = "Online via text.pollinations.ai (No login required)";
  }
}

export function updateAccountUI() {
  if (state.user) {
    const uname = state.user.username || "Account";
    el.accountName.textContent = uname;
    el.accountAvatar.textContent = uname.slice(0, 1).toUpperCase();
    el.accountAuthBtn.textContent = "Sign out";
  } else {
    el.accountName.textContent = "On this device";
    el.accountAvatar.textContent = "L";
    el.accountAuthBtn.textContent = "Cloud";
  }
  updateSyncIndicator();
  updateHeaderStatus();
}

export async function checkExistingPuterSession() {
  refreshSdkFlags();
  if (!state.sdkReady || state.isFileProtocol) {
    updateAccountUI();
    return;
  }
  if (state.isStreaming || state.sendLock) return;

  try {
    if (puter.auth.isSignedIn()) {
      const userInfo = await puter.auth.getUser();
      if (state.isStreaming || state.sendLock) return;

      if (!userInfo?.uuid || !isSafeId(userInfo.uuid)) {
        if (state.user) {
          state.authEpoch++;
          state.user = null;
          await loadLocalData();
          hooks.onRenderSidebar();
          hooks.onRenderActiveChat();
        }
        updateAccountUI();
        return;
      }

      const changed = state.user?.uuid !== userInfo.uuid;
      state.user = userInfo;
      if (changed) {
        state.authEpoch++;
        await loadLocalData();
        hooks.onRenderSidebar();
        hooks.onRenderActiveChat();
      }
      updateAccountUI();
      if (state.hasKv) syncWithCloud(false);
    } else if (state.user) {
      state.authEpoch++;
      state.user = null;
      await loadLocalData();
      updateAccountUI();
      hooks.onRenderSidebar();
      hooks.onRenderActiveChat();
    }
  } catch {
    updateAccountUI();
  }
}

export async function ensurePuterSignedInFromGesture() {
  if (state.isStreaming) {
    throw new Error("Wait for the current reply to finish before signing in.");
  }
  if (state.isFileProtocol) {
    throw new Error("Optional Cloud Sign-in requires HTTPS (GitHub Pages) or http://localhost.");
  }
  refreshSdkFlags();
  if (!state.sdkReady) {
    throw new Error("Puter.js SDK not loaded. Check connection and reload.");
  }

  if (!puter.auth.isSignedIn()) {
    await puter.auth.signIn();
  }

  const userInfo = await puter.auth.getUser();
  if (!userInfo?.uuid || !isSafeId(userInfo.uuid)) {
    throw new Error("Could not verify your Puter account ID.");
  }

  if (state.isStreaming) {
    throw new Error("Wait for the current reply to finish before changing accounts.");
  }

  const prevUuid = state.user?.uuid || null;
  if (prevUuid !== userInfo.uuid) {
    const guestSnapshot = !prevUuid
      ? { threads: state.threads.slice(), deletedIds: getPlainDeletedObject() }
      : null;
    state.authEpoch++;
    if (state.syncTimer) {
      clearTimeout(state.syncTimer);
      state.syncTimer = null;
    }
    state.user = userInfo;
    await loadLocalData();

    if (guestSnapshot && guestSnapshot.threads.length > 0) {
      const merged = mergeCloudPayload(state.threads, state.deletedIds, guestSnapshot);
      state.threads = merged.threads;
      state.deletedIds = merged.deletedIds;
      state.localRevision++;
      await saveLocalData();
    }

    updateAccountUI();
    hooks.onRenderSidebar();
    hooks.onRenderActiveChat();
    if (state.hasKv) syncWithCloud(false);
  }
  return true;
}

export async function handleSignOut() {
  if (state.isStreaming || state.sendLock) {
    showToast("Wait for the current reply to finish before signing out.", "info");
    return;
  }

  const ok = await openConfirm(
    "Sign out?",
    "You'll return to local-only mode. Cloud history stays saved in your Puter account.",
    "Sign out"
  );
  if (!ok) return;

  hooks.onStopGeneration();
  stopSpeech();
  stopListening();

  state.authEpoch++;
  if (state.syncTimer) {
    clearTimeout(state.syncTimer);
    state.syncTimer = null;
  }
  state.pendingSyncAfterCurrent = false;

  try {
    if (state.sdkReady && puter.auth?.signOut) {
      await puter.auth.signOut();
    }
  } catch {}

  state.user = null;
  state.syncStatus = "local";

  if (state.settings.provider === "puter") {
    state.settings.provider = DEFAULT_WORKER_URL ? "worker" : "direct";
    state.settings.model = "";
    saveSettings();
    hooks.onApplySettings();
  }

  await loadLocalData();
  updateAccountUI();
  hooks.onRenderSidebar();
  hooks.onRenderActiveChat();
  showToast("Signed out.");
}

export async function loadPuterModelsIfNeeded() {
  if (state.puterModelsLoaded || !state.sdkReady || typeof puter.ai?.listModels !== "function") {
    return;
  }
  try {
    const list = await puter.ai.listModels();
    if (Array.isArray(list) && list.length > 0) {
      const ids = list
        .map((m) => (typeof m === "string" ? m : m?.id || m?.puterId || ""))
        .filter((id) => typeof id === "string" && id.trim().length > 0)
        .slice(0, 80);
      if (ids.length) {
        state.puterModels = Array.from(new Set(ids));
        state.puterModelsLoaded = true;
        populateModelSelect();
      }
    }
  } catch {}
}

export function populateModelSelect() {
  const provider = state.settings.provider;
  const list =
    provider === "puter"
      ? state.puterModels.length
        ? state.puterModels
        : FALLBACK_PUTER_MODELS
      : provider === "direct"
      ? DIRECT_MODELS
      : [];

  const currentModel = state.settings.model;
  el.modelSelect.innerHTML = "";

  const autoOpt = document.createElement("option");
  autoOpt.value = "";
  autoOpt.textContent = "Auto (Default)";
  el.modelSelect.appendChild(autoOpt);

  for (const id of list) {
    const opt = document.createElement("option");
    opt.value = id;
    opt.textContent = id;
    el.modelSelect.appendChild(opt);
  }

  const customOpt = document.createElement("option");
  customOpt.value = "__custom__";
  customOpt.textContent = "Custom model ID...";
  el.modelSelect.appendChild(customOpt);

  if (!currentModel || list.includes(currentModel)) {
    el.modelSelect.value = currentModel;
    el.customModelInput.classList.add("hidden");
  } else {
    el.modelSelect.value = "__custom__";
    el.customModelInput.classList.remove("hidden");
    el.customModelInput.value = currentModel;
  }

  el.modelHintText.textContent =
    provider === "puter" && state.puterModelsLoaded
      ? `${state.puterModels.length} live models loaded from Puter.`
      : provider === "worker"
      ? "Leave Auto to use your Worker's default model."
      : "";
}

export function extractPuterFullText(res) {
  if (typeof res === "string") return res;
  if (typeof res?.text === "string") return res.text;
  const msgContent = res?.message?.content;
  if (typeof msgContent === "string") return msgContent;
  if (Array.isArray(msgContent)) {
    return msgContent.map((p) => (typeof p === "string" ? p : p?.text || "")).join("");
  }
  return "";
}

export function extractPuterStreamText(chunk) {
  if (!chunk) return "";
  if (typeof chunk === "string") return chunk;
  if (typeof chunk.text === "string") return chunk.text;
  return "";
}

export function formatAiError(err, provider) {
  const msg = String(err?.error?.message || err?.message || err || "Request failed.");
  if (/popup|cancel|closed/i.test(msg)) return "Sign-in cancelled or blocked. Tap Cloud in sidebar to retry.";
  if (/401|403|api key/i.test(msg) && provider === "direct") {
    return "Public endpoint hit auth/rate restrictions. Open Settings -> AI Mode -> choose Puter Account or Custom Cloudflare Worker.";
  }
  if (/429|rate|limit/i.test(msg)) return "Too many requests right now. Wait a moment and tap Retry, or switch AI Mode in Settings.";
  if (/failed to fetch|network|offline|cors/i.test(msg)) {
    return provider === "direct"
      ? "Online endpoint unreachable right now. Check internet or switch AI Mode in Settings (Puter Account / Custom Worker)."
      : "Network error. Check your connection and tap Retry.";
  }
  return `Error: ${msg}`;
}

function processSseLines(lines, onChunk) {
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || !line.startsWith("data:")) continue;
    const dataStr = line.slice(5).trim();
    if (!dataStr || dataStr === "[DONE]") continue;
    try {
      const json = JSON.parse(dataStr);
      if (json?.error) throw new Error(json.error?.message || "Stream error");
      const delta =
        json?.choices?.[0]?.delta?.content ??
        json?.choices?.[0]?.text ??
        json?.delta?.text ??
        "";
      if (typeof delta === "string" && delta) onChunk(delta);
    } catch (parseErr) {
      if (parseErr instanceof SyntaxError) continue;
      throw parseErr;
    }
  }
}

export async function streamOpenAICompatible(url, payload, model, useStream, signal, onChunk) {
  const body = { messages: payload, stream: Boolean(useStream) };
  if (model) body.model = model;
  if (state.settings.provider === "direct") body.private = true;

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal
  });

  if (!res.ok) {
    let errDetail = `HTTP ${res.status}`;
    try {
      const txt = await res.text();
      if (txt) {
        try {
          const parsed = JSON.parse(txt);
          errDetail = parsed?.error?.message || parsed?.message || errDetail;
        } catch {
          errDetail = txt.slice(0, 140);
        }
      }
    } catch {}
    throw new Error(errDetail);
  }

  const ctype = (res.headers.get("content-type") || "").toLowerCase();

  if (useStream && ctype.includes("text/event-stream") && res.body?.getReader) {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || "";
      processSseLines(lines, onChunk);
    }

    buffer += decoder.decode();
    if (buffer.trim()) {
      processSseLines(buffer.split(/\r?\n/), onChunk);
    }
    return;
  }

  const text = await res.text();
  if (ctype.includes("application/json")) {
    const data = JSON.parse(text);
    if (data?.error) throw new Error(data.error?.message || "API error");
    const reply =
      data?.choices?.[0]?.message?.content ??
      data?.choices?.[0]?.text ??
      data?.reply ??
      data?.text ??
      "";
    if (typeof reply === "string" && reply) onChunk(reply);
    return;
  }
  if (text) onChunk(text);
}
