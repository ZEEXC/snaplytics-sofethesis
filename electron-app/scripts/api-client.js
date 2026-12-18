// scripts/api-client.js
// ============================================================================
// CENTRAL HTTP CLIENT  –  all data access goes through Django DRF.
// No Supabase SDK, no DB credentials in the renderer process.
// ============================================================================

const API_BASE =
    window.HEIGEN_API_BASE ||
    new URLSearchParams(window.location.search).get("heigenApiBase") ||
    "http://127.0.0.1:8000/api";
const CUSTOMER_LIST_TIMEOUT_MS = 120000;

// Shared GET cache: all page iframes share sessionStorage, so data fetched on one
// page is reused on the next while the server's version (bumped by every write,
// kiosk bookings included) is unchanged. Mirrors endpoints/api_cache.py.
const CACHE_PREFIX = "apic:";
const CACHE_VERSION_KEY = "apic:ver";
const VERSION_CHECK_MS = 5000;
const CACHE_MAX_AGE_MS = 120000; // = server MAX_AGE: bounds writes Django never sees
const CACHE_SKIP = ["/auth/", "/ai/", "/cron/", "/kiosk/", "/cache/", "/demo-mode/", "/demo-db/"];
let _versionInFlight = null;

function _hash(text) {
    let h = 0;
    for (let i = 0; i < text.length; i += 1) h = (h * 31 + text.charCodeAt(i)) | 0;
    return (h >>> 0).toString(36);
}

function _readJson(key) {
    try {
        return JSON.parse(sessionStorage.getItem(key) || "null");
    } catch (_) {
        return null;
    }
}

function _writeJson(key, value) {
    try {
        sessionStorage.setItem(key, JSON.stringify(value));
    } catch (_) {} // quota full: skip storing, the request still succeeds
}

function _clearCache() {
    for (let i = sessionStorage.length - 1; i >= 0; i -= 1) {
        const k = sessionStorage.key(i);
        if (k && k.startsWith(CACHE_PREFIX)) sessionStorage.removeItem(k);
    }
}

/** Server data version, re-checked at most every 5 s; null = unknown, don't use the cache. */
async function _currentVersion(options = {}) {
    const known = _readJson(CACHE_VERSION_KEY);
    if (known && Date.now() - known.at < VERSION_CHECK_MS) return known.v;
    if (!_versionInFlight) {
        _versionInFlight = _network("GET", "/cache/version/", null, {
            timeoutMs: VERSION_CHECK_MS,
            priority: options.priority,
        })
            .then((r) => {
                if (known && known.v !== r.v) _clearCache(); // old copies can never match again
                _writeJson(CACHE_VERSION_KEY, { v: r.v, at: Date.now() });
                return r.v;
            })
            .catch(() => null)
            .finally(() => {
                _versionInFlight = null;
            });
    }
    return _versionInFlight;
}

async function _request(method, path, body = null, options = {}) {
    if (method !== "GET") {
        const result = await _network(method, path, body, options);
        _clearCache();
        return result;
    }
    if (CACHE_SKIP.some((p) => path.startsWith(p))) {
        return _network(method, path, body, options);
    }
    const v = await _currentVersion(options);
    if (v === null) return _network(method, path, body, options);
    const key = CACHE_PREFIX + _hash(sessionStorage.getItem("authToken") || "") + ":" + path;
    const hit = _readJson(key);
    if (hit && hit.v === v && Date.now() - hit.at < CACHE_MAX_AGE_MS) return hit.data;
    const data = await _network(method, path, body, options);
    _writeJson(key, { v, at: Date.now(), data });
    return data;
}

