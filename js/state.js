/* ============================================================================
   NOVA AI — Centralized State & DOM Reference Cache
   ============================================================================ */

import { DEFAULT_SETTINGS } from "./config.js";

export const state = {
  settings: { ...DEFAULT_SETTINGS },
  threads: [],
  deletedIds: Object.create(null),
  activeThreadId: null,
  searchQuery: "",
  user: null,
  authEpoch: 0,
  localRevision: 0,
  turnSeq: 0,
  sdkReady: false,
  hasKv: false,
  puterModels: [],
  puterModelsLoaded: false,
  isFileProtocol: location.protocol === "file:",
  isStreaming: false,
  sendLock: false,
  activeRequestId: 0,
  activeAbort: null,
  activeStreamCancel: null,
  activeAssistantRef: null,
  bootReady: false,
  abortRequested: false,
  syncStatus: "local",
  syncTimer: null,
  isSyncRunning: false,
  pendingSyncAfterCurrent: false,
  orbState: "idle",
  speakingMsgId: null,
  speechSeq: 0,
  isListening: false,
  isSpeechStarting: false,
  recognition: null,
  userNearBottom: true,
  renderRafId: null,
  lastStreamSaveTs: 0,
  storageBackend: "memory",
  storageError: "",
  localBytes: 0,
  idbPromise: null,
  confirmResolver: null,
  lastFocusedBeforeModal: null
};

export const el = {};

export function initDomRefs() {
  const ids = [
    "appShell", "metaThemeColor", "sidebar", "sidebarToggleBtn", "sidebarCloseBtn",
    "sidebarNewChatBtn", "headerNewChatBtn", "threadSearchInput", "threadList",
    "accountAvatar", "accountName", "syncDot", "syncText", "accountAuthBtn",
    "openSettingsBtn", "openGuideBtn", "backdrop", "headerOrb", "headerStatusDot",
    "modelPillBtn", "chatScroll", "chatInner", "scrollBottomBtn", "composerForm",
    "composerInput", "liveStatusHint", "micBtn", "sendOrStopBtn", "sendIcon",
    "stopIcon", "settingsDrawer", "closeSettingsBtn", "themeSegmented",
    "fontSegmented", "providerSelect", "providerHintText", "workerUrlGroup",
    "workerUrlInput", "modelSelect", "customModelInput", "modelHintText",
    "personaSelect", "voiceLangSelect", "streamToggle", "syncNowBtn",
    "exportAllBtn", "importAllBtn", "importFileInput", "clearAllBtn",
    "storageStatsText", "storageErrorText", "guideModal", "closeGuideBtn",
    "guideDoneBtn", "confirmModal", "confirmTitle", "confirmMessage",
    "confirmCancelBtn", "confirmOkBtn", "toastStack"
  ];
  for (const id of ids) {
    el[id] = document.getElementById(id);
  }
}
