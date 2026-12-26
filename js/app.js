/* ============================================================================
   NOVA AI — Application Orchestrator, Turn Pipeline & Event Wiring (v1.0.2)
   ============================================================================ */

import {
  APP_VERSION,
  DEFAULT_DIRECT_ENDPOINT,
  DIRECT_NOTICE_KEY,
  DRAFT_KEY,
  MAX_CONTEXT_MESSAGES,
  MAX_IMPORT_BYTES,
  PERSONA_PROMPTS
} from "./config.js";
import { state, el, initDomRefs } from "./state.js";
import {
  closeConfirm,
  copyText,
  deriveTitle,
  downloadBlob,
  isDesktop,
  isSafeId,
  nowMs,
  openConfirm,
  safeFilename,
  sanitizeHttpUrl,
  setOrbState,
  showToast,
  uid
} from "./utils.js";
import { renderMarkdownBlocks } from "./markdown.js";
import {
  loadLocalData,
  loadSettings,
  mergeThreadLists,
  normalizeThread,
  notifyIfTruncated,
  registerStorageHooks,
  saveLocalData,
  saveSettings,
  saveStreamingDraftSync,
  scheduleCloudSync,
  syncWithCloud
} from "./storage.js";
import {
  checkExistingPuterSession,
  ensurePuterSignedInFromGesture,
  extractPuterFullText,
  extractPuterStreamText,
  formatAiError,
  handleSignOut,
  loadPuterModelsIfNeeded,
  registerProviderHooks,
  streamOpenAICompatible,
  updateAccountUI,
  updateHeaderStatus
} from "./providers.js";
import {
  initSpeechRecognition,
  registerVoiceHooks,
  stopListening,
  stopSpeech,
  toggleListening,
  toggleSpeakMessage
} from "./voice.js";
import {
  applySettingsToDOM,
  autoResizeComposer,
  bindViewportResizeFix,
  closeGuide,
  closeMobileOverlays,
  closeSettings,
  getActiveThread,
  openGuide,
  openSettings,
  renderActiveChat,
  renderActiveChatAndGetMsgContent,
  renderSidebar,
  scrollChatToBottom,
  syncResponsiveSidebarDefault,
  systemLightQuery,
  toggleSidebar,
  updateSendButtonState
} from "./ui.js";

function setStreamingUI(active) {
  state.isStreaming = active;
  el.sendIcon.classList.toggle("hidden", active);
  el.stopIcon.classList.toggle("hidden", !active);
  el.sendOrStopBtn.classList.toggle("stop-mode", active);
  el.sendOrStopBtn.setAttribute("aria-label", active ? "Stop generating" : "Send message");
  el.sendOrStopBtn.title = active ? "Stop" : "Send";
  updateSendButtonState();
  if (active) setOrbState("thinking");
  else if (!state.isListening && !state.speakingMsgId) setOrbState("idle");
}

function stopGeneration() {
  if (!state.isStreaming && !state.activeAbort) return;
  state.abortRequested = true;
  state.activeRequestId++;
  state.turnSeq++;
  state.sendLock = false;

  const ctrl = state.activeAbort;
  state.activeAbort = null;
  if (ctrl) {
    try { ctrl.abort("user_stopped"); } catch {}
  }

  const cancelFn = state.activeStreamCancel;
  state.activeStreamCancel = null;
  if (typeof cancelFn === "function") {
    try { cancelFn(); } catch {}
  }

  if (state.renderRafId !== null) {
    cancelAnimationFrame(state.renderRafId);
    state.renderRafId = null;
  }

  const ref = state.activeAssistantRef;
  state.activeAssistantRef = null;
  if (ref?.msg && ref?.thread) {
    ref.msg.content = String(ref.msg.content || "").trim();
    ref.msg.stopped = true;
    ref.msg.error = false;
    ref.thread.updatedAt = nowMs();
    state.localRevision++;
  }
  try { localStorage.removeItem(DRAFT_KEY); } catch {}

  setStreamingUI(false);
  scheduleCloudSync(false);
  renderSidebar();
  renderActiveChat();
}

