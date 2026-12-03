// Background: toolbar button opens sidebar, context menu sends selection to sidebar.
// Sidebar owns prompt formatting — background sends raw selection + mode to avoid double-wrapping.
// DEFAULT: own menus ON so the extension works out of the box, even without
// the enterprise policy. Uncheck Options > "Show Ask LM Studio in the
// right-click menu" to show only the native Ask menu entry.

// Queue contract shared with the sidebar (manifest loads shared/config.js
// first). Keeping the prefix/cap/id here in one place prevents the two
// contexts from silently disagreeing about where prompts are stored.
const { PENDING_PREFIX, MAX_PENDING, pendingId } = LMStudioShared;

async function shouldShowOwnMenus() {
  try {
    const { showOwnMenu } = await browser.storage.local.get("showOwnMenu");
    return showOwnMenu === undefined ? true : !!showOwnMenu;
  } catch (_) {
    return true;
  }
}

// Menu definitions. No icons — matches the native "Ask {provider}" submenu
// (GenAI.sys.mjs buildAskChatMenu), which is plain text with no
// extension/brand icons. Selection items use verbatim native genai-prompts
// labels (genai.ftl); "Fact Check" and "Research" (selection) and
// "Find Image Source" (image) are extension-only entries (no native equivalent).
// The parent deliberately lists "image" too: Firefox's "page" context is
// exclusive — it does NOT apply when the click lands on an image (MDN:
// "the click is not on an image or a nested iframe or a link") — so without
// it the submenu would be hidden on image right-clicks and the image child
// unreachable, even though the child's own context matches.
// The two page items (native shows "Summarize Page" + "Open {provider}"
// instead of the selection prompts when nothing is selected) are toggled in
// onShown below.
const MENU_ITEMS = [
  { id: "ask-lmstudio", title: "Ask LM Studio", contexts: ["selection", "page", "image"] },
  { id: "ask-summarize", parentId: "ask-lmstudio", title: "Summarize", contexts: ["selection"] },
  { id: "ask-quiz", parentId: "ask-lmstudio", title: "Quiz me", contexts: ["selection"] },
  { id: "ask-explain", parentId: "ask-lmstudio", title: "Explain this", contexts: ["selection"] },
  { id: "ask-proofread", parentId: "ask-lmstudio", title: "Proofread", contexts: ["selection"] },
  { id: "ask-factcheck", parentId: "ask-lmstudio", title: "Fact Check", contexts: ["selection"] },
  { id: "ask-research", parentId: "ask-lmstudio", title: "Research", contexts: ["selection"] },
  { id: "ask-imagesource", parentId: "ask-lmstudio", title: "Find Image Source", contexts: ["image"] },
  { id: "ask-summarize-page", parentId: "ask-lmstudio", title: "Summarize Page", contexts: ["page"] },
  { id: "ask-open", parentId: "ask-lmstudio", title: "Open Ask LM Studio", contexts: ["page"] },
];
// Page-only items: visible when the right-click had no selection.
const PAGE_MENU_IDS = ["ask-summarize-page", "ask-open"];

async function ensureMenus() {
  try {
    await browser.menus.removeAll();
  } catch (_) {}
  if (!(await shouldShowOwnMenus())) return; // native-only UX: no duplicate menu
  for (const item of MENU_ITEMS) browser.menus.create(item);
}

// Mirror native buildAskChatMenu: selection prompts when text is selected,
// page items only when it isn't. Firefox has no static "page without
// selection" context, so visibility is decided here. Updates are awaited
// before refresh, and there is deliberately no menuIds guard — the previous
// guarded/sync version could miss a run and leave the page items hidden,
// which made the submenu empty on right-click with no selection.
if (browser.menus.onShown) {
  browser.menus.onShown.addListener(async (info) => {
    try {
      const hasSelection = !!(info.selectionText || "").trim();
      for (const id of PAGE_MENU_IDS) {
        await browser.menus.update(id, { visible: !hasSelection });
      }
      await browser.menus.refresh();
    } catch (_) {}
  });
}

// One storage.session key per queued prompt. A single array needed a
// read-modify-write on every consume, which could lose a prompt added by a
// concurrent click; individual keys make consumption an exact remove().
// storage.session is memory-only, so queued selection text/URLs are never
// written to disk — Firefox clears it at shutdown, which also keeps data from
// private browsing sessions out of persistent storage (Add-on Policies §6.3).
async function enqueuePending(payload) {
  try {
    await browser.storage.session.set({ [PENDING_PREFIX + payload.id]: payload });
    // Cap so rapid clicks don't grow storage unbounded (drop the oldest).
    const all = (await browser.storage.session.get(null)) || {};
    const queued = Object.entries(all)
      .filter(([key, value]) => key.startsWith(PENDING_PREFIX) && value && typeof value === "object")
      .map(([, value]) => value)
      .sort((a, b) => (a.queuedAt || 0) - (b.queuedAt || 0));
    const overflow = queued.slice(0, Math.max(0, queued.length - MAX_PENDING));
    if (overflow.length) {
      await browser.storage.session.remove(overflow.map((item) => PENDING_PREFIX + item.id));
    }
  } catch (_) {}
}

