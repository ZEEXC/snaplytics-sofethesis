// Floating "Ask AI" assistant (ADMIN/OWNER only). Needs api-client.js and staff-auth.js.
// Topic tabs pick which data the AI gets (any topic works from any page); each topic keeps
// its own conversation until "New chat". Chats live in sessionStorage, so they survive
// moving between pages (each page is its own frame) and are gone when the app closes.
// All AI text is rendered with textContent (never innerHTML).
(function initAiChat() {
    if (!window.staffAuth?.isAdminOrOwner() || !window.apiClient?.ai) return;

    // Per-topic tab label, title, greeting and starter questions; the key picks the server data.
    const PAGES = {
        dashboard: {
            tab: "Business",
            title: "Business assistant",
            greeting: "Hi! Ask me about bookings, revenue trends, best and worst sellers, or what to focus on next.",
            chips: [
                "How did bookings and revenue trend this year?",
                "Which packages sell best and worst?",
                "What should I focus on next month?",
                "Give me promo ideas for the coming holidays",
            ],
        },
        packages: {
            tab: "Packages",
            title: "Package advisor",
            greeting: "Hi! Ask me about your packages and add-ons, or ask me to design a new package.",
            chips: [
                "Which add-ons pair best with our top package?",
                "Which packages are underperforming?",
                "Generate a barkada package for 5-6 friends",
            ],
        },
        // Server sends customer IDs and stats only: no names, emails, or contact details.
        customers: {
            tab: "Customers",
            title: "Customer insights",
            greeting: "Hi! Ask me about retention, repeat customers, who to win back, or where customers come from. I only see customer IDs, not names or contact details.",
            chips: [
                "What is our repeat customer rate?",
                "Which high-value customers should we win back?",
                "Which acquisition source brings the best customers?",
            ],
        },
        coupons: {
            tab: "Coupons",
            title: "Coupon assistant",
            greeting: "Hi! Ask me which coupons work, which to retire, or for a new promo idea.",
            chips: [
                "Which coupons are actually being used?",
                "Which coupons should I retire or extend?",
                "Suggest a coupon for our slowest month",
            ],
        },
    };
    let topic = document.currentScript?.dataset.page in PAGES ? document.currentScript.dataset.page : "packages";
    // topic -> { history: [{role, content}] sent to the AI, items: what the log shows, log: element }
    const chats = {};
    const STORE_KEY = "heigenAiChat";
    let restoring = false;
    // Saved chats belong to one login: another user on this window never sees them.
    const who = () => {
        const u = window.staffAuth.getSessionUser?.() || {};
        return String(u.id ?? u.username ?? "");
    };
    function loadStore() {
        try {
            const saved = JSON.parse(sessionStorage.getItem(STORE_KEY) || "null");
            return saved && saved.owner === who() ? saved : null;
        } catch (_) {
            return null;
        }
    }
    function saveStore() {
        refreshFab();
        if (restoring) return;
        const data = {};
        for (const [k, c] of Object.entries(chats)) {
            if (c.items.length) data[k] = { history: c.history, items: c.items };
        }
        try {
            const next = JSON.stringify({ owner: who(), topic, open: panel.matches(":popover-open"), chats: data });
            // Unchanged state: skip, so other pages are not woken up for nothing
            if (sessionStorage.getItem(STORE_KEY) !== next) sessionStorage.setItem(STORE_KEY, next);
        } catch (_) {} // storage full or blocked: chat still works, just is not kept
    }
    const css = document.createElement("style");
    css.textContent = `
      #aiChatFab { position: fixed; right: 36px; bottom: 24px; z-index: 50; border-radius: 999px;
        padding: 12px 18px; box-shadow: 0 8px 24px rgba(0,0,0,.18); }
      #aiChatPanel { position: fixed; inset: auto 36px 80px auto; margin: 0; width: min(460px, calc(100vw - 72px));
        height: min(600px, calc(100vh - 120px)); padding: 0; border: 1px solid #d9e2e6; border-radius: 16px;
        box-shadow: 0 16px 40px rgba(0,0,0,.2); overflow: hidden; }
      #aiChatPanel:popover-open { display: flex; flex-direction: column; }
      .ai-chat-log { flex: 1; min-height: 0; overflow-y: auto; padding: 14px; display: flex; flex-direction: column; gap: 10px;
        scrollbar-width: thin; scrollbar-color: rgba(36,72,85,.35) transparent; }
      .ai-chat-log[hidden], .ai-chips[hidden] { display: none; }
      .ai-msg { max-width: 85%; padding: 10px 14px; border-radius: 14px; font-size: 14px; line-height: 1.55;
        white-space: pre-wrap; overflow-wrap: anywhere; }
      .ai-msg.user { align-self: flex-end; background: #244855; color: #fff; border-bottom-right-radius: 4px; }
      .ai-msg.assistant { align-self: flex-start; max-width: 94%; white-space: normal; background: #fff;
        border: 1px solid #dde6ea; border-bottom-left-radius: 4px; color: #334b54; }
      .ai-msg.assistant p { margin: 0; }
      .ai-msg.assistant p + p, .ai-msg.assistant p + ul, .ai-msg.assistant ul + p { margin-top: 8px; }
      .ai-msg.assistant ul { margin: 6px 0 0; padding-left: 18px; list-style: disc; }
      .ai-msg.assistant li + li { margin-top: 4px; }
      .ai-msg.assistant li::marker { color: #668a96; }
      [data-theme="dark"] .ai-msg.assistant { background: #232b30; border-color: #34414a; color: #e6ebee; }
      [data-theme="dark"] .ai-msg.assistant li::marker { color: #7dd3fc; }
      /* Waiting for a reply: three bouncing dots + a short label */
      .ai-typing { display: inline-flex; align-items: center; gap: 10px; color: #5b6f78; font-size: 13px; }
      .ai-typing-dots { display: inline-flex; gap: 4px; }
      .ai-typing-dots i { width: 7px; height: 7px; border-radius: 50%; background: #668a96; opacity: 0.35; }
      [data-theme="dark"] .ai-typing { color: #a9b7bf; }
      [data-theme="dark"] .ai-typing-dots i { background: #7dd3fc; }
      @media (prefers-reduced-motion: no-preference) {
        .ai-typing-dots i { animation: ai-dot 1.2s ease-in-out infinite; }
        .ai-typing-dots i:nth-child(2) { animation-delay: 0.15s; }
        .ai-typing-dots i:nth-child(3) { animation-delay: 0.3s; }
      }
      /* Reduced motion: no bouncing, the dots only fade in turn */
      @media (prefers-reduced-motion: reduce) {
        .ai-typing-dots i { animation: ai-dot-fade 1.8s ease-in-out infinite; }
        .ai-typing-dots i:nth-child(2) { animation-delay: 0.3s; }
        .ai-typing-dots i:nth-child(3) { animation-delay: 0.6s; }
      }
      /* Thinking state looks unlike a reply: no bubble, dashed outline, italic shimmering label */
      .ai-msg.assistant.is-thinking { background: transparent; border: 1px dashed #b9cbd2; box-shadow: none; }
      [data-theme="dark"] .ai-msg.assistant.is-thinking { background: transparent; border-color: #3d4c55; }
      .ai-msg.is-thinking .ai-typing-label {
        font-style: italic;
        background: linear-gradient(90deg, #5b6f78 0%, #5b6f78 40%, #668a96 50%, #5b6f78 60%, #5b6f78 100%);
        background-size: 250% 100%;
        background-clip: text; -webkit-background-clip: text; color: transparent;
      }
      [data-theme="dark"] .ai-msg.is-thinking .ai-typing-label {
        background-image: linear-gradient(90deg, #a9b7bf 0%, #a9b7bf 40%, #7dd3fc 50%, #a9b7bf 60%, #a9b7bf 100%);
      }
      @media (prefers-reduced-motion: no-preference) {
        .ai-msg.is-thinking .ai-typing-label { animation: ai-shimmer 1.6s linear infinite; }
      }
      @keyframes ai-shimmer { from { background-position: 100% 0; } to { background-position: -150% 0; } }
      @keyframes ai-dot { 0%, 60%, 100% { translate: 0 0; opacity: 0.35; } 30% { translate: 0 -5px; opacity: 1; } }
      @keyframes ai-dot-fade { 0%, 100% { opacity: 0.3; } 50% { opacity: 1; } }
      /* Package draft card: Heigen palette (Docs/color-guide.md) */
      .ai-draft { align-self: stretch; border: 1px dashed #4F6E79; border-radius: 12px; padding: 12px; font-size: 13px;
        background: #FFFBF4; color: #4F6E79; }
      .ai-draft h4 { margin: 0 0 4px; font-size: 15px; font-weight: 700; color: #334B54; }
      .ai-draft ul { margin: 6px 0; padding-left: 18px; list-style: disc; color: #334B54; }
      .ai-draft li::marker { color: #DE7F73; }
      .ai-draft-warn { color: #c4685c; }
      .ai-draft .ai-draft-create { background: #DE7F73; color: #FFFBF4; border-color: #DE7F73; }
      .ai-draft .ai-draft-create:hover:not(:disabled) { background: #d06d61; border-color: #d06d61; }
      [data-theme="dark"] .ai-draft { background: #232b30; border-color: #71aad0; color: #a9b7bf; }
      [data-theme="dark"] .ai-draft h4, [data-theme="dark"] .ai-draft ul { color: #F6EFE3; }
      [data-theme="dark"] .ai-draft .ai-draft-create:hover:not(:disabled) { background: #E8897D; border-color: #E8897D; }
      .ai-retry { display: inline-flex; align-items: center; gap: 6px; margin-top: 10px; height: 32px;
        padding: 0 16px; border: 0; border-radius: 999px; background: #DE7F73; color: #FFFBF4;
        font-family: var(--font-display, inherit); font-size: 12.5px; font-weight: 700; cursor: pointer;
        box-shadow: 0 2px 8px rgba(222, 127, 115, 0.35); transition: background-color .15s, box-shadow .15s, translate .15s; }
      .ai-retry svg { width: 15px; height: 15px; flex: none; }
      .ai-retry:hover { background: #d06d61; box-shadow: 0 4px 12px rgba(222, 127, 115, 0.45); }
      .ai-retry:active { translate: 0 1px; }
      .ai-retry:focus-visible { outline: 2px solid #DE7F73; outline-offset: 2px; }
      [data-theme="dark"] .ai-retry:hover { background: #E8897D; }
      @media (prefers-reduced-motion: no-preference) { .ai-retry:hover svg { rotate: 180deg; transition: rotate .4s ease; } }
      .ai-chips { display: flex; flex-wrap: wrap; gap: 6px; padding: 0 14px 10px; }
      .ai-chips button { font-size: 12px; padding: 5px 10px; border-radius: 999px; }
      .ai-tabs { display: flex; gap: 4px; padding: 8px 10px; border-bottom: 1px solid var(--heigen-border-ui, #d9e2e6); }
      .ai-tabs button { flex: 1; padding: 6px 4px; border-radius: 8px; font-size: 12px; font-weight: 600;
        color: var(--heigen-text-muted, #5f6e79); transition: background-color .15s, color .15s; }
      .ai-tabs button:hover { background: color-mix(in srgb, var(--heigen-teal, #4f6e79) 7%, transparent); }
      .ai-tabs button[aria-pressed="true"] { color: #fff; background: var(--heigen-teal, #4f6e79); }
      [data-theme="dark"] .ai-tabs button[aria-pressed="true"] { background: #2b7a96; color: #fff; }
      .ai-tabs button:focus-visible, .ai-head-btn:focus-visible { outline: 2px solid currentColor; outline-offset: 1px; }
      .ai-head-btn { color: #fff; font-size: 12px; font-weight: 600; padding: 4px 8px; border-radius: 8px;
        display: inline-flex; align-items: center; gap: 4px; }
      .ai-icon { width: 18px; height: 18px; flex: none; }
      .ai-head-btn .ai-icon { width: 16px; height: 16px; }
      #aiChatFab { display: inline-flex; align-items: center; gap: 8px; }
      /* 36px from the edge clears the page scrollbar (.staff-main scrolls, ~15px wide on Windows) */
      /* Extra room at the end of the page so the last rows can scroll out from under the button */
      .staff-main { padding-bottom: 96px; }
      /* Pages with the round notification button (bottom-right, 60px): sit to its left, centred on it.
         Not inside the app shell: there the button is hidden (main.css, html.staff-embed). */
      html:not(.staff-embed) body:has(.floating-notification-btn) #aiChatFab { right: 106px; bottom: 38px; }
      .ai-head-btn:hover { background: rgba(255,255,255,.14); }
      .ai-head-btn:disabled { opacity: .5; cursor: not-allowed; background: none; }
    `;
    document.head.append(css);

    // Lucide-style line icons: they scale crisply and follow the button's text color (dark mode too).
    const ICONS = {
        chat: '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/><path d="M8 12h.01"/><path d="M12 12h.01"/><path d="M16 12h.01"/>',
        plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
        minus: '<path d="M5 12h14"/>',
        x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
    };
    const icon = (name) => `<svg class="ai-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;

    const fab = document.createElement("button");
    fab.id = "aiChatFab";
    fab.type = "button";
    fab.className = "staff-btn-primary";
    fab.innerHTML = `${icon("chat")}<span>Ask AI</span>`;
    fab.setAttribute("popovertarget", "aiChatPanel");

    const panel = document.createElement("div");
    panel.id = "aiChatPanel";
    panel.popover = "manual";
    panel.className = "heigen-surface";
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", "AI assistant");

    const head = document.createElement("div");
    head.style.cssText = "display:flex;align-items:center;gap:6px;padding:10px 10px 10px 14px;background:#244855;color:#fff;";
    const titleIcon = document.createElement("span");
    titleIcon.innerHTML = icon("chat");
    titleIcon.style.cssText = "display:inline-flex;opacity:.9;";
    const title = document.createElement("strong");
    title.style.flex = "1";
    const newChat = document.createElement("button");
    newChat.type = "button";
    newChat.className = "ai-head-btn";
    newChat.innerHTML = `${icon("plus")}New chat`;
    newChat.title = "Clear this conversation and start over";
    newChat.addEventListener("click", () => {
        chats[topic].log.remove();
        delete chats[topic];
        showTopic(topic);
        saveStore();
    });
    // Minimize only hides the panel; the conversation stays (use "New chat" to clear it).
    const minimize = document.createElement("button");
    minimize.type = "button";
    minimize.className = "ai-head-btn";
    minimize.innerHTML = icon("minus");
    minimize.title = "Minimize (your chat is kept)";
    minimize.setAttribute("aria-label", "Minimize assistant");
    minimize.style.padding = "6px";
    minimize.setAttribute("popovertarget", "aiChatPanel");
    minimize.setAttribute("popovertargetaction", "hide");
    // Close = hide and clear every topic's chat (asks first when there is something to lose).
    const closeAll = document.createElement("button");
    closeAll.type = "button";
    closeAll.className = "ai-head-btn";
    closeAll.innerHTML = icon("x");
    closeAll.title = "Close and clear all chats";
    closeAll.setAttribute("aria-label", "Close assistant and clear all chats");
    closeAll.style.padding = "6px";
    closeAll.addEventListener("click", async () => {
        const hasChats = Object.values(chats).some((c) => c.items.length);
        panel.hidePopover(); // the panel sits in the top layer and would cover the confirm dialog
        if (hasChats && typeof window.heigenConfirm === "function") {
            const ok = await window.heigenConfirm("Close the assistant and clear all chats? This cannot be undone.", {
                title: "Clear all chats",
                confirmText: "Clear chats",
                cancelText: "Keep chats",
                dangerous: true,
            });
            if (!ok) {
                panel.showPopover();
                return;
            }
        }
        for (const k of Object.keys(chats)) {
            chats[k].log.remove();
            delete chats[k];
        }
        showTopic(topic);
        saveStore();
    });
    head.append(titleIcon, title, newChat, minimize, closeAll);

    // Topic switcher: which assistant (and which studio data) the next question goes to.
    const tabs = document.createElement("div");
    tabs.className = "ai-tabs";
    tabs.setAttribute("role", "group");
    tabs.setAttribute("aria-label", "Assistant topic");
    for (const key of Object.keys(PAGES)) {
        const b = document.createElement("button");
        b.type = "button";
        b.dataset.topic = key;
        b.textContent = PAGES[key].tab;
        b.addEventListener("click", () => {
            showTopic(key);
            saveStore();
        });
        tabs.append(b);
    }

    // One log per topic lives in this slot; only the active topic's log is shown.
    const logSlot = document.createElement("div");
    logSlot.style.cssText = "flex:1;min-height:0;display:flex;flex-direction:column;";

    const chips = document.createElement("div");
    chips.className = "ai-chips";

    const form = document.createElement("form");
    form.style.cssText = "display:flex;gap:8px;padding:10px 14px;border-top:1px solid #d9e2e6;";
    const input = document.createElement("input");
    input.type = "text";
    input.maxLength = 1500;
    input.required = true;
    input.placeholder = "Ask anything about the studio…";
    input.className = "staff-input heigen-field";
    input.style.cssText = "flex:1;height:38px;border-radius:8px;padding:0 10px;font-size:14px;";
    const sendBtn = document.createElement("button");
    sendBtn.type = "submit";
    sendBtn.className = "staff-btn-primary";
    sendBtn.style.cssText = "padding:0 14px;border-radius:8px;";
    sendBtn.textContent = "Send";
    form.append(input, sendBtn);
    form.addEventListener("submit", (e) => {
        e.preventDefault();
        send(input.value);
    });

    const disclaimer = document.createElement("p");
    disclaimer.className = "ai-disclaimer";
    disclaimer.style.cssText = "padding:0 14px 10px;";
    disclaimer.textContent = "AI-generated. It can make mistakes, so check it before you use it.";

    panel.append(head, tabs, logSlot, chips, form, disclaimer);
    document.body.append(fab, panel);
    panel.addEventListener("toggle", () => {
        // Hidden logs cannot scroll, so jump to the latest message once the panel is visible
        const log = chats[topic]?.log;
        if (log && panel.matches(":popover-open")) log.scrollTop = log.scrollHeight;
        saveStore();
    });
    restoreFromStore();

    // FAB says when a conversation is waiting behind it.
    function refreshFab() {
        const active = Object.values(chats).some((c) => c.items.length);
        fab.lastElementChild.textContent = active ? "Continue chat" : "Ask AI";
    }

    // Rebuild every topic's log from sessionStorage (page load, or another page changed it).
    function restoreFromStore() {
        restoring = true;
        const saved = loadStore();
        for (const k of Object.keys(chats)) {
            chats[k].log.remove();
            delete chats[k];
        }
        if (saved) {
            for (const [k, c] of Object.entries(saved.chats || {})) {
                if (!PAGES[k]) continue;
                ensureChat(k);
                chats[k].history = Array.isArray(c.history) ? c.history : [];
                for (const item of Array.isArray(c.items) ? c.items : []) replayItem(chats[k], item);
            }
            if (saved.topic in PAGES) topic = saved.topic;
        }
        showTopic(topic);
        const open = panel.matches(":popover-open");
        if (saved?.open && !open) panel.showPopover();
        else if (saved && !saved.open && open) panel.hidePopover();
        restoring = false;
        refreshFab();
    }

    function replayItem(chat, item) {
        chat.items.push(item);
        if (item.draft) addDraft(chat.log, item.draft);
        else addMessage(chat.log, item.role === "user" ? "user" : "assistant", item.text);
    }

    // Another page saved a newer chat: show it here too (skip while a reply is on its way).
    window.addEventListener("storage", (e) => {
        if (e.key === STORE_KEY && !sendBtn.disabled) restoreFromStore();
    });

    function ensureChat(key) {
        if (chats[key]) return;
        const log = document.createElement("div");
        log.className = "ai-chat-log";
        log.setAttribute("aria-live", "polite");
        chats[key] = { history: [], items: [], log };
        logSlot.append(log);
        addMessage(log, "assistant", PAGES[key].greeting);
    }

    function showTopic(key) {
        topic = key;
        const page = PAGES[key];
        title.textContent = page.title;
        for (const b of tabs.children) b.setAttribute("aria-pressed", String(b.dataset.topic === key));
        ensureChat(key);
        for (const t of Object.keys(chats)) chats[t].log.hidden = t !== key;
        // Starter questions only until the first question in this topic.
        chips.replaceChildren();
        chips.hidden = chats[key].history.length > 0;
        for (const q of page.chips) {
            const b = document.createElement("button");
            b.type = "button";
            b.className = "staff-btn-secondary";
            b.textContent = q;
            b.addEventListener("click", () => send(q));
            chips.append(b);
        }
        input.placeholder = `Ask the ${page.title.toLowerCase()}…`;
    }

    // Customer ids, emails and phones get their own span so demo mode (ui.css) can blur just them.
    // Inside the function: fillReply runs during setup, before a const declared here would exist.
    function setText(el, text) {
        const sensitive = /(?:customer|id)\s*#?\s*\d+|#\d+|[\w.+-]+@[\w-]+\.[\w.]+|(?:\+?63|0)9\d{2}[\s-]?\d{3}[\s-]?\d{4}/gi;
        let last = 0;
        for (const m of text.matchAll(sensitive)) {
            el.append(text.slice(last, m.index));
            const span = document.createElement("span");
            span.className = "ai-sensitive";
            span.textContent = m[0];
            el.append(span);
            last = m.index + m[0].length;
        }
        el.append(text.slice(last));
    }

    // Blank lines become paragraphs and "- " lines become a list. Built with textContent only,
    // so model output can never inject markup.
    function fillReply(div, text) {
        div.replaceChildren();
        const clean = String(text || "").replace(/\*\*(.+?)\*\*/g, "$1").trim();
        for (const block of clean.split(/\n\s*\n/)) {
            let list = null;
            for (const raw of block.split("\n")) {
                const line = raw.trim();
                if (!line) continue;
                const bullet = line.match(/^(?:[-•*]|\d+[.)])\s+(.*)$/);
                if (bullet) {
                    if (!list) { list = document.createElement("ul"); div.append(list); }
                    const li = document.createElement("li");
                    setText(li, bullet[1]);
                    list.append(li);
                } else {
                    list = null;
                    const p = document.createElement("p");
                    setText(p, line);
                    div.append(p);
                }
            }
        }
    }

    function addMessage(log, role, text) {
        const div = document.createElement("div");
        div.className = `ai-msg ${role}`;
        if (role === "assistant") fillReply(div, text);
        else div.textContent = text;
        log.append(div);
        log.scrollTop = log.scrollHeight;
        return div;
    }

    // Placeholder bubble while the AI works; the reply replaces its content.
    function addTyping(log) {
        const div = document.createElement("div");
        div.className = "ai-msg assistant is-thinking";
        div.setAttribute("aria-busy", "true");
        div.innerHTML =
            '<span class="ai-typing"><span class="ai-typing-dots" aria-hidden="true"><i></i><i></i><i></i></span>' +
            '<span class="ai-typing-label">Thinking…</span></span>';
        log.append(div);
        log.scrollTop = log.scrollHeight;
        // Long waits: say it is still going, so it does not look stuck
        div._slowTimer = setTimeout(() => {
            const label = div.querySelector(".ai-typing-label");
            if (label) label.textContent = "Still working on it…";
        }, 8000);
        return div;
    }

    function addDraft(log, draft) {
        const card = document.createElement("div");
        card.className = "ai-draft";
        const h = document.createElement("h4");
        h.textContent = `Package idea · ₱${Number(draft.price).toLocaleString("en-PH")}`;
        card.append(h);

        // Owner can rename before creating (e.g. when the name or category is taken).
        const field = (label, value) => {
            const wrap = document.createElement("label");
            wrap.style.cssText = "display:block;margin-top:6px;font-size:12px;";
            wrap.textContent = label;
            const input = document.createElement("input");
            input.type = "text";
            input.value = value;
            input.maxLength = label === "Name" ? 120 : 60;
            input.className = "staff-input heigen-field";
            input.style.cssText = "display:block;width:100%;height:32px;border-radius:6px;padding:0 8px;font-size:13px;margin-top:2px;";
            wrap.append(input);
            card.append(wrap);
            return input;
        };
        const nameInput = field("Name", draft.name);
        const categoryInput = field(draft.new_category ? "Category (new)" : "Category", draft.category);
        if (draft.max_people) {
            const meta = document.createElement("div");
            meta.style.marginTop = "6px";
            meta.textContent = `Up to ${draft.max_people} people`;
            card.append(meta);
        }

        const list = (label, items) => {
            if (!items?.length) return;
            const p = document.createElement("div");
            p.style.marginTop = "6px";
            p.textContent = label;
            const ul = document.createElement("ul");
            for (const it of items) {
                const li = document.createElement("li");
                li.textContent = it;
                ul.append(li);
            }
            card.append(p, ul);
        };
        list("Inclusions", draft.inclusions);
        list("Freebies", draft.freebies);
        list("Suggested add-ons", draft.suggested_addons);

        const warn = document.createElement("div");
        warn.setAttribute("role", "alert");
        warn.className = "ai-draft-warn";
        warn.style.cssText = "margin-top:8px;font-size:12px;font-weight:600;";
        warn.textContent = draft.conflict || "";
        warn.hidden = !draft.conflict;

        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "staff-btn-primary ai-draft-create";
        btn.style.cssText = "margin-top:8px;padding:8px 14px;border-radius:8px;font-size:13px;";
        btn.textContent = "Create as hidden package";
        // Editing the name/category clears the old warning; the server re-checks on create.
        for (const input of [nameInput, categoryInput]) {
            input.addEventListener("input", () => {
                warn.hidden = true;
            });
        }
        btn.addEventListener("click", async () => {
            btn.disabled = true;
            warn.hidden = true;
            try {
                const res = await window.apiClient.ai.packageCreate({
                    ...draft,
                    name: nameInput.value.trim(),
                    category: categoryInput.value.trim(),
                });
                nameInput.disabled = categoryInput.disabled = true;
                btn.textContent = res.category_created
                    ? `Saved (archived): Packages → Archived categories → ${res.category}`
                    : `Saved as archived: Packages → ${res.category} → Archived packages`;
            } catch (err) {
                btn.disabled = false;
                warn.textContent = err.message || "Could not create the package.";
                warn.hidden = false;
            }
        });
        card.append(warn, btn);
        log.append(card);
        log.scrollTop = log.scrollHeight;
    }

    async function send(text, key = topic) {
        const content = String(text || "").trim();
        if (!content || sendBtn.disabled) return;
        // Capture this topic's chat: the reply lands here even if the owner switches tabs meanwhile.
        const chat = chats[key];
        const { history, log } = chat;
        input.value = "";
        chips.hidden = true;
        const userMsg = addMessage(log, "user", content);
        history.push({ role: "user", content });
        chat.items.push({ role: "user", text: content });
        sendBtn.disabled = newChat.disabled = closeAll.disabled = true;
        const thinking = addTyping(log);
        try {
            const { reply, package_draft } = await window.apiClient.ai.packageChat(history.slice(-8), key);
            fillReply(thinking, reply);
            log.scrollTop = log.scrollHeight;
            history.push({ role: "assistant", content: reply.slice(0, 1500) });
            chat.items.push({ role: "assistant", text: reply });
            if (package_draft) {
                addDraft(log, package_draft);
                chat.items.push({ draft: package_draft });
            }
        } catch (_) {
            history.pop(); // let the owner retry the same question
            chat.items.pop();
            thinking.textContent = window.apiClient.ai.unavailableLine();
            // Retry swaps this error (and the question above it) for a fresh attempt.
            const retry = document.createElement("button");
            retry.type = "button";
            retry.className = "ai-retry";
            // Lucide refresh-cw icon
            retry.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/></svg>Try again';
            retry.addEventListener("click", () => {
                if (sendBtn.disabled) return;
                thinking.remove();
                userMsg.remove();
                send(content, key);
            });
            const row = document.createElement("div");
            row.append(retry);
            thinking.append(row);
        } finally {
            clearTimeout(thinking._slowTimer);
            thinking.classList.remove("is-thinking"); // becomes a normal reply bubble
            thinking.removeAttribute("aria-busy");
            sendBtn.disabled = newChat.disabled = closeAll.disabled = false;
            saveStore();
            input.focus();
        }
    }

    // Other scripts (e.g. the dashboard ideas card) open the chat on a topic and ask a question.
    // context, if given, is shown and sent as an earlier assistant turn so the AI knows what is being replied to.
    window.heigenAiChat = {
        ask(text, key = topic, context = "") {
            if (!PAGES[key]) key = topic;
            showTopic(key);
            if (!panel.matches(":popover-open")) panel.showPopover();
            const chat = chats[key];
            const ctx = String(context || "").trim().slice(0, 1500);
            if (ctx && !chat.history.some((h) => h.content === ctx)) {
                addMessage(chat.log, "assistant", ctx);
                chat.history.push({ role: "assistant", content: ctx });
                chat.items.push({ role: "assistant", text: ctx });
            }
            send(text, key);
        },
    };
})();