function buildApiPayload(thread, excludeTrailingAssistant = false) {
  const list = excludeTrailingAssistant ? thread.messages.slice(0, -1) : thread.messages;
  const clean = list
    .filter((m) => !m.error && m.content.trim().length > 0)
    .slice(-MAX_CONTEXT_MESSAGES)
    .map((m) => ({ role: m.role === "user" ? "user" : "assistant", content: m.content }));
  const systemPrompt = PERSONA_PROMPTS[state.settings.persona] || PERSONA_PROMPTS.balanced;
  return [{ role: "system", content: systemPrompt }, ...clean];
}

function showDirectDisclosureOnce() {
  try {
    if (localStorage.getItem(DIRECT_NOTICE_KEY)) return;
    localStorage.setItem(DIRECT_NOTICE_KEY, "1");
  } catch {}
  showToast("Using text.pollinations.ai — switch provider anytime in Settings.", "info", 3800);
}

async function runAssistantTurn(thread, assistantMsg) {
  const reqId = ++state.activeRequestId;
  const provider = state.settings.provider;
  const controller = new AbortController();
  state.activeAbort = controller;
  state.activeStreamCancel = null;
  state.activeAssistantRef = { thread, msg: assistantMsg };
  state.abortRequested = false;
  state.lastStreamSaveTs = nowMs();

  setStreamingUI(true);
  const contentEl = renderActiveChatAndGetMsgContent(assistantMsg.id);
  let accumulated = "";

  const appendChunk = (chunkText) => {
    if (reqId !== state.activeRequestId || state.abortRequested) return;
    accumulated += chunkText;
    assistantMsg.content = accumulated;
    if (state.renderRafId === null) {
      state.renderRafId = requestAnimationFrame(() => {
        state.renderRafId = null;
        if (reqId !== state.activeRequestId) return;
        if (contentEl) contentEl.innerHTML = renderMarkdownBlocks(accumulated);
        if (state.userNearBottom) scrollChatToBottom(false);
        const ts = nowMs();
        if (ts - state.lastStreamSaveTs > 1000) {
          state.lastStreamSaveTs = ts;
          saveStreamingDraftSync(thread.id, assistantMsg);
          saveLocalData();
        }
      });
    }
  };

  try {
    const payload = buildApiPayload(thread, true);

    if (provider === "direct") {
      showDirectDisclosureOnce();
      await streamOpenAICompatible(
        DEFAULT_DIRECT_ENDPOINT,
        payload,
        state.settings.model || "openai",
        state.settings.streaming,
        controller.signal,
        appendChunk
      );
    } else if (provider === "worker") {
      const safeEndpoint = sanitizeHttpUrl(state.settings.workerUrl);
      if (!safeEndpoint) throw new Error("Set a valid HTTPS Cloudflare Worker URL in Settings.");
      await streamOpenAICompatible(
        safeEndpoint,
        payload,
        state.settings.model || "",
        state.settings.streaming,
        controller.signal,
        appendChunk
      );
    } else {
      const options = {
        stream: Boolean(state.settings.streaming),
        signal: controller.signal
      };
      if (state.settings.model) options.model = state.settings.model;

      const response = await puter.ai.chat(payload, options);
      if (reqId !== state.activeRequestId || state.abortRequested) {
        throw Object.assign(new Error("ABORTED"), { isAbort: true });
      }

      if (response && typeof response[Symbol.asyncIterator] === "function") {
        const iterator = response[Symbol.asyncIterator]();
        if (typeof iterator.return === "function") {
          state.activeStreamCancel = () => { iterator.return().catch(() => {}); };
        }
        while (true) {
          const { value, done } = await iterator.next();
          if (reqId !== state.activeRequestId || state.abortRequested) {
            throw Object.assign(new Error("ABORTED"), { isAbort: true });
          }
          if (done) break;
          if (value?.type === "error") {
            throw new Error(value.message || "AI stream error");
          }
          if (value?.type && value.type !== "text") continue;
          const chunkText = extractPuterStreamText(value);
          if (chunkText) appendChunk(chunkText);
        }
      } else {
        const full = extractPuterFullText(response);
        if (full) appendChunk(full);
      }
    }

    if (reqId !== state.activeRequestId || state.abortRequested) {
      throw Object.assign(new Error("ABORTED"), { isAbort: true });
    }

    if (state.renderRafId !== null) {
      cancelAnimationFrame(state.renderRafId);
      state.renderRafId = null;
    }
    assistantMsg.content = accumulated.trim() || "No response received. Tap Retry.";
    assistantMsg.error = !accumulated.trim();
    assistantMsg.stopped = false;
    thread.updatedAt = nowMs();
    state.localRevision++;
  } catch (err) {
    if (state.renderRafId !== null) {
      cancelAnimationFrame(state.renderRafId);
      state.renderRafId = null;
    }
    const aborted =
      err?.isAbort || err?.name === "AbortError" || state.abortRequested || reqId !== state.activeRequestId;
    if (aborted) {
      if (reqId === state.activeRequestId) {
        assistantMsg.content = accumulated.trim();
        assistantMsg.stopped = true;
        assistantMsg.error = false;
        thread.updatedAt = nowMs();
        state.localRevision++;
      }
    } else if (reqId === state.activeRequestId) {
      assistantMsg.content = formatAiError(err, provider);
      assistantMsg.error = true;
      assistantMsg.stopped = false;
      thread.updatedAt = nowMs();
      state.localRevision++;
    }
  } finally {
    try { localStorage.removeItem(DRAFT_KEY); } catch {}
    if (state.activeAbort === controller) state.activeAbort = null;
    if (reqId === state.activeRequestId) {
      state.activeAssistantRef = null;
      state.activeStreamCancel = null;
      setStreamingUI(false);
      scheduleCloudSync(false);
      renderSidebar();
      renderActiveChat();
      if (state.userNearBottom) scrollChatToBottom(false);
    } else if (state.pendingSyncAfterCurrent && !state.isStreaming && !state.sendLock) {
      state.pendingSyncAfterCurrent = false;
      syncWithCloud(false);
    }
  }
}

