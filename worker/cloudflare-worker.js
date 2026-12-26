/**
 * NOVA AI — Optional Cloudflare Worker Proxy (Zero-Login, Key-Safe)
 *
 * Keeps your Groq (or any OpenAI-compatible) API key completely hidden server-side
 * while allowing NOVA AI on GitHub Pages to chat online with zero user login.
 *
 * Secrets to set via `wrangler secret put API_KEY` (or Cloudflare Dashboard):
 *   - API_KEY        : Your Groq / OpenAI-compatible API key
 *
 * Optional Vars in wrangler.toml:
 *   - UPSTREAM_URL   : Defaults to https://api.groq.com/openai/v1/chat/completions
 *   - DEFAULT_MODEL  : Defaults to llama-3.3-70b-versatile
 *   - ALLOWED_ORIGIN : Your GitHub Pages origin, e.g. https://kr-century.github.io
 */

const MAX_MESSAGES = 20;
const MAX_BODY_BYTES = 64 * 1024;

function corsHeaders(origin, allowedOrigin) {
  const allow =
    !allowedOrigin || allowedOrigin === "*"
      ? "*"
      : origin === allowedOrigin
      ? origin
      : allowedOrigin;
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin"
  };
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const allowedOrigin = env.ALLOWED_ORIGIN || "*";
    const headers = corsHeaders(origin, allowedOrigin);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers });
    }

    if (request.method !== "POST") {
      return new Response(JSON.stringify({ error: { message: "Method not allowed" } }), {
        status: 405,
        headers: { ...headers, "Content-Type": "application/json" }
      });
    }

    if (allowedOrigin !== "*" && origin && origin !== allowedOrigin) {
      return new Response(JSON.stringify({ error: { message: "Origin not allowed" } }), {
        status: 403,
        headers: { ...headers, "Content-Type": "application/json" }
      });
    }

    if (!env.API_KEY) {
      return new Response(JSON.stringify({ error: { message: "Worker API_KEY secret is not configured." } }), {
        status: 500,
        headers: { ...headers, "Content-Type": "application/json" }
      });
    }

    const rawBody = await request.text();
    if (rawBody.length > MAX_BODY_BYTES) {
      return new Response(JSON.stringify({ error: { message: "Payload too large." } }), {
        status: 413,
        headers: { ...headers, "Content-Type": "application/json" }
      });
    }

    let body;
    try {
      body = JSON.parse(rawBody);
    } catch {
      return new Response(JSON.stringify({ error: { message: "Invalid JSON body." } }), {
        status: 400,
        headers: { ...headers, "Content-Type": "application/json" }
      });
    }

    if (!Array.isArray(body?.messages) || body.messages.length === 0) {
      return new Response(JSON.stringify({ error: { message: "messages array is required." } }), {
        status: 400,
        headers: { ...headers, "Content-Type": "application/json" }
      });
    }

    const sanitizedMessages = body.messages
      .slice(-MAX_MESSAGES)
      .filter((m) => m && ["system", "user", "assistant"].includes(m.role) && typeof m.content === "string")
      .map((m) => ({ role: m.role, content: m.content.slice(0, 12000) }));

    const upstreamUrl = env.UPSTREAM_URL || "https://api.groq.com/openai/v1/chat/completions";
    const model =
      typeof body.model === "string" && body.model.trim()
        ? body.model.trim().slice(0, 80)
        : env.DEFAULT_MODEL || "llama-3.3-70b-versatile";

    const upstreamRes = await fetch(upstreamUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${env.API_KEY}`
      },
      body: JSON.stringify({
        model,
        messages: sanitizedMessages,
        stream: Boolean(body.stream)
      })
    });

    const outHeaders = new Headers(headers);
    const ct = upstreamRes.headers.get("Content-Type");
    if (ct) outHeaders.set("Content-Type", ct);

    return new Response(upstreamRes.body, {
      status: upstreamRes.status,
      headers: outHeaders
    });
  }
};
