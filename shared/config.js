/* Shared defaults + validation (loaded by sidebar, options, and background). */
var LMStudioShared = (() => {
  const DEFAULTS = {
    baseUrl: "http://localhost:1234/v1",
    // LM Studio API token ("Require Authentication" in the server settings).
    // Empty = no auth header sent — the default LM Studio setup needs none.
    apiToken: "",
    model: "",
    systemPrompt: "You are a helpful local assistant running in LM Studio. Answer concisely.",
    temperature: 0.85,
    stream: true,
    thinking: true,
  };

  function normalizeBase(u, fallback = DEFAULTS.baseUrl) {
    const t = (u || "").trim().replace(/\/+$/, "");
    if (!t) return fallback;
    return t;
  }

  function parseTemperature(v, fallback = 0.85) {
    const n = typeof v === "number" ? v : parseFloat(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(2, Math.max(0, n));
  }

  function isValidHttpUrl(u) {
    return /^https?:\/\/[^/\s]+(\/.*)?$/i.test((u || "").trim());
  }

  // LM Studio's Developer tab shows the server root (http://localhost:1234),
  // and 0.4.x also serves a native REST API there. But this add-on speaks the
  // OpenAI-compatible API, which lives under /v1. Pasting the root used to
  // produce a confusing "Connected, but no model is loaded" state because
  // LM Studio answers an unknown path with HTTP 200 + an error body. Accept
  // the root and point it at /v1; leave any explicit path untouched (a custom
  // reverse-proxy prefix may not end in /v1).
  function addOpenAiPath(base) {
    try {
      const u = new URL(base);
      if (u.pathname === "" || u.pathname === "/") {
        u.pathname = "/v1";
        return u.toString().replace(/\/$/, "");
      }
      // LM Studio 0.4.x documents its native REST API at /api/v1. If that URL
      // is pasted here, use the OpenAI-compatible /v1 instead — the model list
      // shapes differ and /api/v1/chat is not the chat-completions endpoint.
      if (/\/api\/v1$/.test(u.pathname)) {
        u.pathname = u.pathname.replace(/\/api\/v1$/, "/v1");
        return u.toString().replace(/\/$/, "");
      }
    } catch (_) {}
    return base;
  }

  // Returns { ok, base, error }. Never returns "" — falls back to default.
  function resolveBaseUrl(input) {
    const raw = (input || "").trim().replace(/\/+$/, "");
    if (!isValidHttpUrl(raw || DEFAULTS.baseUrl)) {
      return { ok: false, base: DEFAULTS.baseUrl, error: "Must start with http:// or https:// (e.g. http://localhost:1234/v1)" };
    }
    return { ok: true, base: addOpenAiPath(raw || DEFAULTS.baseUrl), error: "" };
  }

  // LM Studio's optional "Require Authentication" (Developer → Server
  // Settings) expects an API token on every request. Empty token → no
  // header at all, keeping the common no-auth setup byte-identical.
  function authHeaders(apiToken) {
    const t = (apiToken || "").trim();
    return t ? { Authorization: `Bearer ${t}` } : {};
  }

  // Context-menu prompts queued while the sidebar isn't listening. The
  // background writes one storage.session key per prompt; the sidebar claims,
  // consumes, and retries them. Both contexts must agree on this contract, so
  // it lives here instead of being duplicated in each file.
  const PENDING_PREFIX = "pendingAsk:";
  const MAX_PENDING = 5;
  function pendingId() {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }

  return {
    DEFAULTS,
    normalizeBase,
    parseTemperature,
    isValidHttpUrl,
    resolveBaseUrl,
    authHeaders,
    PENDING_PREFIX,
    MAX_PENDING,
    pendingId,
  };
})();