function ensureThreadWithPrompt(promptText) {
  let thread = getActiveThread();
  if (!thread) {
    const ts = nowMs();
    thread = { id: uid(), title: deriveTitle(promptText), createdAt: ts, updatedAt: ts, messages: [] };
    state.threads.unshift(thread);
    state.activeThreadId = thread.id;
  }
  return thread;
}

async function handleSendPrompt(rawText) {
  const text = String(rawText ?? "").trim();
  if (!text || !state.bootReady || state.isStreaming || state.sendLock) return;

  const turnId = ++state.turnSeq;
  state.sendLock = true;
  updateSendButtonState();
  stopListening();
  stopSpeech();

  try {
    if (state.settings.provider === "puter") {
      await ensurePuterSignedInFromGesture();
      if (state.isStreaming || state.turnSeq !== turnId) return;
    } else if (state.settings.provider === "worker" && !sanitizeHttpUrl(state.settings.workerUrl)) {
      showToast("Set a valid HTTPS Worker URL in Settings first.", "error", 3400);
      openSettings();
      return;
    }

    const thread = ensureThreadWithPrompt(text);
    if (thread.messages.length === 0) thread.title = deriveTitle(text);

    const ts = nowMs();
    const userMsg = { id: uid(), role: "user", content: text, createdAt: ts, stopped: false, error: false };
    const assistantMsg = { id: uid(), role: "assistant", content: "", createdAt: ts + 1, stopped: false, error: false };

    thread.messages.push(userMsg, assistantMsg);
    thread.updatedAt = ts + 1;
    state.localRevision++;

    el.composerInput.value = "";
    autoResizeComposer();
    state.userNearBottom = true;

    const sendEpoch = state.authEpoch;
    const sendRevision = state.localRevision;
    await saveLocalData();

    if (
      state.authEpoch !== sendEpoch ||
      state.localRevision !== sendRevision ||
      state.turnSeq !== turnId ||
      !state.threads.some((t) => t.id === thread.id)
    ) {
      return;
    }

    renderSidebar();
    await runAssistantTurn(thread, assistantMsg);
  } catch (err) {
    showToast(err?.message || "Could not send message.", "error", 3600);
  } finally {
    if (state.turnSeq === turnId) {
      state.sendLock = false;
      updateSendButtonState();
    }
  }
}

