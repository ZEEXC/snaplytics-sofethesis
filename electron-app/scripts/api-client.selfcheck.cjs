// Self-check for the shared GET cache in api-client.js. Run: node electron-app/scripts/api-client.selfcheck.cjs
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const SRC = fs.readFileSync(path.join(__dirname, "api-client.js"), "utf8");

function setup({
    failStore = false,
    failVersion = false,
    locationSearch = "",
    apiBaseUrl = "",
} = {}) {
    const store = new Map();
    const sessionStorage = {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => {
            if (failStore && k.startsWith("apic:") && k !== "apic:ver") {
                throw Object.assign(new Error("full"), { name: "QuotaExceededError" });
            }
            store.set(k, String(v));
        },
        removeItem: (k) => store.delete(k),
        key: (i) => [...store.keys()][i] ?? null,
        get length() {
            return store.size;
        },
    };
    const calls = {};
    const urls = [];
    const state = { version: 1 };
    const seen = {};
    const fetch = async (url, opts) => {
        urls.push(url);
        const parsed = new URL(url, "http://127.0.0.1:8000");
        const p = `${parsed.pathname}${parsed.search}`.replace(/^\/api/, "");
        calls[p] = (calls[p] || 0) + 1;
        seen[p] = opts;
        if (p === "/cache/version/") {
            if (failVersion) throw new Error("down");
            return { ok: true, status: 200, json: async () => ({ v: state.version }) };
        }
        if (opts.method !== "GET") return { ok: true, status: 204 };
        return { ok: true, status: 200, json: async () => ({ path: p, n: calls[p] }) };
    };
    const ctx = {
        sessionStorage,
        fetch,
        AbortSignal,
        URL,
        URLSearchParams,
        console,
        __now: 1_000_000,
        location: { search: locationSearch },
    };
    ctx.window = ctx;
    if (apiBaseUrl) ctx.HEIGEN_API_BASE = apiBaseUrl;
    vm.createContext(ctx);
    vm.runInContext("Date.now = () => globalThis.__now;", ctx);
    vm.runInContext(SRC, ctx);
    sessionStorage.setItem("authToken", "tok-A");
    return { ctx, calls, urls, seen, state, store, tick: (ms) => (ctx.__now += ms) };
}

(async () => {
    // Repeat GET within 5 s: one network call, one version check.
    let t = setup();
    let a = await t.ctx._request("GET", "/packages/");
    let b = await t.ctx._request("GET", "/packages/");
    assert.equal(JSON.stringify(b), JSON.stringify(a)); // vm realms differ: compare by value
    assert.equal(t.calls["/packages/"], 1);
    assert.equal(t.calls["/cache/version/"], 1);
    assert.ok(
        t.urls.includes("http://127.0.0.1:8000/api/cache/version/"),
        "unconfigured development requests use the local API",
    );

    // Staff iframes receive the desktop API endpoint through their URL.
    const routed = setup({
        locationSearch: "?heigenApiBase=https%3A%2F%2Ftback.pinoyflex.tv%2Fapi",
    });
    await routed.ctx._request("GET", "/kiosk/settings/");
    await routed.ctx.apiClient.analytics.dashboard({
        date_from: "2026-11-01",
        date_to: "2026-11-30",
    });
    assert.ok(
        routed.urls.includes("https://tback.pinoyflex.tv/api/kiosk/settings/"),
        "kiosk settings requests use the configured hosted API",
    );
    assert.ok(
        routed.urls.includes(
            "https://tback.pinoyflex.tv/api/analytics/dashboard/?date_from=2026-11-01&date_to=2026-11-30",
        ),
        "analytics requests use the configured hosted API",
    );

    // A successful write clears the copies.
    await t.ctx._request("POST", "/bookings/", {});
    await t.ctx._request("GET", "/packages/");
    assert.equal(t.calls["/packages/"], 2);

    // Version changed elsewhere (kiosk booking): seen after the 5 s check window.
    t.state.version = 2;
    t.tick(5001);
    await t.ctx._request("GET", "/packages/");
    assert.equal(t.calls["/packages/"], 3);

    // Same version but older than 120 s: refetched.
    t.tick(120001);
    t.state.version = 2;
    await t.ctx._request("GET", "/packages/");
    assert.equal(t.calls["/packages/"], 4);

    // Old copies are dropped once the version moves, so they never fill the quota.
    const before = [...t.store.keys()].filter((k) => k.startsWith("apic:") && k !== "apic:ver");
    t.state.version = 3;
    t.tick(5001);
    await t.ctx._request("GET", "/other/");
    for (const k of before) assert.equal(t.store.has(k), false, k);

    // Skipped prefix is never cached.
    await t.ctx._request("GET", "/auth/profile/");
    await t.ctx._request("GET", "/auth/profile/");
    assert.equal(t.calls["/auth/profile/"], 2);

    // Another login never sees this user's copy.
    t.store.set("authToken", "tok-B");
    await t.ctx._request("GET", "/packages/");
    assert.equal(t.calls["/packages/"], 5);

    // Concurrent GETs share one version check.
    t = setup();
    await Promise.all([t.ctx._request("GET", "/a/"), t.ctx._request("GET", "/b/")]);
    assert.equal(t.calls["/cache/version/"], 1);

    // Version check is bounded and keeps the caller's priority.
    t = setup();
    await t.ctx._request("GET", "/notif/", null, { priority: "low" });
    assert.ok(t.seen["/cache/version/"].signal, "version check has a timeout");
    assert.equal(t.seen["/cache/version/"].priority, "low");

    // Logout drops the previous user's copies.
    t = setup();
    await t.ctx._request("GET", "/customers/");
    t.ctx.apiClient.cache.clear();
    assert.equal([...t.store.keys()].some((k) => k.startsWith("apic:")), false);

    // Storage full: request still returns data.
    t = setup({ failStore: true });
    a = await t.ctx._request("GET", "/customers/");
    assert.equal(a.path, "/customers/");

    // Version endpoint down: falls through to the network every time.
    t = setup({ failVersion: true });
    a = await t.ctx._request("GET", "/packages/");
    await t.ctx._request("GET", "/packages/");
    assert.equal(a.path, "/packages/");
    assert.equal(t.calls["/packages/"], 2);

    console.log("api-client self-check: OK");
})().catch((e) => {
    console.error(e);
    process.exit(1);
});
