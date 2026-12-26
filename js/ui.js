/* ============================================================================
   NOVA AI — UI Rendering, Theme Management & Mobile Viewport Engine
   ============================================================================ */

import { STARTER_CHIPS } from "./config.js";
import { state, el } from "./state.js";
import { getGroupLabel, isDesktop } from "./utils.js";
import { renderMarkdownBlocks } from "./markdown.js";
import { updateStorageStats } from "./storage.js";
import { loadPuterModelsIfNeeded, populateModelSelect, updateHeaderStatus } from "./providers.js";

export const systemLightQuery = window.matchMedia("(prefers-color-scheme: light)");

export function getActiveThread() {
  return state.threads.find((t) => t.id === state.activeThreadId) || null;
}

export function renderSidebar() {
  const q = state.searchQuery.trim().toLowerCase();
  const filtered = state.threads.filter((t) => {
    if (!q) return true;
    return t.title.toLowerCase().includes(q) || t.messages.some((m) => m.content.toLowerCase().includes(q));
  });

  el.threadList.innerHTML = "";
  if (!filtered.length) {
    const empty = document.createElement("div");
    empty.className = "thread-empty";
    empty.textContent = q ? "No matching chats." : "No saved chats yet.";
    el.threadList.appendChild(empty);
    return;
  }

  const groups = new Map();
  for (const t of filtered) {
    const label = getGroupLabel(t.updatedAt);
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(t);
  }

  const frag = document.createDocumentFragment();
  for (const [label, items] of groups.entries()) {
    const heading = document.createElement("div");
    heading.className = "thread-group-label";
    heading.textContent = label;
    frag.appendChild(heading);

    for (const thread of items) {
      const row = document.createElement("div");
      row.className = `thread-item${thread.id === state.activeThreadId ? " active" : ""}`;
      row.setAttribute("role", "listitem");

      const selectBtn = document.createElement("button");
      selectBtn.type = "button";
      selectBtn.className = "thread-select";
      selectBtn.textContent = thread.title;
      selectBtn.dataset.action = "select-thread";
      selectBtn.dataset.threadId = thread.id;
      row.appendChild(selectBtn);

      const actions = document.createElement("div");
      actions.className = "thread-actions";

      const expBtn = document.createElement("button");
      expBtn.type = "button";
      expBtn.className = "thread-action-btn";
      expBtn.title = "Export Markdown";
      expBtn.setAttribute("aria-label", `Export ${thread.title}`);
      expBtn.dataset.action = "export-thread";
      expBtn.dataset.threadId = thread.id;
      expBtn.innerHTML =
        '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>';
      actions.appendChild(expBtn);

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "thread-action-btn delete";
      delBtn.title = "Delete chat";
      delBtn.setAttribute("aria-label", `Delete ${thread.title}`);
      delBtn.dataset.action = "delete-thread";
      delBtn.dataset.threadId = thread.id;
      delBtn.innerHTML =
        '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4h6v2"/></svg>';
      actions.appendChild(delBtn);

      row.appendChild(actions);
      frag.appendChild(row);
    }
  }
  el.threadList.appendChild(frag);
}

export function renderWelcomeView() {
  const wrap = document.createElement("div");
  wrap.className = "welcome";

  const orb = document.createElement("div");
  orb.className = "orb orb-hero";
  orb.id = "heroOrb";
  orb.dataset.state = state.orbState;
  orb.setAttribute("aria-hidden", "true");
  wrap.appendChild(orb);

  const h2 = document.createElement("h2");
  h2.textContent = "NOVA AI";
  wrap.appendChild(h2);

  const pills = document.createElement("div");
  pills.className = "starter-pills";
  for (const item of STARTER_CHIPS) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "starter-pill";
    btn.dataset.action = "starter-prompt";
    btn.dataset.prompt = item.prompt;
    btn.textContent = item.label;
    pills.appendChild(btn);
  }
  wrap.appendChild(pills);
  el.chatInner.appendChild(wrap);
}