async function handleRetryLatest() {
  if (!state.bootReady || state.isStreaming || state.sendLock) return;
  const thread = getActiveThread();
  if (!thread || thread.messages.length < 2) return;
  const lastMsg = thread.messages[thread.messages.length - 1];
  if (lastMsg.role !== "assistant") return;

  const targetThreadId = thread.id;
  const turnId = ++state.turnSeq;
  state.sendLock = true;
  updateSendButtonState();
  stopSpeech();

  try {
    if (state.settings.provider === "puter") {
      await ensurePuterSignedInFromGesture();
      if (state.isStreaming || state.turnSeq !== turnId || getActiveThread()?.id !== targetThreadId) return;
    }
    const currentThread = state.threads.find((t) => t.id === targetThreadId);
    if (!currentThread) return;
    const retryMsg = currentThread.messages[currentThread.messages.length - 1];
    if (!retryMsg || retryMsg.role !== "assistant") return;

    retryMsg.content = "";
    retryMsg.error = false;
    retryMsg.stopped = false;
    retryMsg.createdAt = nowMs();
    currentThread.updatedAt = retryMsg.createdAt;
    state.localRevision++;
    state.userNearBottom = true;

    await runAssistantTurn(currentThread, retryMsg);
  } catch (err) {
    showToast(err?.message || "Retry failed.", "error", 3400);
  } finally {
    if (state.turnSeq === turnId) {
      state.sendLock = false;
      updateSendButtonState();
    }
  }
}

function createNewThread({ switchFocus = true } = {}) {
  if (state.sendLock && !state.isStreaming) return;
  stopGeneration();
  stopSpeech();
  stopListening();
  state.activeThreadId = null;
  saveLocalData();
  renderSidebar();
  renderActiveChat();
  closeMobileOverlays();
  if (switchFocus && isDesktop()) el.composerInput.focus();
}

function selectThread(threadId) {
  if (state.sendLock && !state.isStreaming) return;
  if (state.activeThreadId === threadId) {
    closeMobileOverlays();
    return;
  }
  stopGeneration();
  stopSpeech();
  stopListening();
  state.activeThreadId = threadId;
  saveLocalData();
  renderSidebar();
  renderActiveChat();
  closeMobileOverlays();
}

async function deleteThread(threadId) {
  if (!isSafeId(threadId)) return;
  if (state.sendLock && !state.isStreaming) {
    showToast("Please wait a moment before deleting.", "info");
    return;
  }
  const target = state.threads.find((t) => t.id === threadId);
  if (!target) return;

  const ok = await openConfirm("Delete chat?", `"${target.title}" will be permanently removed.`, "Delete");
  if (!ok) return;
  if (state.sendLock && !state.isStreaming) return;

  if (state.activeThreadId === threadId) {
    stopGeneration();
    stopSpeech();
    stopListening();
  }
  state.deletedIds[threadId] = nowMs();
  state.threads = state.threads.filter((t) => t.id !== threadId);
  if (state.activeThreadId === threadId) {
    state.activeThreadId = state.threads[0]?.id || null;
  }
  state.localRevision++;
  scheduleCloudSync(true);
  renderSidebar();
  renderActiveChat();
  showToast("Chat deleted.");
}

function exportThreadMarkdown(threadId) {
  const thread = state.threads.find((t) => t.id === threadId);
  if (!thread) return;
  const lines = [`# ${thread.title}`, ``, `_Exported from NOVA AI on ${new Date().toLocaleString()}_`, ``];
  for (const msg of thread.messages) {
    lines.push(`## ${msg.role === "user" ? "You" : "NOVA AI"}`, ``, msg.content || "_(empty)_", ``);
  }
  downloadBlob(`${safeFilename(thread.title)}.md`, lines.join("\n"), "text/markdown;charset=utf-8");
  showToast("Exported Markdown.", "success");
}

function exportAllJson() {
  const safeSettings = { ...state.settings, workerUrl: "" };
  const backup = {
    app: "NOVA AI",
    version: APP_VERSION,
    exportedAt: new Date().toISOString(),
    settings: safeSettings,
    threads: state.threads
  };
  downloadBlob(
    `nova-ai-backup-${new Date().toISOString().slice(0, 10)}.json`,
    JSON.stringify(backup, null, 2),
    "application/json;charset=utf-8"
  );
  showToast("Backup downloaded.", "success");
}

