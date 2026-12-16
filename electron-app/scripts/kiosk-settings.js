(function kioskSettingsPage() {
    const form = document.getElementById("kiosk-url-form");
    const urlInput = document.getElementById("kiosk-url");
    const saveButton = document.getElementById("save-kiosk-url");
    const status = document.getElementById("kiosk-url-status");
    const preview = document.getElementById("kiosk-url-preview");
    const content = document.getElementById("kiosk-settings-content");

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