export function renderActiveChat() {
  el.chatInner.innerHTML = "";
  const thread = getActiveThread();

  if (!thread || thread.messages.length === 0) {
    renderWelcomeView();
    el.scrollBottomBtn.classList.remove("show");
    return;
  }

  const frag = document.createDocumentFragment();
  const lastIdx = thread.messages.length - 1;

  thread.messages.forEach((msg, idx) => {
    const row = document.createElement("div");
    row.className = `msg-row ${msg.role}`;

    if (msg.role === "user") {
      const bubble = document.createElement("div");
      bubble.className = "user-bubble";
      bubble.textContent = msg.content;
      row.appendChild(bubble);
    } else {
      const wrap = document.createElement("div");
      wrap.className = "assistant-wrap";

      const miniOrb = document.createElement("div");
      miniOrb.className = "orb orb-sm";
      miniOrb.setAttribute("aria-hidden", "true");
      wrap.appendChild(miniOrb);

      const body = document.createElement("div");
      body.className = "assistant-body";

      const content = document.createElement("div");
      content.className = "assistant-content";
      content.dataset.msgContentId = msg.id;

      const isLivePlaceholder = state.isStreaming && idx === lastIdx && !msg.content;
      if (isLivePlaceholder) {
        content.innerHTML = '<div class="typing-dots" aria-label="Thinking"><span></span><span></span><span></span></div>';
      } else if (msg.error) {
        const errBox = document.createElement("div");
        errBox.className = "msg-error";
        errBox.textContent = msg.content;
        content.appendChild(errBox);
      } else if (msg.content) {
        content.innerHTML = renderMarkdownBlocks(msg.content);
      } else if (msg.stopped) {
        const note = document.createElement("div");
        note.className = "msg-meta-note";
        note.textContent = "Stopped.";
        content.appendChild(note);
      }
      body.appendChild(content);

      if (msg.stopped && msg.content) {
        const note = document.createElement("div");
        note.className = "msg-meta-note";
        note.textContent = "Stopped early";
        body.appendChild(note);
      }

      if (!(state.isStreaming && idx === lastIdx)) {
        const bar = document.createElement("div");
        bar.className = "msg-actions";

        if (msg.content && !msg.error) {
          const copyBtn = document.createElement("button");
          copyBtn.type = "button";
          copyBtn.className = "msg-action-btn";
          copyBtn.dataset.action = "copy-msg";
          copyBtn.dataset.msgId = msg.id;
          copyBtn.innerHTML =
            '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg><span>Copy</span>';
          bar.appendChild(copyBtn);

          if ("speechSynthesis" in window) {
            const listenBtn = document.createElement("button");
            listenBtn.type = "button";
            listenBtn.className = `msg-action-btn${state.speakingMsgId === msg.id ? " active" : ""}`;
            listenBtn.dataset.action = "listen";
            listenBtn.dataset.msgId = msg.id;
            listenBtn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg><span>${state.speakingMsgId === msg.id ? "Stop" : "Listen"}</span>`;
            bar.appendChild(listenBtn);
          }
        }

        if (idx === lastIdx) {
          const retryBtn = document.createElement("button");
          retryBtn.type = "button";
          retryBtn.className = "msg-action-btn";
          retryBtn.dataset.action = "retry";
          retryBtn.innerHTML =
            '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/></svg><span>Retry</span>';
          bar.appendChild(retryBtn);
        }

        body.appendChild(bar);
      }

      wrap.appendChild(body);
      row.appendChild(wrap);
    }

    frag.appendChild(row);
  });

  el.chatInner.appendChild(frag);
  scrollChatToBottom(false);
}

export function renderActiveChatAndGetMsgContent(msgId) {
  renderActiveChat();
  const escaped = typeof CSS !== "undefined" && CSS.escape ? CSS.escape(msgId) : msgId;
  return el.chatInner.querySelector(`[data-msg-content-id="${escaped}"]`);
}

export function scrollChatToBottom(smooth = true) {
  el.chatScroll.scrollTo({ top: el.chatScroll.scrollHeight, behavior: smooth ? "smooth" : "auto" });
  el.scrollBottomBtn.classList.remove("show");
}

export function autoResizeComposer() {
  el.composerInput.style.height = "auto";
  el.composerInput.style.height = `${Math.min(el.composerInput.scrollHeight, 140)}px`;
}

export function updateSendButtonState() {
  if (state.isStreaming) {
    el.sendOrStopBtn.disabled = false;
    return;
  }
  el.sendOrStopBtn.disabled = state.sendLock || el.composerInput.value.trim().length === 0;
}

export function applySettingsToDOM() {
  const effectiveTheme =
    state.settings.theme === "system" ? (systemLightQuery.matches ? "light" : "dark") : state.settings.theme;

  document.documentElement.dataset.theme = effectiveTheme;
  document.documentElement.dataset.font = state.settings.fontSize;
  el.metaThemeColor.setAttribute("content", effectiveTheme === "light" ? "#F6F7FA" : "#090D16");

  el.themeSegmented.querySelectorAll("button").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.themeChoice === state.settings.theme);
  });
  el.fontSegmented.querySelectorAll("button").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.fontChoice === state.settings.fontSize);
  });

  el.providerSelect.value = state.settings.provider;
  el.workerUrlGroup.classList.toggle("hidden", state.settings.provider !== "worker");
  el.workerUrlInput.value = state.settings.workerUrl;

  // P2-6: Transparent third-party provider disclosure
  const hintMap = {
    direct:
      "Direct mode sends messages to text.pollinations.ai (no login, private flag enabled). Avoid sensitive personal data.",
    worker: "Routes via your own HTTPS Cloudflare Worker (no user login, private API key hidden).",
    puter: "Optional Puter account mode for cross-device cloud sync & additional models."
  };
  el.providerHintText.textContent = hintMap[state.settings.provider] || "";

  populateModelSelect();

  const pillLabel = state.settings.model
    ? state.settings.model.slice(0, 16)
    : state.settings.provider === "puter"
    ? "Puter"
    : state.settings.provider === "worker"
    ? "Worker"
    : "Online";
  el.modelPillBtn.textContent = pillLabel;

  el.personaSelect.value = state.settings.persona;
  el.voiceLangSelect.value = state.settings.voiceLang;
  el.streamToggle.setAttribute("aria-checked", String(state.settings.streaming));
  updateHeaderStatus();
}

export function updateBackdropState() {
  const mobileSidebarOpen = !isDesktop() && el.appShell.dataset.sidebar === "open";
  const settingsOpen = el.settingsDrawer.classList.contains("open");
  el.backdrop.classList.toggle("show", mobileSidebarOpen || settingsOpen);
}

export function toggleSidebar() {
  if (isDesktop()) {
    const collapsed = el.appShell.dataset.sidebar === "collapsed";
    el.appShell.dataset.sidebar = collapsed ? "open" : "collapsed";
    el.sidebarToggleBtn.setAttribute("aria-expanded", String(collapsed));
  } else {
    const open = el.appShell.dataset.sidebar === "open";
    el.appShell.dataset.sidebar = open ? "closed" : "open";
    el.sidebarToggleBtn.setAttribute("aria-expanded", String(!open));
  }
  updateBackdropState();
}

export function openSettings() {
  if (!isDesktop()) el.appShell.dataset.sidebar = "closed";
  updateStorageStats();
  if (state.settings.provider === "puter") loadPuterModelsIfNeeded();
  el.settingsDrawer.classList.add("open");
  el.settingsDrawer.setAttribute("aria-hidden", "false");
  updateBackdropState();
}

export function closeSettings() {
  el.settingsDrawer.classList.remove("open");
  el.settingsDrawer.setAttribute("aria-hidden", "true");
  updateBackdropState();
}

export function openGuide() {
  if (!isDesktop()) {
    el.appShell.dataset.sidebar = "closed";
    updateBackdropState();
  }
  el.guideModal.classList.add("open");
}

export function closeGuide() {
  el.guideModal.classList.remove("open");
}

export function closeMobileOverlays() {
  if (!isDesktop()) {
    el.appShell.dataset.sidebar = "closed";
    el.sidebarToggleBtn.setAttribute("aria-expanded", "false");
  }
  closeSettings();
  updateBackdropState();
}

export function syncResponsiveSidebarDefault() {
  if (isDesktop()) {
    if (el.appShell.dataset.sidebar === "closed") el.appShell.dataset.sidebar = "open";
    el.sidebarToggleBtn.setAttribute("aria-expanded", String(el.appShell.dataset.sidebar !== "collapsed"));
  } else {
    el.appShell.dataset.sidebar = "closed";
    el.sidebarToggleBtn.setAttribute("aria-expanded", "false");
  }
  updateBackdropState();
}

export function bindViewportResizeFix() {
  const updateViewport = () => {
    const vv = window.visualViewport;
    if (vv && Math.abs(vv.scale - 1) > 0.01) return;

    const height = vv ? Math.round(vv.height) : window.innerHeight;
    const top = vv ? Math.round(vv.offsetTop) : 0;

    document.documentElement.style.setProperty("--app-height", `${height}px`);
    document.documentElement.style.setProperty("--app-top", `${top}px`);
    document.body.classList.toggle("keyboard-open", Boolean(vv) && window.innerHeight - vv.height > 150);

    if (state.userNearBottom) scrollChatToBottom(false);
  };

  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", updateViewport);
    window.visualViewport.addEventListener("scroll", updateViewport);
  }
  window.addEventListener("resize", () => {
    updateViewport();
    syncResponsiveSidebarDefault();
  });
  el.composerInput.addEventListener("focus", () => {
    setTimeout(() => {
      try { el.composerInput.scrollIntoView({ block: "nearest" }); } catch {}
    }, 120);
  });
  updateViewport();
}
