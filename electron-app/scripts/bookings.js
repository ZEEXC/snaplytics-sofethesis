// scripts/bookings.js – staff Bookings page: period, status, search, sort; server-side paging.
(function bookingsPage() {
    // Server page size (REST_FRAMEWORK PAGE_SIZE), used only to draw the pager.
    var PAGE_SIZE = 20;
    var DAY_MS = 24 * 60 * 60 * 1000;
    var STATUS = {
        BOOKED: { label: "Done", cls: "done" },
        Pending: { label: "Pending", cls: "pending" },
        Ongoing: { label: "Ongoing", cls: "ongoing" },
        Cancelled: { label: "Cancelled", cls: "cancelled" },
    };
    var PRESETS = ["today", "week", "this_month", "last_month", "this_year", "all"];
    // from / to: local-midnight Dates, both inclusive; null means open-ended.
    var state = { from: null, to: null, status: "", sort: "date", desc: true, search: "" };
    var loadToken = 0;
    var loadedOnce = false;

    function $(id) { return document.getElementById(id); }

    function escapeHtml(value) {
        return String(value == null ? "" : value)
            .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
    }

    function peso(n) {
        return "₱" + Number(n || 0).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }

    function count(n) { return Number(n || 0).toLocaleString("en-PH"); }

    // yyyy-mm-dd in local time, for <input type="date">.
    function ymd(d) {
        return d ? d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0") : "";
    }

    function localDay(value) {
        var p = String(value || "").split("-").map(Number);
        return p.length === 3 && p[0] ? new Date(p[0], p[1] - 1, p[2]) : null;
    }

    /** [from, to] dates (inclusive) for a preset, or [null, null] for all time. */
    function presetDates(range, now) {
        var y = now.getFullYear(), m = now.getMonth(), d = now.getDate();
        switch (range) {
            case "today": return [new Date(y, m, d), new Date(y, m, d)];
            case "week": {
                var monday = d - ((now.getDay() + 6) % 7);
                return [new Date(y, m, monday), new Date(y, m, monday + 6)];
            }
            case "this_month": return [new Date(y, m, 1), new Date(y, m + 1, 0)];
            case "last_month": return [new Date(y, m - 1, 1), new Date(y, m, 0)];
            case "this_year": return [new Date(y, 0, 1), new Date(y, 11, 31)];
            default: return [null, null];
        }
    }

    function isFullMonth(from, to) {
        return from.getDate() === 1 && ymd(to) === ymd(new Date(from.getFullYear(), from.getMonth() + 1, 0));
    }

    function isFullYear(from, to) {
        return from.getMonth() === 0 && from.getDate() === 1 && ymd(to) === ymd(new Date(from.getFullYear(), 11, 31));
    }

    function periodLabel(from, to) {
        if (!from && !to) return "All time";
        if (!from) return "Until " + to.toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric" });
        if (!to) return "From " + from.toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric" });
        if (ymd(from) === ymd(to)) return from.toLocaleDateString("en-PH", { weekday: "short", month: "long", day: "numeric", year: "numeric" });
        if (isFullYear(from, to)) return String(from.getFullYear());
        if (isFullMonth(from, to)) return from.toLocaleDateString("en-PH", { month: "long", year: "numeric" });
        var sameYear = from.getFullYear() === to.getFullYear();
        return from.toLocaleDateString("en-PH", sameYear ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" }) +
            " – " + to.toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric" });
    }

    /** Same-length period before (dir -1) or after (dir 1): a month stays a month, a year a year. */
    function shiftPeriod(from, to, dir) {
        if (isFullYear(from, to)) return [new Date(from.getFullYear() + dir, 0, 1), new Date(from.getFullYear() + dir, 11, 31)];
        if (isFullMonth(from, to)) {
            var y = from.getFullYear(), m = from.getMonth() + dir;
            return [new Date(y, m, 1), new Date(y, m + 1, 0)];
        }
        var days = Math.round((to - from) / DAY_MS) + 1;
        return [
            new Date(from.getFullYear(), from.getMonth(), from.getDate() + dir * days),
            new Date(to.getFullYear(), to.getMonth(), to.getDate() + dir * days),
        ];
    }

    function setPeriod(from, to) {
        state.from = from;
        state.to = to;
        $("bookingsDateFrom").value = ymd(from);
        $("bookingsDateTo").value = ymd(to);
        $("bookingsPeriodLabel").textContent = periodLabel(from, to);
        var bounded = Boolean(from && to);
        $("bookingsPrev").disabled = !bounded;
        $("bookingsNext").disabled = !bounded;
        // Light up the quick period that matches, so stepping back to this month re-selects it.
        var now = new Date();
        PRESETS.forEach(function (range) {
            var dates = presetDates(range, now);
            var on = ymd(dates[0]) === ymd(from) && ymd(dates[1]) === ymd(to);
            $("bookingsRangeChips").querySelector("[data-range='" + range + "']").setAttribute("aria-pressed", on ? "true" : "false");
        });
    }

    function query(page) {
        var params = { page: page, ordering: (state.desc ? "-" : "") + state.sort, with_summary: 1 };
        // Local midnights as UTC instants: the server compares real moments, not its own timezone.
        if (state.from) params.date_from = state.from.toISOString();
        // "To" is inclusive on screen; the server wants the exclusive next midnight.
        if (state.to) params.date_to = new Date(state.to.getFullYear(), state.to.getMonth(), state.to.getDate() + 1).toISOString();
        if (state.status) params.status = state.status;
        if (state.search) params.search = state.search;
        return params;
    }

    function renderHead() {
        // aria-sort only on the sorted column (the active look comes from th[aria-sort] in main.css).
        document.querySelectorAll("#bookingsHead th[data-sort]").forEach(function (th) {
            if (th.getAttribute("data-sort") === state.sort) th.setAttribute("aria-sort", state.desc ? "descending" : "ascending");
            else th.removeAttribute("aria-sort");
        });
    }

    function renderSummary(s) {
        s = s || {};
        document.querySelectorAll("#bookingsStatusChips [data-count]").forEach(function (el) {
            el.textContent = count(s[el.getAttribute("data-count")]);
        });
        $("kpiTotal").textContent = count(s.total);
        $("kpiTotalNote").textContent = s.cancelled ? count(s.cancelled) + " cancelled" : "None cancelled";
        $("kpiRevenue").textContent = peso(s.revenue);
        $("kpiAverage").textContent = s.done ? peso((s.revenue || 0) / s.done) : "—";
        $("kpiWaiting").textContent = count((s.pending || 0) + (s.ongoing || 0));
        $("kpiWaitingNote").textContent = count(s.pending) + " pending · " + count(s.ongoing) + " ongoing";
    }

    // Session day of a booking: the ISO session_date, else the server's "M/D/YYYY" display date.
    function bookingDay(b) {
        if (b.session_date) {
            var dt = new Date(b.session_date);
            if (!Number.isNaN(dt.getTime())) return new Date(dt.getFullYear(), dt.getMonth(), dt.getDate());
        }
        var p = String(b.date || "").split("/").map(Number);
        return p.length === 3 && p[2] ? new Date(p[2], p[0] - 1, p[1]) : null;
    }

    function dayCell(b) {
        var day = bookingDay(b);
        if (!day) return "<span class='bk-strong'>—</span>";
        var today = new Date();
        var diff = Math.round((day - new Date(today.getFullYear(), today.getMonth(), today.getDate())) / DAY_MS);
        var hint = diff === 0 ? "Today" : diff === 1 ? "Tomorrow" : diff === -1 ? "Yesterday" : day.toLocaleDateString("en-PH", { weekday: "long" });
        return "<span class='bk-strong'>" + escapeHtml(day.toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric" })) + "</span>" +
            "<span class='bk-sub'>" + escapeHtml(hint) + "</span>";
    }

    function paymentNote(b) {
        if (b.loyaltyClaim) return "Points claim";
        var gcash = Number(b.gcash_payment) > 0, cash = Number(b.cash_payment) > 0;
        if (gcash && cash) return "GCash + Cash";
        return gcash ? "GCash" : cash ? "Cash" : "";
    }

    function renderRows(rows) {
        $("bookingsBody").innerHTML = rows.map(function (b) {
            var st = STATUS[b.session_status || "BOOKED"] || { label: b.session_status, cls: "pending" };
            var name = b.customer_name || (b.customerId ? "Customer #" + b.customerId : "—");
            var customer = b.customerId
                ? "<a href='customer-details.html?id=" + Number(b.customerId) + "' class='staff-nested-table-link hg-pii'>" + escapeHtml(name) + "</a>"
                : "<span class='bk-strong'>" + escapeHtml(name) + "</span>";
            var contact = b.customer_contact || b.customer_email || "";
            var pay = paymentNote(b);
            return "<tr class='action-log-row'>" +
                "<td class='px-4 py-3 whitespace-nowrap bk-ref'>#" + Number(b.id) + "</td>" +
                "<td class='px-4 py-3 whitespace-nowrap'>" + dayCell(b) + "</td>" +
                "<td class='px-4 py-3'>" + customer + (contact ? "<span class='bk-sub hg-pii'>" + escapeHtml(contact) + "</span>" : "") + "</td>" +
                "<td class='px-4 py-3'><span class='bk-strong'>" + escapeHtml(b.packageName || "—") + "</span>" +
                    (b.category_name ? "<span class='bk-sub'>" + escapeHtml(b.category_name) + "</span>" : "") + "</td>" +
                "<td class='px-4 py-3 text-right whitespace-nowrap tabular-nums'><span class='bk-strong'>" + (b.total == null ? "—" : peso(b.total)) + "</span>" +
                    (pay ? "<span class='bk-sub'>" + escapeHtml(pay) + "</span>" : "") + "</td>" +
                "<td class='px-4 py-3'><span class='bk-status bk-status--" + st.cls + "'>" + escapeHtml(st.label) + "</span></td>" +
                "</tr>";
        }).join("");
    }

    function skeletonRows() {
        var row = "<tr>" + "<td class='px-4 py-3.5'><span class='hg-skel' style='width:70%;height:0.8rem'></span></td>".repeat(6) + "</tr>";
        $("bookingsBody").innerHTML = row.repeat(6);
    }

    function showEmpty(empty) {
        $("bookingsRegion").classList.toggle("hidden", empty);
        $("bookingsEmpty").classList.toggle("hidden", !empty);
        if (empty) {
            $("bookingsEmptyText").textContent = state.search
                ? "No booking matches “" + state.search + "” in " + periodLabel(state.from, state.to) + "."
                : "Nothing in " + periodLabel(state.from, state.to) + " for this status. Try another period.";
        }
    }

    // Called by the pager buttons as window.bookingsGoToPage(n).
    async function goToPage(page) {
        var token = ++loadToken;
        var cur = Math.max(1, page | 0);
        renderHead();
        // First load: skeleton rows. Later loads: keep the old rows, dimmed, so nothing jumps.
        if (!loadedOnce) { skeletonRows(); showEmpty(false); }
        $("bookingsRegion").setAttribute("aria-busy", "true");
        try {
            var data = await window.apiClient.bookings.list(query(cur));
            if (token !== loadToken) return; // a newer filter change already started
            var rows = Array.isArray(data && data.results) ? data.results : [];
            var total = Number(data && data.count) || 0;
            loadedOnce = true;
            renderSummary(data && data.summary);
            renderRows(rows);
            showEmpty(!rows.length);
            renderPager("bookingsPagination", cur, total, PAGE_SIZE, "bookingsGoToPage");
            $("bookingsStatus").textContent = count(total) + " bookings, " + periodLabel(state.from, state.to);
        } catch (err) {
            if (token !== loadToken) return;
            // Page past the end (data shrank since the pager was drawn): start over.
            if (err && err.status === 404 && cur > 1) return goToPage(1);
            console.error("[bookings] failed:", err);
            window.heigenAlert(err && err.message ? err.message : "Failed to load bookings.");
        } finally {
            if (token === loadToken) $("bookingsRegion").removeAttribute("aria-busy");
        }
    }
    window.bookingsGoToPage = goToPage;

    function loadBookings() {
        return goToPage(1);
    }
    window.loadBookings = loadBookings;

    document.addEventListener("DOMContentLoaded", function () {
        var initial = presetDates("this_month", new Date());
        setPeriod(initial[0], initial[1]);

        $("bookingsRangeChips").addEventListener("click", function (ev) {
            var btn = ev.target.closest("[data-range]");
            if (!btn) return;
            var dates = presetDates(btn.getAttribute("data-range"), new Date());
            setPeriod(dates[0], dates[1]);
            loadBookings();
        });
        ["bookingsPrev", "bookingsNext"].forEach(function (id, i) {
            $(id).addEventListener("click", function () {
                if (!state.from || !state.to) return;
                var dates = shiftPeriod(state.from, state.to, i === 0 ? -1 : 1);
                setPeriod(dates[0], dates[1]);
                loadBookings();
            });
        });
        ["bookingsDateFrom", "bookingsDateTo"].forEach(function (id) {
            $(id).addEventListener("change", function () {
                var from = localDay($("bookingsDateFrom").value);
                var to = localDay($("bookingsDateTo").value);
                if (from && to && from > to) { var t = from; from = to; to = t; } // picked backwards
                setPeriod(from, to);
                loadBookings();
            });
        });
        $("bookingsStatusChips").addEventListener("click", function (ev) {
            var btn = ev.target.closest("[data-status]");
            if (!btn) return;
            state.status = btn.getAttribute("data-status");
            $("bookingsStatusChips").querySelectorAll("[data-status]").forEach(function (b) {
                b.setAttribute("aria-pressed", b === btn ? "true" : "false");
            });
            loadBookings();
        });
        $("bookingsHead").addEventListener("click", function (ev) {
            var th = ev.target.closest("th[data-sort]");
            if (!th || !ev.target.closest("button")) return;
            var key = th.getAttribute("data-sort");
            // Same column flips direction; a new column starts newest/biggest first, names A–Z.
            state.desc = key === state.sort ? !state.desc : ["id", "date", "total"].indexOf(key) >= 0;
            state.sort = key;
            loadBookings();
        });
        var searchTimer = null;
        $("bookingsSearch").addEventListener("input", function (ev) {
            clearTimeout(searchTimer);
            searchTimer = setTimeout(function () {
                state.search = String(ev.target.value || "").trim();
                loadBookings();
            }, 300);
        });
        $("refreshBookingsBtn").addEventListener("click", loadBookings);

        loadBookings();
    });
})();
