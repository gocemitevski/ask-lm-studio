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

  // Returns { ok, base, error }. Never returns "" — falls back to default.
  function resolveBaseUrl(input) {
    const raw = (input || "").trim().replace(/\/+$/, "");
    const base = raw || DEFAULTS.baseUrl;
    if (!isValidHttpUrl(base)) {
      return { ok: false, base: DEFAULTS.baseUrl, error: "Must start with http:// or https:// (e.g. http://localhost:1234/v1)" };
    }
    return { ok: true, base, error: "" };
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