async function _network(method, path, body = null, options = {}) {
    const token = sessionStorage.getItem("authToken");
    const headers = { "Content-Type": "application/json" };
    if (token) headers.Authorization = `Bearer ${token}`;
    const opts = { method, headers };
    if (body !== null) opts.body = JSON.stringify(body);
    // Background refreshes pass priority: "low" so they don't compete with user actions
    if (options.priority) opts.priority = options.priority;
    const timeoutMs = Number(options.timeoutMs);
    if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
        opts.signal = AbortSignal.timeout(timeoutMs);
    }

    try {
        const res = await fetch(`${API_BASE}${path}`, opts);

        if (!res.ok) {
            let detail = res.statusText;
            let body = null;
            try {
                body = await res.json();
                if (typeof body?.message === "string" && body.message.trim()) {
                    detail = body.message.trim();
                } else if (typeof body?.detail === "string" && body.detail.trim()) {
                    detail = body.detail.trim();
                } else if (Array.isArray(body?.detail)) {
                    detail = body.detail.map(String).join(" ");
                } else if (body && typeof body === "object") {
                    detail = JSON.stringify(body);
                }
            } catch (_) {
                try {
                    const text = await res.text();
                    if (text && text.trim()) detail = text.trim().slice(0, 600);
                } catch (_) {}
            }
            const err = new Error(detail);
            err.status = res.status;
            err.body = body;
            throw err;
        }
        return res.status === 204 ? null : res.json();
    } catch (err) {
        // AbortSignal.timeout() rejects with TimeoutError (AbortError in older engines)
        if (err?.name === "TimeoutError" || err?.name === "AbortError") {
            throw new Error(
                `Request timed out after ${Math.round(timeoutMs / 1000)}s. ` +
                    "Check that the Django server is running and responsive.",
                { cause: err },
            );
        }
        throw err;
    }
}

// Unwrap DRF PageNumberPagination responses only (count/next/previous + results).
// Do not unwrap arbitrary objects that happen to include a `results` array.
function _unwrap(data) {
    if (
        data &&
        typeof data === "object" &&
        !Array.isArray(data) &&
        Array.isArray(data.results) &&
        ("count" in data || "next" in data || "previous" in data)
    ) {
        return data.results;
    }
    return data;
}

const http = {
    get: (path, options) => _request("GET", path, null, options).then(_unwrap),
    post: (path, body) => _request("POST", path, body),
    put: (path, body) => _request("PUT", path, body),
    patch: (path, body) => _request("PATCH", path, body),
    delete: (path) => _request("DELETE", path),
};

