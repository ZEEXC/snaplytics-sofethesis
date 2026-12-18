const fs = require("node:fs");
const path = require("node:path");

const DEFAULT_API_BASE_URL = "https://tback.pinoyflex.tv/api";

function loadApiBaseUrl(settingsPath) {
    if (!fs.existsSync(settingsPath)) {
        fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
        fs.writeFileSync(
            settingsPath,
            `${JSON.stringify({ apiBaseUrl: DEFAULT_API_BASE_URL }, null, 2)}\n`,
            { encoding: "utf8", flag: "wx" },
        );
        return DEFAULT_API_BASE_URL;
    }

    let settings;
    try {
        settings = JSON.parse(fs.readFileSync(settingsPath, "utf8"));
    } catch (error) {
        throw new Error(`Could not read settings file ${settingsPath}: ${error.message}`);
    }

    const configuredApiBaseUrl = String(settings.apiBaseUrl || "").trim();
    if (!configuredApiBaseUrl) {
        settings.apiBaseUrl = DEFAULT_API_BASE_URL;
        fs.writeFileSync(settingsPath, `${JSON.stringify(settings, null, 2)}\n`, "utf8");
        return DEFAULT_API_BASE_URL;
    }

    const apiBaseUrl = configuredApiBaseUrl;
    let parsed;
    try {
        parsed = new URL(apiBaseUrl);
    } catch {
        throw new Error(`Set apiBaseUrl in ${settingsPath} to a valid HTTPS URL ending in /api.`);
    }

    if (
        ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname) &&
        /^\/api\/?$/i.test(parsed.pathname) &&
        !parsed.search &&
        !parsed.hash
    ) {
        settings.apiBaseUrl = DEFAULT_API_BASE_URL;
        fs.writeFileSync(settingsPath, `${JSON.stringify(settings, null, 2)}\n`, "utf8");
        return DEFAULT_API_BASE_URL;
    }

    if (
        parsed.protocol !== "https:" ||
        !parsed.hostname ||
        parsed.username ||
        parsed.password ||
        parsed.search ||
        parsed.hash ||
        !/\/api\/?$/i.test(parsed.pathname)
    ) {
        throw new Error(`Set apiBaseUrl in ${settingsPath} to a valid HTTPS URL ending in /api.`);
    }

    return parsed.toString().replace(/\/+$/, "");
}

function injectKioskApiBase(html, apiBaseUrl) {
    const source = String(html);
    const configScript = `<script>window.HEIGEN_API_BASE_URL=${JSON.stringify(apiBaseUrl)};</script>`;
    const configured = source.replace(/<\/head>/i, `${configScript}</head>`);
    if (configured === source) {
        throw new Error("The kiosk entry page is missing its closing head tag.");
    }
    return configured;
}

module.exports = { DEFAULT_API_BASE_URL, injectKioskApiBase, loadApiBaseUrl };