async function handleImportBackup(file) {
  if (!file) return;
  if (state.isStreaming || state.sendLock) {
    showToast("Wait for the current reply to finish before importing.", "info");
    el.importFileInput.value = "";
    return;
  }
  if (file.size > MAX_IMPORT_BYTES) {
    showToast("Backup too large (max 5 MB).", "error");
    el.importFileInput.value = "";
    return;
  }
  try {
    const parsed = JSON.parse(await file.text());
    if (!parsed || !Array.isArray(parsed.threads)) {
      throw new Error("Invalid backup format.");
    }
    const stats = { truncatedMessages: 0, truncatedChars: 0 };
    const incoming = parsed.threads.map((t) => normalizeThread(t, stats)).filter(Boolean);
    if (!incoming.length) throw new Error("No valid chats found.");

    const ok = await openConfirm(
      "Import backup?",
      `Merge ${incoming.length} chat(s) from "${file.name}"? Newer timestamps win; previously deleted chats stay deleted.`,
      "Import"
    );
    if (!ok) return;
    if (state.isStreaming || state.sendLock) {
      showToast("Cannot import while replying.", "info");
      return;
    }

    state.threads = mergeThreadLists(state.threads, incoming, state.deletedIds, stats);
    if (!state.activeThreadId && state.threads[0]) {
      state.activeThreadId = state.threads[0].id;
    }
    state.localRevision++;
    scheduleCloudSync(true);
    renderSidebar();
    renderActiveChat();
    notifyIfTruncated(stats, "import");
    showToast(`Merged ${incoming.length} chat(s).`, "success");
  } catch (err) {
    showToast(`Import failed: ${err?.message || "Invalid JSON"}`, "error", 3600);
  } finally {
    el.importFileInput.value = "";
  }
}

async function clearAllChats() {
  if (!state.threads.length) {
    showToast("No chats to clear.");
    return;
  }
  if (state.sendLock && !state.isStreaming) {
    showToast("Please wait a moment before clearing chats.", "info");
    return;
  }
  const ok = await openConfirm(
    "Clear all chats?",
    "Removes all chats on this device (and marks them deleted for cloud sync).",
    "Clear all"
  );
  if (!ok) return;
  if (state.sendLock && !state.isStreaming) return;

  stopGeneration();
  stopSpeech();
  stopListening();

  const ts = nowMs();
  for (const t of state.threads) {
    if (isSafeId(t.id)) state.deletedIds[t.id] = ts;
  }
  state.threads = [];
  state.activeThreadId = null;
  state.localRevision++;
  scheduleCloudSync(true);
  renderSidebar();
  renderActiveChat();
  showToast("All chats cleared.");
}