window.apiClient = {
    auth: {
        staffAccounts: () => _request("GET", "/auth/staff-accounts/"),
        createStaffAccount: (data) => _request("POST", "/auth/signup/", data),
        updateStaffAccount: (userId, data) =>
            _request("PUT", `/auth/staff-accounts/${userId}/`, data),
        deleteStaffAccount: (userId) =>
            _request("DELETE", `/auth/staff-accounts/${userId}/`),
        restoreStaffAccount: (userId) =>
            _request("POST", `/auth/staff-accounts/${userId}/restore/`, {}),
        /** POST …/purge/ — StaffProfile.dev_mode only (backend enforced). */
        purgeStaffAccount: (userId) =>
            _request("POST", `/auth/staff-accounts/${userId}/purge/`, {}),
    },

    // ── Customers ─────────────────────────────────────────────────────────────
    customers: {
        /** GET /api/customers/all/ → full list for table page */
        listAll: () =>
            http.get("/customers/all/", { timeoutMs: CUSTOMER_LIST_TIMEOUT_MS }),
        listPage: (params = {}) => {
            const query = new URLSearchParams();
            Object.entries(params).forEach(([key, value]) => {
                if (value !== undefined && value !== null && String(value) !== "") {
                    query.set(key, String(value));
                }
            });
            return _request(
                "GET",
                `/customers/?${query.toString()}`,
                null,
                { timeoutMs: CUSTOMER_LIST_TIMEOUT_MS },
            );
        },
        /** GET /api/customers/<id>/ → detail with nested bookings */
        get: (id) => http.get(`/customers/${id}/`),
        /** POST /api/customers/ */
        create: (data) => http.post("/customers/", data),
        /** PUT /api/customers/<id>/ */
        update: (id, data) => http.put(`/customers/${id}/`, data),
        /** DELETE /api/customers/<id>/ → soft-delete (Internal Records) */
        remove: (id) => http.delete(`/customers/${id}/`),
        /** POST /api/customers/<id>/restore/ — ADMIN/OWNER */
        restore: (id) => http.post(`/customers/${id}/restore/`),
        /** POST /api/customers/<id>/purge/ — StaffProfile.dev_mode only (backend enforced). */
        purge: (id) => http.post(`/customers/${id}/purge/`),
        /** POST /api/customers/bulk-delete/  { ids:[…] } */
        bulkDelete: (ids) =>
            http.post("/customers/bulk-delete/", { ids: [...ids] }),
        /** POST /api/customers/<id>/claim-package/  { package_id } — redeem points for package */
        claimPackage: (id, data) =>
            http.post(`/customers/${id}/claim-package/`, data),
        /** GET /api/customers/<id>/action-logs/ — staff auth; metadata.customer_id match */
        actionLogs: (id) => http.get(`/customers/${id}/action-logs/`),
    },

    /** GET/PATCH /api/loyalty-settings/ — earn vs redeem pesos-per-point (singleton) */
    loyaltySettings: {
        get: () => http.get("/loyalty-settings/"),
        patch: (data) => http.patch("/loyalty-settings/", data),
        /** POST /api/loyalty-settings/preview/ — dry run of new earn/claim rates */
        preview: (data) => http.post("/loyalty-settings/preview/", data),
    },

    loyalty: {
        /** GET /api/loyalty/eligible/ → [{ id, name, email, points, consent, packages }] (http.get unwraps {count, results}) */
        eligible: () => http.get("/loyalty/eligible/"),
        /** POST /api/loyalty/eligible/email/ → { sent_count, skipped, errors } */
        sendEmail: (data) => http.post("/loyalty/eligible/email/", data),
    },

    // ── Bookings ──────────────────────────────────────────────────────────────
    bookings: {
        /** GET /api/customers/<cid>/bookings/ */
        listForCustomer: (cid) => http.get(`/customers/${cid}/bookings/`),

        /** GET /api/bookings/?status=Pending,Ongoing  (notification panel). Paged at 20, so read every page. */
        listPendingOngoing: async (options = {}) => {
            const all = [];
            for (let page = 1; ; page++) {
                const data = await _request("GET", `/bookings/?status=Pending,Ongoing&page=${page}`, null, options);
                if (Array.isArray(data)) return data;
                all.push(...(data?.results || []));
                if (!data?.next) return all;
            }
        },

        /** GET /api/bookings/?page&ordering&date_from&date_to&status&search&with_summary (Bookings page) */
        // _request, not http.get: the page needs count and summary, which _unwrap drops.
        list: (params = {}) => _request("GET", `/bookings/?${new URLSearchParams(params).toString()}`),

        /** GET /api/bookings/<bid>/ */
        get: (bid) => http.get(`/bookings/${bid}/`),

        /** POST /api/customers/<cid>/bookings/ */
        create: (cid, data) => http.post(`/customers/${cid}/bookings/`, data),

        /** PUT /api/customers/<cid>/bookings/<bid>/ */
        update: (cid, bid, data) =>
            http.put(`/customers/${cid}/bookings/${bid}/`, data),

        /** PATCH /api/bookings/<bid>/status/  { session_status } */
        updateStatus: (bid, session_status) =>
            http.patch(`/bookings/${bid}/status/`, { session_status }),

        /** DELETE /api/customers/<cid>/bookings/<bid>/ */
        remove: (cid, bid) => http.delete(`/customers/${cid}/bookings/${bid}/`),

        /** DELETE /api/bookings/<bid>/  (notification panel deny) */
        removeById: (bid) => http.delete(`/bookings/${bid}/`),

        /** PATCH /api/bookings/<bid>/  (partial update, e.g. coupon_id) */
        patch: (bid, data) => http.patch(`/bookings/${bid}/`, data),

        /**
         * POST /api/bookings/import-batch/
         * Body: { rows: [{ customer_id | email | full_name, package_id?, session_date?, session_status?, total_price?, number?, consent? }] }
         */
        importBatch: (rows) =>
            http.post("/bookings/import-batch/", { rows }),
    },

    // ── Packages / Addons ─────────────────────────────────────────────────────
    /** purge on packages/addons/categories/coupons: StaffProfile.dev_mode only (backend). */
    packages: {
        list: () => http.get("/packages/"),
        create: (data) => http.post("/packages/", data),
        update: (id, data) => http.put(`/packages/${id}/`, data),
        patch: (id, data) => http.patch(`/packages/${id}/`, data),
        remove: (id) => http.delete(`/packages/${id}/`),
        restore: (id) => http.post(`/packages/${id}/restore/`),
        purge: (id) => http.post(`/packages/${id}/purge/`),
    },
    addons: {
        list: () => http.get("/addons/"),
        create: (data) => http.post("/addons/", data),
        update: (id, data) => http.put(`/addons/${id}/`, data),
        patch: (id, data) => http.patch(`/addons/${id}/`, data),
        remove: (id) => http.delete(`/addons/${id}/`),
        restore: (id) => http.post(`/addons/${id}/restore/`),
        purge: (id) => http.post(`/addons/${id}/purge/`),
    },
    categories: {
        list: () => http.get("/categories/"),
        create: (data) => http.post("/categories/", data),
        update: (id, data) => http.put(`/categories/${id}/`, data),
        patch: (id, data) => http.patch(`/categories/${id}/`, data),
        remove: (id) => http.delete(`/categories/${id}/`),
        restore: (id) => http.post(`/categories/${id}/restore/`),
        purge: (id) => http.post(`/categories/${id}/purge/`),
    },

    // ── Analytics (chart data) ────────────────────────────────────────────────
    analytics: {
        /**
         * GET /api/analytics/dashboard/?date_from=YYYY-MM-DD&date_to=YYYY-MM-DD
         * → { risk_overview, booking_trends, package_popularity, filters }
         */
        dashboard: (params = {}) => {
            const q = new URLSearchParams();
            if (params.date_from) q.set("date_from", params.date_from);
            if (params.date_to) q.set("date_to", params.date_to);
            if (params.range) q.set("range", params.range); // "all" = every confirmed booking
            const qs = q.toString();
            return _request(
                "GET",
                `/analytics/dashboard/${qs ? `?${qs}` : ""}`,
            );
        },
        /** GET /api/analytics/model-metrics/ */
        modelMetrics: () => _request("GET", "/analytics/model-metrics/"),
        /** POST /api/analytics/model-metrics/recompute-recommendation/ */
        recomputeRecommendationMetrics: () =>
            _request(
                "POST",
                "/analytics/model-metrics/recompute-recommendation/",
                {},
            ),
    },

    // Server reuses GET answers until data changes; this makes the next reads recompute.
    cache: {
        /** POST /api/cache/bust/ → 204 */
        bust: () => _request("POST", "/cache/bust/", {}),
        /** Drop this window's shared GET copies (for writes that bypass _request). */
        clear: () => _clearCache(),
    },

    // ── Recommendations ───────────────────────────────────────────────────────
    recommendations: {
        /**
         * GET /api/recommendations/popular/?k=3
         * Returns top-K globally popular package+addon combos.
         * Shape: { recommendations:[{package, addons, base_price, total_price, score, source}], count, generated_at }
         */
        popular: (k = 3) => _request("GET", `/recommendations/popular/?k=${k}`),

        /**
         * GET /api/recommendations/<customer_id>/?k=3
         * Personalized recommendations for a specific customer.
         */
        forCustomer: (customerId, k = 3) =>
            _request("GET", `/recommendations/${customerId}/?k=${k}`),

        /**
         * POST /api/recommendations/rebuild/
         * Exports DB → CSV and rebuilds popularity artifact CSVs.
         * Busts in-memory caches so the next popular() call is fresh.
         */
        rebuild: () => _request("POST", "/recommendations/rebuild/", {}),
    },

    // ── Renewal prediction ───────────────────────────────────────────────────
    renewal: {
        forCustomer: (customerId) => _request("GET", `/renewal/${customerId}/`),
    },

    // ── Coupons ─────────────────────────────────────────────────────────────
    coupons: {
        list: () => http.get("/coupons/"),
        customerList: (customerId) =>
            _request("GET", `/customers/${customerId}/coupons/`),
        create: (data) => http.post("/coupons/", data),
        get: (id) => http.get(`/coupons/${id}/`),
        update: (id, data) => http.put(`/coupons/${id}/`, data),
        remove: (id) => http.delete(`/coupons/${id}/`),
        restore: (id) => http.post(`/coupons/${id}/restore/`),
        purge: (id) => http.post(`/coupons/${id}/purge/`),
        send: (id, data) => http.post(`/coupons/${id}/send/`, data),
        /** POST /api/coupons/<id>/send-email/  { customer_ids, subject, body } */
        sendEmail: (id, data) => http.post(`/coupons/${id}/send-email/`, data),
        /** GET /api/coupons/<id>/history/ — recipients + redemptions */
        history: (id) => http.get(`/coupons/${id}/history/`),
        /** POST /api/coupons/validate/  { code, customer_id, subtotal } */
        validate: (code, customerId, subtotal) =>
            _request("POST", "/coupons/validate/", {
                code: (code || "").trim(),
                customer_id: customerId,
                subtotal: Number(subtotal) || 0,
            }),
    },
    // ── Groq AI helpers (ADMIN/OWNER; 503 when no Groq key works) ──
    ai: {
        /** Random friendly line to show when an AI call fails (every key already tried server-side). */
        unavailableLine: () => {
            const lines = [
                "The AI stepped out for a coffee. Try again in a minute.",
                "Our AI is still in the darkroom developing ideas. Give it a minute.",
                "The AI blinked mid-shot. Retake in a minute?",
                "Lens cap's still on the AI. Try again shortly.",
                "The AI is changing film rolls. Back in a minute.",
                "The AI is out of focus right now. Try again soon.",
            ];
            return lines[Math.floor(Math.random() * lines.length)];
        },
        /** GET /api/ai/insights/?date_from&date_to → { insights: [{title, detail, action}] } */
        insights: (params = {}) => {
            const q = new URLSearchParams();
            if (params.date_from) q.set("date_from", params.date_from);
            if (params.date_to) q.set("date_to", params.date_to);
            if (params.range) q.set("range", params.range); // "all" = every confirmed booking
            const qs = q.toString();
            return _request("GET", `/ai/insights/${qs ? `?${qs}` : ""}`);
        },
        /** POST /api/ai/coupon-html/ { coupon_id, prompt } → { subject, html_body } */
        couponHtml: (data) => http.post("/ai/coupon-html/", data),
        /** POST /api/ai/package-chat/ { page, messages: [{role, content}] } → { reply, package_draft }; page = dashboard|packages|coupons */
        packageChat: (messages, page) => http.post("/ai/package-chat/", { messages, page }),
        /** POST /api/ai/package-create/ { draft } → 201 { package_id, category, category_created }; 409 on name/category conflict */
        packageCreate: (draft) => http.post("/ai/package-create/", { draft }),
    },
    /** GET/POST /api/demo-mode/ → {on}. Any signed-in staff can switch; off restores the data saved at on (can take a while). */
    demo: {
        status: () => _request("GET", "/demo-mode/"),
        set: (on) => _request("POST", "/demo-mode/", { on: !!on }, { timeoutMs: 180000 }),
    },
    /** GET/POST /api/demo-db/ → {on, allowed}. Dev accounts switch the server to the dummy demo database (it restarts). */
    demoDb: {
        status: () => _request("GET", "/demo-db/"),
        set: (on) => _request("POST", "/demo-db/", { on: !!on }, { timeoutMs: 300000 }),
    },
    kioskSettings: {
        /** Public GET /api/kiosk/settings/; URL changes require a dev-mode account. */
        get: () => _request("GET", "/kiosk/settings/"),
        updateUrl: (url) => _request("PATCH", "/kiosk/settings/", { url }),
    },
    emailTemplates: {
        list: () => http.get("/email-templates/"),
        create: (data) => http.post("/email-templates/", data),
        update: (id, data) => http.put(`/email-templates/${id}/`, data),
        remove: (id) => http.delete(`/email-templates/${id}/`),
    },
    recycleBin: {
        /** GET /api/recycle-bin/ — ADMIN/OWNER (Internal Records); soft-deleted items only */
        list: () => _request("GET", "/recycle-bin/"),
    },
    actionLogs: {
        list: (filters = {}) => {
            const q = new URLSearchParams();
            q.set("limit", String(filters.limit || 200));
            if (filters.offset) q.set("offset", String(filters.offset));
            if (filters.with_count) q.set("with_count", "1");
            if (filters.exclude_type_prefix) {
                q.set("exclude_type_prefix", String(filters.exclude_type_prefix));
            }
            if (filters.q) q.set("q", String(filters.q));
            if (filters.actor) q.set("actor", String(filters.actor));
            if (filters.action_type) q.set("action_type", String(filters.action_type));
            if (filters.date_from) q.set("date_from", String(filters.date_from));
            if (filters.date_to) q.set("date_to", String(filters.date_to));
            return _request("GET", `/action-logs/?${q.toString()}`);
        },
    },
};

// Occasion tag for packages/categories (keys match backend/occasions.py). "" = Auto (AI/keyword).
window.heigenOccasions = {
    LABELS: {
        graduation: "Graduation", christmas: "Christmas / holiday", valentines: "Valentine's",
        birthday: "Birthday", family: "Family", couple: "Couple", maternity: "Maternity",
        newborn: "Newborn / baby", wedding: "Wedding / prenup", general: "General",
    },
    /** Fill a <select>: Auto first (showing the current auto tag), then every occasion. */
    fill(select, rec) {
        if (!select) return;
        const auto = rec && !rec.occasion_locked && this.LABELS[rec.occasion];
        const opts = [["", auto ? `Auto: ${auto}` : "Auto (AI picks)"], ...Object.entries(this.LABELS)];
        select.replaceChildren(...opts.map(([v, t]) => new Option(t, v)));
        select.value = rec && rec.occasion_locked ? rec.occasion : "";
    },
    /** Value for the API: a key locks it; "" hands it back to the auto-tagger. */
    value(select) {
        return select ? select.value : "";
    },
};
