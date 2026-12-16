(function kioskSettingsPage() {
    const form = document.getElementById("kiosk-url-form");
    const urlInput = document.getElementById("kiosk-url");
    const saveButton = document.getElementById("save-kiosk-url");
    const status = document.getElementById("kiosk-url-status");
    const preview = document.getElementById("kiosk-url-preview");
    const content = document.getElementById("kiosk-settings-content");
    const demoCard = document.getElementById("dev-demo-db");
    const demoSwitch = document.getElementById("dev-demo-db-switch");
    const demoStatus = document.getElementById("dev-demo-db-status");

    function setStatus(message, isError) {
        status.textContent = message;
        status.classList.toggle("text-red-700", Boolean(isError));
        status.classList.toggle("text-green-700", !isError && Boolean(message));
    }

    function updatePreview(url) {
        preview.href = url;
        preview.hidden = false;
    }

    function canManageKiosk() {
        return Boolean(
            window.staffAuth &&
            typeof window.staffAuth.canManageKiosk === "function" &&
            window.staffAuth.canManageKiosk(),
        );
    }

    if (!canManageKiosk()) {
        form.hidden = true;
        setStatus("Only dev-mode staff can manage the kiosk URL.", true);
        return;
    }

    function showDemoDb(on) {
        demoSwitch.checked = on;
        demoStatus.textContent = on ? "On: showing demo data." : "Off: showing real data.";
    }

    async function initDemoDb() {
        const api = window.apiClient && window.apiClient.demoDb;
        if (!api || !demoCard || !demoSwitch || !demoStatus) return;

        demoCard.hidden = false;
        demoStatus.textContent = "Checking demo database status…";
        try {
            const state = await api.status();
            if (!state.allowed) {
                demoCard.hidden = true;
                return;
            }
            showDemoDb(!!state.on);
            demoSwitch.disabled = false;
        } catch (error) {
            demoStatus.textContent = `Could not load demo database status: ${error.message}`;
        }

        demoSwitch.addEventListener("change", async () => {
            const want = demoSwitch.checked;
            const ok = typeof window.heigenConfirm !== "function" || await window.heigenConfirm(
                want
                    ? "Switch the whole studio to demo data? Staff app and kiosk will show fake customers and bookings until you switch back. The first switch may take a minute while the demo data is built."
                    : "Switch back to real data? Anything done in demo stays in the demo database.",
                { title: want ? "Use demo data" : "Back to real data" },
            );
            if (!ok) {
                demoSwitch.checked = !want;
                return;
            }
            demoSwitch.disabled = true;
            demoStatus.textContent = "Switching…";
            try {
                const result = await api.set(want);
                if (!result || result.on !== want) throw new Error("The server did not switch. Try again.");
                if (result.token) sessionStorage.setItem("authToken", result.token);
                window.apiClient?.cache?.clear();
                window.top.location.reload();
            } catch (error) {
                demoSwitch.disabled = false;
                demoSwitch.checked = !want;
                demoStatus.textContent = error.message || "Could not switch the demo database.";
            }
        });
    }

    initDemoDb();
    saveButton.disabled = true;
    window.apiClient.kioskSettings.get()
        .then((settings) => {
            urlInput.value = settings.url;
            updatePreview(settings.url);
            setStatus("");
        })
        .catch((error) => {
            setStatus(`Could not load the current kiosk URL: ${error.message}`, true);
        })
        .finally(() => {
            saveButton.disabled = false;
        });

    form.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (!form.reportValidity()) return;

        saveButton.disabled = true;
        setStatus("Saving…");
        try {
            const settings = await window.apiClient.kioskSettings.updateUrl(urlInput.value.trim());
            urlInput.value = settings.url;
            updatePreview(settings.url);
            setStatus("Saved. Connected kiosk APKs will switch to this URL shortly.");
        } catch (error) {
            setStatus(`Could not save the kiosk URL: ${error.message}`, true);
        } finally {
            saveButton.disabled = false;
        }
    });
})();