function bindEvents() {
  el.sidebarToggleBtn.addEventListener("click", toggleSidebar);
  el.sidebarCloseBtn.addEventListener("click", closeMobileOverlays);
  el.backdrop.addEventListener("click", closeMobileOverlays);
  el.sidebarNewChatBtn.addEventListener("click", () => createNewThread());
  el.headerNewChatBtn.addEventListener("click", () => createNewThread());
  el.modelPillBtn.addEventListener("click", openSettings);
  el.openSettingsBtn.addEventListener("click", openSettings);
  el.closeSettingsBtn.addEventListener("click", closeSettings);
  el.openGuideBtn.addEventListener("click", openGuide);
  el.closeGuideBtn.addEventListener("click", closeGuide);
  el.guideDoneBtn.addEventListener("click", closeGuide);

  el.guideModal.addEventListener("click", (e) => {
    if (e.target === el.guideModal) closeGuide();
  });
  el.confirmModal.addEventListener("click", (e) => {
    if (e.target === el.confirmModal) closeConfirm(false);
  });
  el.confirmCancelBtn.addEventListener("click", () => closeConfirm(false));
  el.confirmOkBtn.addEventListener("click", () => closeConfirm(true));

  el.guideModal.querySelectorAll("[data-guide-tab]").forEach((tab) => {
    tab.addEventListener("click", () => {
      const target = tab.dataset.guideTab;
      el.guideModal.querySelectorAll("[data-guide-tab]").forEach((t) => t.classList.toggle("active", t === tab));
      el.guideModal.querySelectorAll("[data-guide-panel]").forEach((p) =>
        p.classList.toggle("active", p.dataset.guidePanel === target)
      );
    });
  });

  el.threadSearchInput.addEventListener("input", () => {
    state.searchQuery = el.threadSearchInput.value;
    renderSidebar();
  });

  el.threadList.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-action]");
    if (!btn) return;
    const { action, threadId } = btn.dataset;
    if (action === "select-thread") selectThread(threadId);
    else if (action === "export-thread") exportThreadMarkdown(threadId);
    else if (action === "delete-thread") deleteThread(threadId);
  });

  el.chatInner.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-action]");
    if (!btn) return;
    const action = btn.dataset.action;

    if (action === "starter-prompt") {
      handleSendPrompt(btn.dataset.prompt || "");
    } else if (action === "copy-code") {
      const codeEl = btn.closest(".code-card")?.querySelector("pre code");
      const ok = await copyText(codeEl ? codeEl.textContent : "");
      btn.textContent = ok ? "Copied ✓" : "Failed";
      setTimeout(() => (btn.textContent = "Copy"), 1400);
    } else if (action === "copy-msg") {
      const msg = getActiveThread()?.messages.find((m) => m.id === btn.dataset.msgId);
      if (!msg) return;
      const ok = await copyText(msg.content);
      const span = btn.querySelector("span");
      if (span) span.textContent = ok ? "Copied ✓" : "Failed";
      setTimeout(() => {
        if (span) span.textContent = "Copy";
      }, 1400);
    } else if (action === "listen") {
      const msg = getActiveThread()?.messages.find((m) => m.id === btn.dataset.msgId);
      if (msg) toggleSpeakMessage(msg.id, msg.content);
    } else if (action === "retry") {
      handleRetryLatest();
    }
  });

  el.chatScroll.addEventListener(
    "scroll",
    () => {
      const distance = el.chatScroll.scrollHeight - el.chatScroll.scrollTop - el.chatScroll.clientHeight;
      state.userNearBottom = distance < 120;
      el.scrollBottomBtn.classList.toggle(
        "show",
        !state.userNearBottom && Boolean(getActiveThread()?.messages.length)
      );
    },
    { passive: true }
  );

  el.scrollBottomBtn.addEventListener("click", () => {
    state.userNearBottom = true;
    scrollChatToBottom(true);
  });

  el.composerForm.addEventListener("submit", (e) => {
    e.preventDefault();
    if (state.isStreaming) {
      stopGeneration();
      return;
    }
    handleSendPrompt(el.composerInput.value);
  });

  el.composerInput.addEventListener("input", () => {
    autoResizeComposer();
    updateSendButtonState();
  });

  el.composerInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing && window.innerWidth >= 768) {
      e.preventDefault();
      if (!state.isStreaming && !state.sendLock) handleSendPrompt(el.composerInput.value);
    }
  });

  el.micBtn.addEventListener("click", toggleListening);

  el.accountAuthBtn.addEventListener("click", async () => {
    if (!state.bootReady) return;
    if (state.isStreaming || state.sendLock) {
      showToast("Wait for the current reply to finish before changing accounts.", "info");
      return;
    }
    if (state.user) {
      await handleSignOut();
    } else {
      try {
        await ensurePuterSignedInFromGesture();
        showToast(`Cloud sync active (${state.user.username}).`, "success");
      } catch (err) {
        showToast(err?.message || "Sign-in cancelled.", "error", 3600);
      }
    }
  });

  el.themeSegmented.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-theme-choice]");
    if (!btn) return;
    state.settings.theme = btn.dataset.themeChoice;
    saveSettings();
    applySettingsToDOM();
  });

  el.fontSegmented.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-font-choice]");
    if (!btn) return;
    state.settings.fontSize = btn.dataset.fontChoice;
    saveSettings();
    applySettingsToDOM();
  });

  el.providerSelect.addEventListener("change", () => {
    state.settings.provider = el.providerSelect.value;
    state.settings.model = "";
    saveSettings();
    if (state.settings.provider === "puter") loadPuterModelsIfNeeded();
    applySettingsToDOM();
  });

  el.workerUrlInput.addEventListener("input", () => {
    state.settings.workerUrl = el.workerUrlInput.value.trim().slice(0, 300);
    saveSettings();
    updateHeaderStatus();
  });

  el.modelSelect.addEventListener("change", () => {
    const val = el.modelSelect.value;
    if (val === "__custom__") {
      el.customModelInput.classList.remove("hidden");
      el.customModelInput.focus();
      state.settings.model = el.customModelInput.value.trim();
    } else {
      el.customModelInput.classList.add("hidden");
      state.settings.model = val;
    }
    saveSettings();
    applySettingsToDOM();
  });

  el.customModelInput.addEventListener("input", () => {
    state.settings.model = el.customModelInput.value.trim().slice(0, 100);
    saveSettings();
    el.modelPillBtn.textContent = state.settings.model ? state.settings.model.slice(0, 16) : "Auto";
  });

  el.personaSelect.addEventListener("change", () => {
    state.settings.persona = el.personaSelect.value;
    saveSettings();
  });

  el.voiceLangSelect.addEventListener("change", () => {
    state.settings.voiceLang = el.voiceLangSelect.value;
    saveSettings();
  });

  el.streamToggle.addEventListener("click", () => {
    state.settings.streaming = !state.settings.streaming;
    saveSettings();
    applySettingsToDOM();
  });

  el.syncNowBtn.addEventListener("click", () => syncWithCloud(true));
  el.exportAllBtn.addEventListener("click", exportAllJson);
  el.importAllBtn.addEventListener("click", () => el.importFileInput.click());
  el.importFileInput.addEventListener("change", (e) => handleImportBackup(e.target.files?.[0]));
  el.clearAllBtn.addEventListener("click", clearAllChats);

  if (typeof systemLightQuery.addEventListener === "function") {
    systemLightQuery.addEventListener("change", () => {
      if (state.settings.theme === "system") applySettingsToDOM();
    });
  }

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (el.confirmModal.classList.contains("open")) closeConfirm(false);
      else if (el.guideModal.classList.contains("open")) closeGuide();
      else if (el.settingsDrawer.classList.contains("open")) closeSettings();
      else if (!isDesktop() && el.appShell.dataset.sidebar === "open") closeMobileOverlays();
      else if (state.isStreaming) stopGeneration();
      else if (state.isListening || state.isSpeechStarting) stopListening();
      else if (state.speakingMsgId) stopSpeech();
    } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "o") {
      e.preventDefault();
      createNewThread();
    }
  });

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      stopListening();
      stopSpeech();
      const thread = getActiveThread();
      const lastMsg = thread?.messages?.[thread.messages.length - 1];
      if (state.isStreaming && lastMsg?.role === "assistant") {
        saveStreamingDraftSync(thread.id, lastMsg);
        saveLocalData();
      }
    } else if (state.user && !state.isStreaming && !state.sendLock) {
      checkExistingPuterSession();
    }
  });

  window.addEventListener("pagehide", () => {
    const thread = getActiveThread();
    const lastMsg = thread?.messages?.[thread.messages.length - 1];
    if (state.isStreaming && lastMsg?.role === "assistant") {
      saveStreamingDraftSync(thread.id, lastMsg);
      if (state.activeAbort) {
        try { state.activeAbort.abort("pagehide"); } catch {}
      }
    }
    stopSpeech();
    stopListening();
  });
}

