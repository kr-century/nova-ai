/* ============================================================================
   NOVA AI — Voice Input (SpeechRecognition) & Read Aloud (speechSynthesis)
   ============================================================================ */

import { state, el } from "./state.js";
import { setOrbState, showToast } from "./utils.js";
import { stripMarkdownForSpeech } from "./markdown.js";

const hooks = {
  onInputChanged: () => {}
};

export function registerVoiceHooks(nextHooks) {
  Object.assign(hooks, nextHooks);
}

export function resolveVoiceLang() {
  return state.settings.voiceLang === "hi-IN" ? "hi-IN" : "en-IN";
}

export function initSpeechRecognition() {
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRec) return;

  let rec;
  try {
    rec = new SpeechRec();
    rec.interimResults = true;
    rec.continuous = false;
  } catch {
    return;
  }

  state.recognition = rec;
  el.micBtn.classList.remove("hidden");

  let baseInputValue = "";

  rec.onstart = () => {
    state.isListening = true;
    state.isSpeechStarting = false;
    baseInputValue = el.composerInput.value ? el.composerInput.value.trimEnd() + " " : "";
    el.micBtn.classList.add("listening");
    el.micBtn.setAttribute("aria-label", "Stop listening");
    el.liveStatusHint.textContent = `Listening (${resolveVoiceLang()})...`;
    if (!state.isStreaming) setOrbState("listening");
  };

  rec.onresult = (event) => {
    let finalStr = "";
    let interimStr = "";
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const transcript = event.results[i][0]?.transcript || "";
      if (event.results[i].isFinal) finalStr += transcript;
      else interimStr += transcript;
    }
    if (finalStr) baseInputValue += finalStr;
    el.composerInput.value = (baseInputValue + interimStr).trimStart();
    hooks.onInputChanged();
  };

  rec.onerror = (event) => {
    state.isListening = false;
    state.isSpeechStarting = false;
    el.micBtn.classList.remove("listening");
    el.liveStatusHint.textContent = "";
    if (event.error === "not-allowed" || event.error === "service-not-allowed") {
      showToast("Microphone permission denied.", "error", 3400);
    } else if (event.error !== "aborted" && event.error !== "no-speech") {
      showToast(`Voice error: ${event.error}`, "error");
    }
  };

  rec.onend = () => {
    state.isListening = false;
    state.isSpeechStarting = false;
    el.micBtn.classList.remove("listening");
    el.micBtn.setAttribute("aria-label", "Voice input");
    el.liveStatusHint.textContent = "";
    if (!state.isStreaming && !state.speakingMsgId) setOrbState("idle");
  };
}

export function toggleListening() {
  if (!state.recognition) {
    showToast("Voice input isn't supported in this browser.", "info");
    return;
  }
  stopSpeech();
  if (state.isListening || state.isSpeechStarting) {
    stopListening();
    return;
  }
  state.isSpeechStarting = true;
  try {
    state.recognition.lang = resolveVoiceLang();
    state.recognition.start();
  } catch (err) {
    stopListening();
    showToast(`Could not start mic: ${err?.message || "Try again"}`, "error", 3000);
  }
}

export function stopListening() {
  state.isListening = false;
  state.isSpeechStarting = false;
  if (state.recognition) {
    try { state.recognition.abort(); } catch {}
  }
  el.micBtn.classList.remove("listening");
  el.liveStatusHint.textContent = "";
  if (!state.isStreaming && !state.speakingMsgId) setOrbState("idle");
}

function pickPreferredVoice(targetLang) {
  if (!("speechSynthesis" in window)) return null;
  const voices = window.speechSynthesis.getVoices() || [];
  if (!voices.length) return null;
  return (
    voices.find((v) => v.lang.toLowerCase() === targetLang.toLowerCase()) ||
    voices.find((v) => v.lang.toLowerCase().startsWith(targetLang.slice(0, 2).toLowerCase())) ||
    null
  );
}

export function stopSpeech() {
  state.speechSeq++;
  if ("speechSynthesis" in window) {
    try { window.speechSynthesis.cancel(); } catch {}
  }
  state.speakingMsgId = null;
  updateListenButtons();
  if (!state.isStreaming && !state.isListening) setOrbState("idle");
}

export function toggleSpeakMessage(msgId, rawText) {
  if (!("speechSynthesis" in window)) {
    showToast("Read aloud isn't supported in this browser.", "info");
    return;
  }
  if (state.speakingMsgId === msgId) {
    stopSpeech();
    return;
  }
  stopSpeech();
  const spokenText = stripMarkdownForSpeech(rawText);
  if (!spokenText) return;

  const seq = state.speechSeq;
  const hasDevanagari = /[\u0900-\u097F]/.test(spokenText);
  const lang = hasDevanagari ? "hi-IN" : resolveVoiceLang();

  const utter = new SpeechSynthesisUtterance(spokenText);
  utter.lang = lang;
  utter.rate = 1.0;
  const voice = pickPreferredVoice(lang);
  if (voice) utter.voice = voice;

  state.speakingMsgId = msgId;
  if (!state.isStreaming) setOrbState("speaking");
  updateListenButtons();

  const clearIfCurrent = () => {
    if (state.speakingMsgId === msgId && state.speechSeq === seq) {
      state.speakingMsgId = null;
      updateListenButtons();
      if (!state.isStreaming && !state.isListening) setOrbState("idle");
    }
  };
  utter.onend = clearIfCurrent;
  utter.onerror = clearIfCurrent;

  setTimeout(() => {
    if (state.speechSeq !== seq) return;
    try {
      window.speechSynthesis.speak(utter);
    } catch {
      clearIfCurrent();
      showToast("Read aloud could not start on this browser.", "info");
    }
  }, 0);
}

export function updateListenButtons() {
  el.chatInner.querySelectorAll('[data-action="listen"]').forEach((btn) => {
    const isActive = btn.dataset.msgId && btn.dataset.msgId === state.speakingMsgId;
    btn.classList.toggle("active", Boolean(isActive));
    const span = btn.querySelector("span");
    if (span) span.textContent = isActive ? "Stop" : "Listen";
  });
}
