// scripts/loyalty-claim.js
// Shared "claim a package with loyalty points" UI for Customer Data and the
// customer profile. Needs alert-modal.js (modal styles, heigenAlert) and
// api-client.js. Cost rule mirrors backend/loyalty_utils.claim_points_for_package.

(function installLoyaltyClaim(global) {
    const DEFAULT_SETTINGS = { pesos_per_point_earn: 100, pesos_per_point_redeem: 50 };

    function esc(s) {
        return String(s ?? "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;");
    }

    /** Whole points to claim a package: ceil(promo price if > 0, else price / redeem rate). */
    function claimCost(pkg, settings) {
        const rate = Number((settings || DEFAULT_SETTINGS).pesos_per_point_redeem) || 50;
        const promo = Number(pkg?.promo_price);
        const price = Number.isFinite(promo) && promo > 0 ? promo : Number(pkg?.price ?? 0);
        if (!Number.isFinite(price) || price <= 0) return 0;
        return Math.ceil(price / rate);
    }

    /** Fewest points that claim any package, or null if none is claimable. */
    function cheapestCost(packages, settings) {
        const costs = (packages || []).map((p) => claimCost(p, settings)).filter((c) => c > 0);
        return costs.length ? Math.min(...costs) : null;
    }

    function canClaim(customer, packages, settings) {
        const min = cheapestCost(packages, settings);
        return min != null && Number(customer?.loyaltyPoints || 0) >= min;
    }

    /**
     * Modal: pick a package and spend points on it.
     * Resolves to the updated customer from the API, or null if cancelled/failed.
     */
    function openClaimModal(customer, packages, settings) {
        const balance = Number(customer?.loyaltyPoints || 0);
        const fmt = (n) => Number(n).toLocaleString("en-PH", { maximumFractionDigits: 1 });
        const items = (packages || [])
            .map((p) => ({ p, cost: claimCost(p, settings) }))
            .filter((o) => o.cost > 0)
            .sort((a, b) => a.cost - b.cost);
        const open = items.filter((o) => o.cost <= balance);
        const locked = items.filter((o) => o.cost > balance);
        // Native radios (visually hidden): keyboard arrows, focus and screen-reader grouping for free.
        const card = ({ p, cost }, isLocked) => `
                <label class="loyalty-claim-option${isLocked ? " is-locked" : ""}">
                    <input type="radio" name="loyaltyClaimPkg" value="${esc(p.id)}" data-cost="${cost}" ${isLocked ? "disabled" : ""} />
                    <span class="loyalty-claim-check" aria-hidden="true"></span>
                    <span class="loyalty-claim-option-body">
                        <span class="loyalty-claim-option-name">${esc(p.name)}</span>
                        <span class="loyalty-claim-option-sub">${p.category ? `${esc(p.category)} · ` : ""}${
                            isLocked ? `Needs ${fmt(cost - balance)} more pts` : `${fmt(balance - cost)} pts left after`
                        }</span>
                    </span>
                    <span class="loyalty-claim-cost">${fmt(cost)} pts</span>
                </label>`;
        const lockedHtml = locked.length
            ? `<details class="loyalty-claim-locked">
                   <summary>Not enough points yet <span>${locked.length}</span></summary>
                   ${locked.map((o) => card(o, true)).join("")}
               </details>`
            : "";
        const cards = items.length
            ? (open.length
                  ? open.map((o) => card(o, false)).join("")
                  : '<div class="loyalty-claim-empty">No package is affordable yet.</div>') + lockedHtml
            : "";

        const host = document.createElement("div");
        host.className = "heigen-alert-host";
        host.style.display = "flex";
        host.innerHTML = `
            <div class="heigen-alert-card heigen-confirm-card loyalty-claim-card" role="dialog" aria-modal="true" aria-labelledby="loyaltyClaimTitle">
                <div id="loyaltyClaimTitle" class="heigen-alert-title">Claim package with points</div>
                <div class="loyalty-claim-balance">
                    <span class="loyalty-claim-balance-label">${esc(customer?.name || `Customer #${customer?.id}`)}'s balance</span>
                    <span class="loyalty-claim-balance-value">${fmt(balance)} <small>pts</small></span>
                    <span class="loyalty-claim-balance-hint" aria-live="polite">${open.length} of ${items.length} packages available</span>
                </div>
                <div class="loyalty-claim-list" role="radiogroup" aria-labelledby="loyaltyClaimTitle">
                    ${cards || '<div class="loyalty-claim-empty">No packages can be claimed with points.</div>'}
                </div>
                <div class="loyalty-claim-error" role="alert"></div>
                <div class="heigen-confirm-actions">
                    <button type="button" class="heigen-confirm-btn heigen-confirm-cancel" data-act="cancel">Cancel</button>
                    <button type="button" class="heigen-confirm-btn heigen-confirm-ok heigen-confirm-safe" data-act="ok" disabled>Select a package</button>
                </div>
            </div>`;
        document.body.appendChild(host);
        const okBtn = host.querySelector('[data-act="ok"]');
        const selected = () => host.querySelector('input[name="loyaltyClaimPkg"]:checked');
        global.HeigenModal?.open(host, () => close(null));
        const errorEl = host.querySelector(".loyalty-claim-error");
        (host.querySelector('input[name="loyaltyClaimPkg"]:not(:disabled)') || okBtn).focus();
        const hintEl = host.querySelector(".loyalty-claim-balance-hint");
        host.addEventListener("change", () => {
            const r = selected();
            errorEl.textContent = "";
            okBtn.disabled = !r;
            okBtn.textContent = r ? `Claim for ${fmt(r.dataset.cost)} pts` : "Select a package";
            if (r) hintEl.innerHTML = `After claim: <strong>${fmt(balance - Number(r.dataset.cost))} pts</strong>`;
        });

        return new Promise((resolve) => {
            function close(value) {
                host.remove();
                resolve(value);
            }
            host.addEventListener("click", async (e) => {
                if (e.target === host || e.target.dataset.act === "cancel") return close(null);
                if (e.target.dataset.act !== "ok") return;
                const r = selected();
                if (!r) {
                    errorEl.textContent = "Select a package to claim.";
                    return;
                }
                e.target.disabled = true;
                try {
                    const updated = await global.apiClient.customers.claimPackage(customer.id, {
                        package_id: parseInt(r.value, 10),
                    });
                    close(updated);
                    global.heigenAlert("Package claimed.");
                } catch (err) {
                    e.target.disabled = false;
                    errorEl.textContent = err.message || "Failed to claim package.";
                }
            });
        });
    }

    global.loyaltyClaim = { DEFAULT_SETTINGS, claimCost, cheapestCost, canClaim, openClaimModal };
})(window);