async function init() {
  initDomRefs();

  registerStorageHooks({
    onRenderSidebar: renderSidebar,
    onRenderActiveChat: renderActiveChat
  });
  registerVoiceHooks({
    onInputChanged: () => {
      autoResizeComposer();
      updateSendButtonState();
    }
  });
  registerProviderHooks({
    onStopGeneration: stopGeneration,
    onRenderSidebar: renderSidebar,
    onRenderActiveChat: renderActiveChat,
    onApplySettings: applySettingsToDOM
  });

  loadSettings();
  applySettingsToDOM();
  syncResponsiveSidebarDefault();
  bindViewportResizeFix();
  initSpeechRecognition();
  bindEvents();
  renderSidebar();
  renderActiveChat();
  updateSendButtonState();
  updateAccountUI();

  if ("speechSynthesis" in window) {
    window.speechSynthesis.getVoices();
    window.speechSynthesis.addEventListener?.("voiceschanged", () => {
      window.speechSynthesis.getVoices();
    });
  }

  await loadLocalData();
  state.bootReady = true;
  renderSidebar();
  renderActiveChat();

  if (typeof puter !== "undefined" && puter.ai && puter.auth) {
    checkExistingPuterSession();
  } else {
    window.addEventListener("load", () => checkExistingPuterSession(), { once: true });
    setTimeout(() => {
      if (!state.sdkReady) checkExistingPuterSession();
    }, 1200);
  }
}

init();