async function clearPending() {
  try {
    const all = (await browser.storage.session.get(null)) || {};
    const keys = Object.keys(all).filter((key) => key.startsWith(PENDING_PREFIX));
    if (keys.length) await browser.storage.session.remove(keys);
  } catch (_) {}
}

browser.runtime.onInstalled.addListener(async () => {
  await ensureMenus();
  // Drop any queue left in persistent storage by older versions.
  try {
    await browser.storage.local.remove(["pendingPrompts", "pendingPrompt"]);
  } catch (_) {}
  await clearPending();
  // Note: no auto-open — native chatbot is primary UX (manifest open_at_install=false).
});

browser.runtime.onStartup.addListener(async () => {
  await ensureMenus();
  try {
    await browser.storage.local.remove(["pendingPrompts", "pendingPrompt"]);
  } catch (_) {}
  await clearPending();
});

// Toggle duplicate menus live from Options page
browser.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && "showOwnMenu" in changes) ensureMenus();
});

// Toolbar button toggles sidebar (Firefox 114+ supports open/close/toggle via sidebarAction)
browser.action.onClicked.addListener(async () => {
  try {
    if (browser.sidebarAction.toggle) await browser.sidebarAction.toggle();
    else await browser.sidebarAction.open();
  } catch (_) {
    try { await browser.sidebarAction.open(); } catch (_) {}
  }
});

// A data: URI can be megabytes of inline base64. Clip it at capture time so
// the blob never crosses the message bus or lands in the queued payloads in
// storage.session — the mime-type prefix plus the length is all the model
// needs (the base64 body has no analyzable URL structure). Non-data URLs are
// normal web URLs; the 2000-char cap only guards against absurd query strings.
function clipImageSrc(src) {
  if (!src) return null;
  if (src.startsWith("data:")) {
    const comma = src.indexOf(",");
    const header = (comma === -1 ? src.slice(0, 200) : src.slice(0, comma + 1)).slice(0, 200);
    return `${header}… (inline image data omitted, ${src.length} chars)`;
  }
  return src.slice(0, 2000);
}

const menuListener = async (info, tab) => {
  // Native "Open {provider}" analog: just show the panel, no prompt.
  if (info.menuItemId === "ask-open") {
    try {
      await browser.sidebarAction.open();
    } catch (_) {}
    return;
  }
  const selection = (info.selectionText || "").slice(0, 8000);
  // Parent clicked on a page with no selection: don't send URL-only prompt.
  if ((info.menuItemId === "ask-lmstudio") && !selection.trim()) {
    return;
  }
  // Send structured payload; sidebar formats the final prompt exactly once.
  // windowId scopes the prompt to the window the menu was clicked in, so a
  // sidebar open in another window doesn't answer too (best effort — the
  // sidebar falls back to processing when it can't resolve its own window).
  const payload = {
    type: "ask-selection",
    id: pendingId(),
    queuedAt: Date.now(),
    mode: info.menuItemId || "ask-lmstudio",
    text: selection,
    // Find Image Source context: menus API fills these only for the matching
    // contexts (srcUrl for image clicks, linkUrl when the image is wrapped
    // in a link), so they stay null for selection/page prompts. srcUrl is
    // pre-clipped so an inline data: blob never travels the bus/queue.
    imageSrc: clipImageSrc(info.srcUrl),
    linkUrl: info.linkUrl || null,
    pageUrl: info.pageUrl || tab?.url || null,
    // Exact tab the menu was clicked on, so page prompts attach that page
    // rather than whichever tab happens to be active when they run.
    tabId: typeof tab?.id === "number" ? tab.id : null,
    windowId: typeof tab?.windowId === "number" ? tab.windowId : null,
  };

  // sidebarAction.open() must be called from inside the user-action handler;
  // awaiting storage first loses that context and Firefox silently rejects the
  // open. Start it synchronously, then queue while it opens.
  const openPromise = browser.sidebarAction.open().catch(() => {});
  // Always queue: the sidebar consumes the entry (by id) when it handles the
  // live message. If it isn't listening yet — or another window's sidebar
  // receives the runtime message first and ignores it — the entry stays for
  // the target window's init drain instead of being dropped.
  await enqueuePending(payload);
  await openPromise;
  // small delay to let the sidebar start listening; the queue is the fallback
  setTimeout(() => {
    browser.runtime.sendMessage(payload).catch(() => {});
  }, 300);
};

(browser.menus || browser.contextMenus).onClicked.addListener(menuListener);
