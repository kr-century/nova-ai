/* ============================================================================
   NOVA AI — Local Storage (IndexedDB + localStorage newest-wins),
   Legacy v2 Migration, and Hardened Optional Puter Cloud Sync
   ============================================================================ */

import {
  CLOUD_KV_KEY,
  DEFAULT_KV_MAX_BYTES,
  DEFAULT_SETTINGS,
  DEFAULT_WORKER_URL,
  DRAFT_KEY,
  IDB_NAME,
  IDB_STORE,
  KV_OVERHEAD_MARGIN,
  LEGACY_PREFIX,
  LEGACY_SETTINGS_KEY,
  MAX_MESSAGE_CHARS,
  MAX_MESSAGES_PER_THREAD,
  MAX_THREADS_LIMIT,
  PERSONA_PROMPTS,
  SETTINGS_KEY,
  STORAGE_PREFIX,
  TOMBSTONE_TTL_MS
} from "./config.js";
import { state, el } from "./state.js";
import {
  clampTimestamp,
  formatBytes,
  getPlainDeletedObject,
  isSafeId,
  nowMs,
  showToast,
  uid,
  utf8ByteLength
} from "./utils.js";

const hooks = {
  onRenderSidebar: () => {},
  onRenderActiveChat: () => {}
};

const IDB_OPEN_TIMEOUT_MS = 1500;

export function registerStorageHooks(nextHooks) {
  Object.assign(hooks, nextHooks);
}

