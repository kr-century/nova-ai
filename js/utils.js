/* ============================================================================
   NOVA AI — Utilities, Validation & UI Primitives
   ============================================================================ */

import { FORBIDDEN_IDS, FUTURE_SKEW_MS } from "./config.js";
import { state, el } from "./state.js";

export function uid() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `id_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function nowMs() {
  return Date.now();
}

export function isSafeId(id) {
  return typeof id === "string" && id.trim().length > 0 && id.length <= 80 && !FORBIDDEN_IDS.has(id);
}

export function clampTimestamp(ts, fallback = nowMs()) {
  if (!Number.isFinite(ts) || ts < 0) return fallback;
  return Math.min(ts, nowMs() + FUTURE_SKEW_MS);
}

export function utf8ByteLength(str) {
  if (typeof TextEncoder !== "undefined") {
    return new TextEncoder().encode(String(str ?? "")).length;
  }
  try {
    return new Blob([String(str ?? "")]).size;
  } catch {
    return String(str ?? "").length * 3;
  }
}

export function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function isDesktop() {
  return window.matchMedia("(min-width: 1024px)").matches;
}

export function safeFilename(name) {
  return (
    String(name || "nova-chat")
      .toLowerCase()
      .replace(/[^a-z0-9\u0900-\u097f]+/gi, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "nova-chat"
  );
}

export function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function sanitizeUrl(rawUrl) {
  const trimmed = String(rawUrl || "").trim();
  if (!trimmed) return null;
  if (/[\u0000-\u001f\u007f\\]/.test(trimmed)) return null;
  if (!/^(https?:\/\/|mailto:)/i.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "mailto:") return parsed.href;
    if ((parsed.protocol === "http:" || parsed.protocol === "https:") && parsed.hostname) {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

export function sanitizeHttpUrl(rawUrl) {
  const safe = sanitizeUrl(rawUrl);
  if (!safe) return null;
  try {
    const parsed = new URL(safe);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    if (
      parsed.protocol === "http:" &&
      location.protocol === "https:" &&
      parsed.hostname !== "localhost" &&
      parsed.hostname !== "127.0.0.1"
    ) {
      return null;
    }
    return parsed.hostname ? parsed.href : null;
  } catch {
    return null;
  }
}

export function showToast(message, type = "info", duration = 2800) {
  const toast = document.createElement("div");
  toast.className = `toast ${type === "error" ? "error" : type === "success" ? "success" : ""}`.trim();
  toast.textContent = message;
  el.toastStack.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = "0";
    toast.style.transition = "opacity 180ms ease";
    setTimeout(() => toast.remove(), 200);
  }, duration);
}

export async function copyText(text) {
  const value = String(text ?? "");
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch {}
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = value;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    ta.style.top = "-9999px";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

export function downloadBlob(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function deriveTitle(text) {
  const cleaned = String(text || "").replace(/\s+/g, " ").trim();
  if (!cleaned) return "New chat";
  return cleaned.length > 42 ? `${cleaned.slice(0, 42).trim()}…` : cleaned;
}

export function getGroupLabel(ts) {
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const dayMs = 86400000;
  if (ts >= startToday) return "Today";
  if (ts >= startToday - dayMs) return "Yesterday";
  if (ts >= startToday - 7 * dayMs) return "Previous 7 days";
  return "Older";
}

export function openConfirm(title, message, okLabel = "Confirm") {
  return new Promise((resolve) => {
    state.lastFocusedBeforeModal = document.activeElement;
    state.confirmResolver = resolve;
    el.confirmTitle.textContent = title;
    el.confirmMessage.textContent = message;
    el.confirmOkBtn.textContent = okLabel;
    el.confirmModal.classList.add("open");
    el.confirmCancelBtn.focus();
  });
}

export function closeConfirm(result) {
  el.confirmModal.classList.remove("open");
  const resolver = state.confirmResolver;
  state.confirmResolver = null;
  if (state.lastFocusedBeforeModal && typeof state.lastFocusedBeforeModal.focus === "function") {
    state.lastFocusedBeforeModal.focus();
    state.lastFocusedBeforeModal = null;
  }
  if (resolver) resolver(Boolean(result));
}

export function setOrbState(nextState) {
  state.orbState = nextState;
  el.headerOrb.dataset.state = nextState;
  const heroOrb = document.getElementById("heroOrb");
  if (heroOrb) heroOrb.dataset.state = nextState;
}

export function getPlainDeletedObject() {
  const out = {};
  for (const key of Object.keys(state.deletedIds)) {
    if (isSafeId(key) && Number.isFinite(state.deletedIds[key])) {
      out[key] = state.deletedIds[key];
    }
  }
  return out;
}
