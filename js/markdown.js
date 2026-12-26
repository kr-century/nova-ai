/* ============================================================================
   NOVA AI — XSS-Hardened Markdown Renderer (iOS < 16.4 compatible)
   ============================================================================ */

import { escapeHtml, sanitizeUrl } from "./utils.js";

function formatEmphasis(escapedText) {
  let out = escapedText;
  out = out.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/__([^_\n]+)__/g, "<strong>$1</strong>");
  out = out.replace(/(^|[^\w])\*([^*\n]+)\*(?!\w)/g, "$1<em>$2</em>");
  out = out.replace(/~~([^~\n]+)~~/g, "<del>$1</del>");
  return out;
}

function parseInline(rawText) {
  const nonce = `NV${Math.random().toString(36).slice(2, 10)}`;
  const stash = [];
  const putStash = (html) => {
    const token = `@@${nonce}_${stash.length}@@`;
    stash.push({ token, html });
    return token;
  };

  let work = String(rawText ?? "").replace(/`([^`\n]+)`/g, (_, code) =>
    putStash(`<code class="inline-code">${escapeHtml(code)}</code>`)
  );

  work = escapeHtml(work);

  work = work.replace(/\[([^\[\]\n]+)\]\(([^()\s]+)\)/g, (_, label, rawUrl) => {
    const decodedUrl = rawUrl
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'");
    const safe = sanitizeUrl(decodedUrl);
    if (!safe) return formatEmphasis(label);
    return putStash(
      `<a href="${escapeHtml(safe)}" target="_blank" rel="noopener noreferrer">${formatEmphasis(label)}</a>`
    );
  });

  work = formatEmphasis(work);

  for (let idx = stash.length - 1; idx >= 0; idx--) {
    const { token, html } = stash[idx];
    work = work.replace(token, () => html);
  }
  return work;
}

function renderCodeCard(lang, code) {
  const cleanLang = String(lang || "text").replace(/[^a-zA-Z0-9_+#.-]/g, "").slice(0, 20) || "text";
  return (
    `<div class="code-card">` +
    `<div class="code-header">` +
    `<span>${escapeHtml(cleanLang)}</span>` +
    `<button type="button" class="code-copy-btn" data-action="copy-code">Copy</button>` +
    `</div>` +
    `<pre><code>${escapeHtml(code)}</code></pre>` +
    `</div>`
  );
}

function splitTableRow(line) {
  return line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
}

function isTableSeparator(line) {
  return /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line);
}

export function renderMarkdownBlocks(rawText) {
  const lines = String(rawText ?? "").replace(/\r\n/g, "\n").split("\n");
  const out = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }

    const fenceMatch = line.match(/^```([^\s`]*)\s*$/);
    if (fenceMatch) {
      const lang = fenceMatch[1] || "code";
      const codeLines = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length && /^```\s*$/.test(lines[i])) i++;
      out.push(renderCodeCard(lang, codeLines.join("\n")));
      continue;
    }

    if (/^\s*([-*_])\1{2,}\s*$/.test(line)) {
      out.push("<hr />");
      i++;
      continue;
    }

    const headingMatch = line.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      out.push(`<h${level}>${parseInline(headingMatch[2].trim())}</h${level}>`);
      i++;
      continue;
    }

    if (/^\s*>\s?/.test(line)) {
      const quoteLines = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ""));
        i++;
      }
      out.push(`<blockquote>${quoteLines.map((l) => parseInline(l)).join("<br />")}</blockquote>`);
      continue;
    }

    if (line.includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(line);
      i += 2;
      const bodyRows = [];
      while (i < lines.length && lines[i].includes("|") && lines[i].trim() !== "") {
        bodyRows.push(splitTableRow(lines[i]));
        i++;
      }
      const thead = `<thead><tr>${headers.map((h) => `<th>${parseInline(h)}</th>`).join("")}</tr></thead>`;
      const tbody = bodyRows.length
        ? `<tbody>${bodyRows.map((r) => `<tr>${headers.map((_, col) => `<td>${parseInline(r[col] ?? "")}</td>`).join("")}</tr>`).join("")}</tbody>`
        : "";
      out.push(`<div class="table-wrap"><table>${thead}${tbody}</table></div>`);
      continue;
    }

    if (/^\s*[-*•]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
        items.push(`<li>${parseInline(lines[i].replace(/^\s*[-*•]\s+/, ""))}</li>`);
        i++;
      }
      out.push(`<ul>${items.join("")}</ul>`);
      continue;
    }

    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
        items.push(`<li>${parseInline(lines[i].replace(/^\s*\d+[.)]\s+/, ""))}</li>`);
        i++;
      }
      out.push(`<ol>${items.join("")}</ol>`);
      continue;
    }

    const paraLines = [];
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !/^```/.test(lines[i]) &&
      !/^(#{1,4})\s+/.test(lines[i]) &&
      !/^\s*>\s?/.test(lines[i]) &&
      !/^\s*[-*•]\s+/.test(lines[i]) &&
      !/^\s*\d+[.)]\s+/.test(lines[i]) &&
      !/^\s*([-*_])\1{2,}\s*$/.test(lines[i])
    ) {
      paraLines.push(lines[i]);
      i++;
    }
    if (paraLines.length) {
      out.push(`<p>${paraLines.map((l) => parseInline(l)).join("<br />")}</p>`);
    } else {
      out.push(`<p>${parseInline(line)}</p>`);
      i++;
    }
  }
  return out.join("");
}

export function stripMarkdownForSpeech(raw) {
  return String(raw || "")
    .replace(/```[\s\S]*?```/g, " code block omitted. ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^[#>*-]+\s+/gm, "")
    .replace(/[*_~|]/g, "")
    .replace(/\n{2,}/g, ". ")
    .replace(/\n/g, ", ")
    .replace(/\s+/g, " ")
    .trim();
}
