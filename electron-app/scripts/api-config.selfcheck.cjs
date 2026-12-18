const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
    DEFAULT_API_BASE_URL,
    injectKioskApiBase,
    loadApiBaseUrl,
} = require("./api-config");

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "heigen-api-config-"));
const settingsPath = path.join(tempRoot, "settings.json");

try {
    assert.equal(loadApiBaseUrl(settingsPath), DEFAULT_API_BASE_URL);
    assert.deepEqual(JSON.parse(fs.readFileSync(settingsPath, "utf8")), {
        apiBaseUrl: DEFAULT_API_BASE_URL,
    });

    fs.writeFileSync(settingsPath, JSON.stringify({ apiBaseUrl: "" }));
    assert.equal(loadApiBaseUrl(settingsPath), DEFAULT_API_BASE_URL);
    assert.deepEqual(JSON.parse(fs.readFileSync(settingsPath, "utf8")), {
        apiBaseUrl: DEFAULT_API_BASE_URL,
    });

    fs.writeFileSync(settingsPath, JSON.stringify({ apiBaseUrl: "https://api.example.com/api/" }));
    assert.equal(loadApiBaseUrl(settingsPath), "https://api.example.com/api");

    for (const apiBaseUrl of [
        "http://127.0.0.1:8000/api",
        "http://localhost:8000/api/",
        "http://[::1]:8000/api",
    ]) {
        fs.writeFileSync(settingsPath, JSON.stringify({ apiBaseUrl }));
        assert.equal(loadApiBaseUrl(settingsPath), DEFAULT_API_BASE_URL);
        assert.deepEqual(JSON.parse(fs.readFileSync(settingsPath, "utf8")), {
            apiBaseUrl: DEFAULT_API_BASE_URL,
        });
    }

    for (const apiBaseUrl of [
        "http://api.example.com/api",
        "https://api.example.com",
        "https://user:password@api.example.com/api",
        "https://api.example.com/api?debug=true",
    ]) {
        fs.writeFileSync(settingsPath, JSON.stringify({ apiBaseUrl }));
        assert.throws(() => loadApiBaseUrl(settingsPath), /valid HTTPS URL ending in \/api/);
    }

    assert.equal(
        injectKioskApiBase("<head></head>", "https://api.example.com/api"),
        '<head><script>window.HEIGEN_API_BASE_URL="https://api.example.com/api";</script></head>',
    );
    assert.throws(() => injectKioskApiBase("<body></body>", "https://api.example.com/api"), /closing head tag/);
} finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
}

console.log("api-config self-check: OK");