export function getAccountKeySuffix() {
  if (state.user && isSafeId(state.user.uuid)) {
    return `uuid_${state.user.uuid.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
  }
  return "guest";
}

export function getLocalDataKey() {
  return `${STORAGE_PREFIX}_data_${getAccountKeySuffix()}`;
}

function openIDB() {
  if (state.idbPromise) return state.idbPromise;
  if (typeof indexedDB === "undefined") {
    state.idbPromise = Promise.resolve(null);
    return state.idbPromise;
  }
  state.idbPromise = new Promise((resolve) => {
    let settled = false;
    let timer = null;
    const settle = (value) => {
      if (settled) return;
      settled = true;
      if (timer !== null) clearTimeout(timer);
      resolve(value);
    };

    timer = setTimeout(() => settle(null), IDB_OPEN_TIMEOUT_MS);

    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => settle(req.result);
      req.onerror = () => settle(null);
      req.onblocked = () => settle(null);
    } catch {
      settle(null);
    }
  });
  return state.idbPromise;
}

async function idbGet(key) {
  const db = await openIDB();
  if (!db) return { ok: false, value: null };
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, "readonly");
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => resolve({ ok: true, value: req.result ?? null });
      req.onerror = () => resolve({ ok: false, value: null });
    } catch {
      resolve({ ok: false, value: null });
    }
  });
}

async function idbSet(key, value) {
  const db = await openIDB();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).put(value, key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

async function idbDelete(key) {
  const db = await openIDB();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).delete(key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export function normalizeMessage(msg, seenIds, stats = null) {
  if (!msg || typeof msg !== "object") return null;
  const role = msg.role === "user" ? "user" : msg.role === "assistant" ? "assistant" : null;
  if (!role) return null;
  let id = isSafeId(msg.id) ? msg.id : uid();
  if (seenIds) {
    if (seenIds.has(id)) id = uid();
    seenIds.add(id);
  }
  let content = typeof msg.content === "string" ? msg.content : "";
  if (content.length > MAX_MESSAGE_CHARS) {
    content = `${content.slice(0, MAX_MESSAGE_CHARS)}\n\n[…truncated]`;
    if (stats) stats.truncatedChars++;
  }
  return {
    id,
    role,
    content,
    createdAt: clampTimestamp(msg.createdAt),
    stopped: Boolean(msg.stopped),
    error: Boolean(msg.error)
  };
}

export function normalizeThread(thread, stats = null) {
  if (!thread || typeof thread !== "object") return null;
  if (!isSafeId(thread.id)) return null;
  const seenMsgIds = new Set();
  const rawMessages = Array.isArray(thread.messages) ? thread.messages : [];
  if (rawMessages.length > MAX_MESSAGES_PER_THREAD && stats) {
    stats.truncatedMessages += rawMessages.length - MAX_MESSAGES_PER_THREAD;
  }
  const messages = rawMessages
    .slice(-MAX_MESSAGES_PER_THREAD)
    .map((m) => normalizeMessage(m, seenMsgIds, stats))
    .filter(Boolean);
  const createdAt = clampTimestamp(thread.createdAt);
  const updatedAt = Math.max(createdAt, clampTimestamp(thread.updatedAt, createdAt));
  return {
    id: thread.id,
    title: typeof thread.title === "string" && thread.title.trim() ? thread.title.trim().slice(0, 100) : "New chat",
    createdAt,
    updatedAt,
    messages
  };
}

export function sanitizeDeletedIds(raw) {
  const out = Object.create(null);
  if (!raw || typeof raw !== "object") return out;
  const cutoff = nowMs() - TOMBSTONE_TTL_MS;
  for (const key of Object.keys(raw)) {
    const val = raw[key];
    if (isSafeId(key) && Number.isFinite(val) && val >= cutoff) {
      out[key] = clampTimestamp(val);
    }
  }
  return out;
}

export function notifyIfTruncated(stats, contextLabel) {
  if (!stats) return;
  if (stats.truncatedMessages > 0 || stats.truncatedChars > 0) {
    showToast(
      `Some long history items were trimmed to safety limits during ${contextLabel}.`,
      "info",
      4200
    );
  }
}

export function mergeThreadLists(listA, listB, deletedIds, stats = null) {
  const byId = new Map();
  const all = [...listA, ...listB];

  for (const raw of all) {
    const t = normalizeThread(raw, stats);
    if (!t) continue;
    const prev = byId.get(t.id);
    if (!prev) {
      byId.set(t.id, t);
      continue;
    }

    const msgMap = new Map();
    for (const m of prev.messages) msgMap.set(m.id, m);
    for (const m of t.messages) {
      const existing = msgMap.get(m.id);
      if (!existing) {
        msgMap.set(m.id, m);
      } else if (m.content.length > existing.content.length && !m.error) {
        msgMap.set(m.id, m);
      }
    }

    const sortedMsgs = Array.from(msgMap.values()).sort(
      (a, b) => a.createdAt - b.createdAt || (a.role === "user" ? -1 : 1)
    );
    if (sortedMsgs.length > MAX_MESSAGES_PER_THREAD && stats) {
      stats.truncatedMessages += sortedMsgs.length - MAX_MESSAGES_PER_THREAD;
    }

    const newerMeta = t.updatedAt >= prev.updatedAt ? t : prev;
    byId.set(t.id, {
      id: t.id,
      title: newerMeta.title,
      createdAt: Math.min(prev.createdAt, t.createdAt),
      updatedAt: Math.max(prev.updatedAt, t.updatedAt),
      messages: sortedMsgs.slice(-MAX_MESSAGES_PER_THREAD)
    });
  }

  const survivors = [];
  for (const thread of byId.values()) {
    const delAt = deletedIds[thread.id];
    if (delAt && delAt >= thread.updatedAt) continue;
    survivors.push(thread);
  }

  return survivors.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_THREADS_LIMIT);
}

export function mergeCloudPayload(localThreads, localDeleted, cloudPayload, stats = null) {
  const mergedDeleted = sanitizeDeletedIds(localDeleted);
  const cloudDeleted = sanitizeDeletedIds(cloudPayload?.deletedIds);
  for (const id of Object.keys(cloudDeleted)) {
    if (!mergedDeleted[id] || cloudDeleted[id] > mergedDeleted[id]) {
      mergedDeleted[id] = cloudDeleted[id];
    }
  }
  const cloudThreads = Array.isArray(cloudPayload?.threads) ? cloudPayload.threads : [];
  return {
    threads: mergeThreadLists(localThreads, cloudThreads, mergedDeleted, stats),
    deletedIds: mergedDeleted
  };
}

export function loadSettings() {
  try {
    let raw = localStorage.getItem(SETTINGS_KEY);
    let migratedFromLegacy = false;
    if (!raw) {
      raw = localStorage.getItem(LEGACY_SETTINGS_KEY);
      if (raw) migratedFromLegacy = true;
    }
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return;
    state.settings = {
      theme: ["dark", "light", "system"].includes(parsed.theme) ? parsed.theme : "dark",
      fontSize: ["small", "normal", "large"].includes(parsed.fontSize) ? parsed.fontSize : "normal",
      provider: ["direct", "worker", "puter"].includes(parsed.provider)
        ? parsed.provider
        : DEFAULT_SETTINGS.provider,
      workerUrl: typeof parsed.workerUrl === "string" ? parsed.workerUrl.trim().slice(0, 300) : DEFAULT_WORKER_URL,
      model: typeof parsed.model === "string" ? parsed.model.trim().slice(0, 100) : "",
      persona: Object.prototype.hasOwnProperty.call(PERSONA_PROMPTS, parsed.persona) ? parsed.persona : "balanced",
      voiceLang: ["auto", "en-IN", "hi-IN"].includes(parsed.voiceLang) ? parsed.voiceLang : "auto",
      streaming: typeof parsed.streaming === "boolean" ? parsed.streaming : true
    };
    if (migratedFromLegacy) {
      saveSettings();
      try { localStorage.removeItem(LEGACY_SETTINGS_KEY); } catch {}
    }
  } catch {
    state.settings = { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings() {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(state.settings));
  } catch {}
}

function tryReadLegacyData() {
  const candidates = [];
  if (state.user?.username) {
    const safeUname = String(state.user.username).replace(/[^a-zA-Z0-9_-]/g, "_");
    candidates.push(`${LEGACY_PREFIX}_data_user_${safeUname}`);
  } else {
    candidates.push(`${LEGACY_PREFIX}_data_guest`);
  }
  for (const legacyKey of candidates) {
    try {
      const raw = localStorage.getItem(legacyKey);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        return { legacyKey, parsed };
      }
    } catch {}
  }
  return null;
}

export async function loadLocalData() {
  const key = getLocalDataKey();
  const epoch = state.authEpoch;
  const stats = { truncatedMessages: 0, truncatedChars: 0 };

  const idbRes = await idbGet(key);
  if (state.authEpoch !== epoch) return;

  const idbParsed = idbRes.ok && idbRes.value && typeof idbRes.value === "object" ? idbRes.value : null;
  let lsParsed = null;
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const candidate = JSON.parse(raw);
      if (candidate && typeof candidate === "object") lsParsed = candidate;
    }
  } catch {}

  const idbTime = Number(idbParsed?.updatedAt) || 0;
  const lsTime = Number(lsParsed?.updatedAt) || 0;
  let parsed = null;
  let needsRepairSave = false;
  let migratedLegacyKey = null;

  if (idbParsed || lsParsed) {
    if (lsTime > idbTime) {
      parsed = lsParsed;
      if (idbRes.ok) {
        state.storageBackend = "idb";
        needsRepairSave = true;
      } else {
        state.storageBackend = "localStorage";
      }
    } else {
      parsed = idbParsed || lsParsed;
      state.storageBackend = idbRes.ok ? "idb" : "localStorage";
    }
  } else {
    const legacy = tryReadLegacyData();
    if (legacy) {
      parsed = legacy.parsed;
      migratedLegacyKey = legacy.legacyKey;
      needsRepairSave = true;
    }
    state.storageBackend = idbRes.ok ? "idb" : "localStorage";
  }

  if (parsed) {
    const threads = Array.isArray(parsed.threads) ? parsed.threads : [];
    const deletedIds = sanitizeDeletedIds(parsed.deletedIds);
    state.threads = mergeThreadLists(threads, [], deletedIds, stats);
    state.deletedIds = deletedIds;
    state.activeThreadId = state.threads.some((t) => t.id === parsed.activeThreadId)
      ? parsed.activeThreadId
      : (state.threads[0]?.id || null);
    try {
      state.localBytes = utf8ByteLength(JSON.stringify(parsed));
    } catch {
      state.localBytes = 0;
    }
  } else {
    state.threads = [];
    state.deletedIds = Object.create(null);
    state.activeThreadId = null;
    state.localBytes = 0;
  }

  let draftApplied = false;
  try {
    const draftRaw = localStorage.getItem(DRAFT_KEY);
    if (draftRaw) {
      const draft = JSON.parse(draftRaw);
      localStorage.removeItem(DRAFT_KEY);
      if (draft?.storageKey === key && isSafeId(draft.threadId) && draft.msg?.id) {
        const target = state.threads.find((t) => t.id === draft.threadId);
        if (target) {
          const idx = target.messages.findIndex((m) => m.id === draft.msg.id);
          const normalized = normalizeMessage(draft.msg, null, stats);
          if (idx >= 0 && normalized && normalized.content.length > target.messages[idx].content.length) {
            target.messages[idx] = normalized;
            target.updatedAt = Math.max(target.updatedAt, nowMs());
            state.localRevision++;
            draftApplied = true;
          }
        }
      }
    }
  } catch {}

  if (needsRepairSave || draftApplied) {
    await saveLocalData(key, epoch);
  }

  if (migratedLegacyKey) {
    try { localStorage.removeItem(migratedLegacyKey); } catch {}
    showToast("Migrated chats from previous version.", "success");
  }

  notifyIfTruncated(stats, migratedLegacyKey ? "migration" : "loading");
  updateStorageStats();
}

export async function saveLocalData(expectedKey = getLocalDataKey(), expectedEpoch = state.authEpoch) {
  if (state.authEpoch !== expectedEpoch) return;

  const payload = {
    version: 2,
    updatedAt: nowMs(),
    activeThreadId: state.activeThreadId,
    threads: state.threads,
    deletedIds: getPlainDeletedObject()
  };

  let serialized = "";
  try {
    serialized = JSON.stringify(payload);
  } catch {
    return;
  }
  state.localBytes = utf8ByteLength(serialized);

  const wroteIdb = await idbSet(expectedKey, payload);
  if (wroteIdb) {
    state.storageBackend = "idb";
    state.storageError = "";
    try { localStorage.removeItem(expectedKey); } catch {}
  } else {
    try {
      localStorage.setItem(expectedKey, serialized);
      state.storageBackend = "localStorage";
      state.storageError = "";
      idbDelete(expectedKey).catch(() => {});
    } catch {
      state.storageBackend = "memory";
      state.storageError = "Storage full. Export a backup and clear old chats.";
      showToast(state.storageError, "error", 4000);
    }
  }
  updateStorageStats();
}

export function saveStreamingDraftSync(threadId, assistantMsg) {
  try {
    localStorage.setItem(
      DRAFT_KEY,
      JSON.stringify({
        storageKey: getLocalDataKey(),
        threadId,
        msg: assistantMsg
      })
    );
  } catch {}
}

export function updateStorageStats() {
  const msgCount = state.threads.reduce((acc, t) => acc + t.messages.length, 0);
  const backendLabel =
    state.storageBackend === "idb"
      ? "IndexedDB"
      : state.storageBackend === "localStorage"
      ? "localStorage"
      : "RAM only";
  el.storageStatsText.textContent = `${state.threads.length} chats • ${msgCount} msgs • ${formatBytes(state.localBytes)} (${backendLabel})`;
  el.storageErrorText.textContent = state.storageError;
  el.storageErrorText.classList.toggle("hidden", !state.storageError);
}

export function updateSyncIndicator() {
  if (!state.user) {
    state.syncStatus = "local";
    el.syncDot.className = "status-dot online";
    el.syncText.textContent = "Auto-saved locally";
    return;
  }
  if (state.syncStatus === "syncing") {
    el.syncDot.className = "status-dot syncing";
    el.syncText.textContent = "Syncing...";
  } else if (state.syncStatus === "synced") {
    el.syncDot.className = "status-dot online";
    el.syncText.textContent = "Cloud synced";
  } else if (state.syncStatus === "error") {
    el.syncDot.className = "status-dot offline";
    el.syncText.textContent = "Sync issue";
  } else {
    el.syncDot.className = "status-dot online";
    el.syncText.textContent = "Signed in";
  }
}

export function scheduleCloudSync(immediate = false) {
  saveLocalData();
  if (!state.user || !state.sdkReady || !state.hasKv) return;
  if (state.syncTimer) {
    clearTimeout(state.syncTimer);
    state.syncTimer = null;
  }
  if (immediate) {
    syncWithCloud(false);
  } else {
    state.syncTimer = setTimeout(() => {
      state.syncTimer = null;
      syncWithCloud(false);
    }, 900);
  }
}

export async function syncWithCloud(showFeedback = false) {
  if (!state.user || !state.sdkReady || !state.hasKv) {
    if (showFeedback) {
      showToast(
        state.user && !state.hasKv
          ? "Cloud KV unavailable right now."
          : "Optional Cloud Sign-in required for cross-device sync.",
        "info"
      );
    }
    return;
  }

  if (state.isStreaming || state.sendLock) {
    state.pendingSyncAfterCurrent = true;
    if (showFeedback) showToast("Will sync after the current response finishes.", "info");
    return;
  }

  if (state.isSyncRunning) {
    state.pendingSyncAfterCurrent = true;
    return;
  }

  const expectedUuid = state.user.uuid;
  const expectedEpoch = state.authEpoch;
  const expectedKey = getLocalDataKey();
  const startRevision = state.localRevision;

  if (!isSafeId(expectedUuid)) return;

  state.isSyncRunning = true;
  state.syncStatus = "syncing";
  updateSyncIndicator();

  try {
    const cloudRaw = await puter.kv.get(CLOUD_KV_KEY);

    if (state.authEpoch !== expectedEpoch || state.user?.uuid !== expectedUuid) return;
    if (state.isStreaming || state.sendLock || state.localRevision !== startRevision) {
      state.pendingSyncAfterCurrent = true;
      return;
    }

    let cloudPayload = null;
    if (cloudRaw !== null && cloudRaw !== undefined) {
      if (typeof cloudRaw === "string" && cloudRaw.trim()) {
        cloudPayload = JSON.parse(cloudRaw);
      } else if (typeof cloudRaw === "object") {
        cloudPayload = cloudRaw;
      }
    }

    const stats = { truncatedMessages: 0, truncatedChars: 0 };
    const merged = mergeCloudPayload(state.threads, state.deletedIds, cloudPayload, stats);

    const cloudObject = {
      version: 2,
      updatedAt: nowMs(),
      threads: merged.threads,
      deletedIds: merged.deletedIds
    };
    const maxBytes = (puter?.kv?.MAX_VALUE_SIZE || DEFAULT_KV_MAX_BYTES) - KV_OVERHEAD_MARGIN;
    const bytes = utf8ByteLength(JSON.stringify(cloudObject));

    if (bytes > maxBytes) {
      showToast("Cloud history exceeds 399 KB limit. Export & delete old chats to resume sync.", "error", 5000);
      throw new Error("cloud_payload_too_large");
    }
    if (bytes > maxBytes * 0.7) {
      showToast(`Cloud sync at ${Math.round((bytes / maxBytes) * 100)}% of 399 KB limit.`, "info", 3800);
    }

    if (state.authEpoch !== expectedEpoch || state.user?.uuid !== expectedUuid) return;
    if (state.isStreaming || state.sendLock || state.localRevision !== startRevision) {
      state.pendingSyncAfterCurrent = true;
      return;
    }

    await puter.kv.set(CLOUD_KV_KEY, cloudObject);

    if (state.authEpoch !== expectedEpoch || state.user?.uuid !== expectedUuid) return;
    if (state.isStreaming || state.sendLock || state.localRevision !== startRevision) {
      state.pendingSyncAfterCurrent = true;
      return;
    }

    state.threads = merged.threads;
    state.deletedIds = merged.deletedIds;
    if (state.activeThreadId && !state.threads.some((t) => t.id === state.activeThreadId)) {
      state.activeThreadId = state.threads[0]?.id || null;
    }

    await saveLocalData(expectedKey, expectedEpoch);

    if (state.authEpoch !== expectedEpoch) return;
    hooks.onRenderSidebar();
    if (!state.isStreaming && !state.sendLock && state.localRevision === startRevision) {
      hooks.onRenderActiveChat();
    }

    notifyIfTruncated(stats, "cloud sync");
    state.syncStatus = "synced";
    if (showFeedback) showToast("Cloud history synced.", "success");
  } catch (err) {
    if (state.authEpoch === expectedEpoch) {
      state.syncStatus = "error";
      if (showFeedback && err?.message !== "cloud_payload_too_large") {
        showToast(`Sync failed: ${err?.message || "Network error"}`, "error", 3600);
      }
    }
  } finally {
    state.isSyncRunning = false;
    if (state.authEpoch === expectedEpoch) {
      updateSyncIndicator();
    }
    if (state.pendingSyncAfterCurrent && !state.isStreaming && !state.sendLock) {
      state.pendingSyncAfterCurrent = false;
      syncWithCloud(false);
    }
  }
}
