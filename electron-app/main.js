const { app, BrowserWindow, ipcMain } = require("electron");
const fs = require("fs");
const path = require("path");
const { spawn, spawnSync } = require("child_process");
const http = require("http");

/** Window / packaged-app branding (same asset as electron-builder icon). */
const APP_ICON_PATH = path.join(__dirname, "assets", "logo-c.png");
function windowIconOptions() {
    return fs.existsSync(APP_ICON_PATH) ? { icon: APP_ICON_PATH } : {};
}

/** Repo root that contains `Snaplytics/` and `.env` (defaults to parent of this app). */
function getMonorepoRoot() {
    const raw =
        process.env.HEIGEN_MONOREPO_ROOT || process.env.HEIGEN_REPO_ROOT || "";
    const t = String(raw).trim();
    if (t) return path.resolve(t);
    // Packaged app: Snaplytics is shipped under process.resourcesPath (see electron-builder extraResources).
    if (app.isPackaged) {
        return path.resolve(process.resourcesPath);
    }
    return path.resolve(path.join(__dirname, ".."));
}

require("dotenv").config({ path: path.join(getMonorepoRoot(), ".env") });

let djangoProcess;
let kioskServer;
let mainWindow;
let splashWindow;
let djangoReady = false;
/** Matches the launch intro's backdrop (scripts/launch-intro.js) so the window never flashes white. */
const LAUNCH_BACKGROUND = "#07141b";
/** How long the splash card takes to grow into the app window (CSS animation inside the splash). */
const SPLASH_GROW_MS = 750;
const DJANGO_READY_MARKERS = [
    "Starting development server",
    "Watching for file changes",
    "Quit the server with CTRL-BREAK",
];
const MAIN_WINDOW_BOUNDS = {
    width: 1400,
    height: 900,
};
const MAIN_WINDOW_WEB_PREFERENCES = {
    nodeIntegration: false,
    contextIsolation: true,
    preload: path.join(__dirname, "preload.js"),
    /** Lets Web Audio / AudioContext run without a user gesture — booking chime otherwise silent until first click. */
    autoplayPolicy: "no-user-gesture-required",
};
function getBackendCommand() {
    if (app.isPackaged) {
        const executable = process.platform === "win32"
            ? "heigen-backend.exe"
            : "heigen-backend";
        const bundledBackend = path.join(process.resourcesPath, "backend", executable);
        if (fs.existsSync(bundledBackend)) {
            return {
                command: bundledBackend,
                args: [],
            };
        }
    }

    return {
        command: process.env.PYTHON_EXECUTABLE || "python",
        args: [path.join(getMonorepoRoot(), "Snaplytics", "manage.py"), "runserver"],
    };
}

// Used to avoid an arbitrary startup delay; resolved once Django reports it's ready.
let resolveDjangoReady;
const djangoReadyPromise = new Promise((resolve) => {
    resolveDjangoReady = resolve;
});

function getNgrokPublicUrl() {
    return new Promise((resolve) => {
        const request = http.get(
            "http://127.0.0.1:4040/api/tunnels",
            { timeout: 500 },
            (response) => {
                let body = "";
                response.setEncoding("utf8");
                response.on("data", (chunk) => {
                    body += chunk;
                });
                response.on("end", () => {
                    if (response.statusCode !== 200) {
                        resolve("");
                        return;
                    }
                    try {
                        const tunnels = JSON.parse(body).tunnels || [];
                        const tunnel = tunnels.find((item) =>
                            /^https:\/\//i.test(String(item.public_url || "")),
                        );
                        resolve(String(tunnel?.public_url || "").replace(/\/+$/, ""));
                    } catch {
                        resolve("");
                    }
                });
            },
        );
        request.on("error", () => resolve(""));
        request.on("timeout", () => {
            request.destroy();
            resolve("");
        });
    });
}

function startDjango() {
    // Path to Django project (Snaplytics backend — sibling of electron-app in the monorepo)
    const snaplyticsRoot = path.join(getMonorepoRoot(), "Snaplytics");
    const backend = getBackendCommand();
    djangoProcess = spawn(
        backend.command,
        backend.args,
        {
            cwd: snaplyticsRoot,
            env: {
                ...process.env,
                HEIGEN_MONOREPO_ROOT: getMonorepoRoot(),
            },
        },
    );

    djangoProcess.stdout.on("data", (data) => {
        const text = data.toString();
        console.log(`Django: ${text}`);

        // Django's default dev server logs include one of these lines when ready.
        // Keep this heuristic narrow to prevent false positives.
        if (
            !djangoReady &&
            DJANGO_READY_MARKERS.some((marker) => text.includes(marker))
        ) {
            djangoReady = true;
            resolveDjangoReady();
        }
    });

    djangoProcess.stderr.on("data", (data) => {
        console.error(`Django stderr: ${data.toString()}`);
    });

    djangoProcess.on("exit", (code, signal) => {
        console.log(`Django exited (code=${code}, signal=${signal || "none"})`);
    });
}

function startBundledKiosk() {
    if (!app.isPackaged) return;

    const kioskRoot = path.join(process.resourcesPath, "kiosk");
    if (!fs.existsSync(path.join(kioskRoot, "index.html"))) {
        console.error(`Bundled kiosk was not found: ${kioskRoot}`);
        return;
    }

    kioskServer = http.createServer((request, response) => {
        const requestPath = decodeURIComponent((request.url || "/").split("?")[0]);
        const relativePath = requestPath === "/" ? "index.html" : requestPath.slice(1);
        const candidate = path.resolve(kioskRoot, relativePath);
        const safeRoot = path.resolve(kioskRoot) + path.sep;
        const filePath = candidate.startsWith(safeRoot) ? candidate : path.join(kioskRoot, "index.html");
        const fallbackPath = path.join(kioskRoot, "index.html");
        const contentTypes = {
            ".css": "text/css",
            ".html": "text/html",
            ".js": "text/javascript",
            ".json": "application/json",
            ".png": "image/png",
            ".svg": "image/svg+xml",
            ".jpg": "image/jpeg",
            ".jpeg": "image/jpeg",
            ".woff": "font/woff",
            ".woff2": "font/woff2",
        };

        fs.readFile(filePath, (error, content) => {
            if (error) {
                fs.readFile(fallbackPath, (fallbackError, fallbackContent) => {
                    if (fallbackError) {
                        response.writeHead(404);
                        response.end("Kiosk asset not found");
                        return;
                    }
                    response.writeHead(200, { "Content-Type": "text/html" });
                    response.end(fallbackContent);
                });
                return;
            }
            response.writeHead(200, {
                "Content-Type": contentTypes[path.extname(filePath).toLowerCase()] || "application/octet-stream",
            });
            response.end(content);
        });
    });

    kioskServer.on("error", (error) => {
        if (error.code !== "EADDRINUSE") {
            console.error("Bundled kiosk server failed:", error);
        }
    });
    kioskServer.listen(8090, "127.0.0.1");
}

let djangoStopped = false;

/**
 * Stop the backend and everything it started. On Windows, a venv's python.exe is only a launcher that
 * starts the real interpreter as a child (and runserver's autoreloader adds another), so killing the
 * launcher alone leaves Django running and keeps the `npm start` console open. Kill the whole tree.
 */
function stopDjango() {
    if (!djangoProcess || djangoStopped || djangoProcess.exitCode !== null) return;
    djangoStopped = true;
    const pid = djangoProcess.pid;
    if (process.platform === "win32" && pid) {
        try {
            spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
            return;
        } catch {
            // fall through to a plain kill
        }
    }
    try {
        djangoProcess.kill();
    } catch {
        // Already exited.
    }
}

/**
 * The splash window is transparent and already the size of the app window's content area;
 * the intro draws a 640x400 card in its middle and later grows that card with a CSS animation.
 * (Resizing a real window frame by frame stutters on Windows.)
 */
function createSplashWindow(bounds) {
    splashWindow = new BrowserWindow({
        ...windowIconOptions(),
        ...bounds,
        frame: false,
        resizable: false,
        movable: false,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        // Transparent so the splash card's rounded corners show cleanly.
        transparent: true,
        backgroundColor: "#00000000",
        hasShadow: false,
        alwaysOnTop: true,
        focusable: false,
        show: true,
        webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
        },
    });
    // Clicks pass through the transparent area around the card.
    splashWindow.setIgnoreMouseEvents(true);
    // ?launch=splash plays the intro (scripts/launch-intro.js) and holds on the logo.
    splashWindow.loadFile(path.join(__dirname, "splash.html"), { query: { launch: "splash" } });
    splashWindow.on("closed", () => {
        splashWindow = null;
    });
}

function createWindow() {
    mainWindow = new BrowserWindow({
        ...windowIconOptions(),
        ...MAIN_WINDOW_BOUNDS,
        show: false,
        center: true,
        backgroundColor: LAUNCH_BACKGROUND,
        webPreferences: MAIN_WINDOW_WEB_PREFERENCES,
    });
    // ?launch=handoff shows the intro's last frame, then flies the logo into the login card.
    // The intro rewrites the URL (drops ?launch) while loading, which Electron reports as an aborted
    // load; the page itself is fine, so ignore that rejection.
    mainWindow.loadFile(path.join(__dirname, "index.html"), { query: { launch: "handoff" } }).catch(() => {});
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function whenSplashIntroDone() {
    return new Promise((resolve) => {
        if (!splashWindow || splashWindow.isDestroyed()) return resolve();
        const wc = splashWindow.webContents;
        const ask = () =>
            wc.executeJavaScript("window.hgIntroDone || null").then(resolve, resolve);
        if (wc.isLoading()) wc.once("did-finish-load", ask);
        else ask();
        wc.once("did-fail-load", resolve);
    });
}

function whenMainReady() {
    return new Promise((resolve) => {
        mainWindow.once("ready-to-show", resolve);
        mainWindow.webContents.once("did-fail-load", resolve);
    });
}

/** Fade the (already shown) app window from transparent to opaque. */
async function fadeInMainWindow(ms) {
    const startedAt = Date.now();
    for (;;) {
        if (!mainWindow || mainWindow.isDestroyed()) return;
        const t = Math.min(1, (Date.now() - startedAt) / ms);
        mainWindow.setOpacity(t);
        if (t >= 1) return;
        await wait(16);
    }
}

async function runLaunchSequence() {
    createWindow();
    createSplashWindow(mainWindow.getContentBounds());
    // Never strand the user: show the app window regardless after this long.
    const fallback = setTimeout(() => {
        if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) {
            mainWindow.setOpacity(1);
            mainWindow.show();
            if (splashWindow && !splashWindow.isDestroyed()) splashWindow.close();
        }
    }, 15000);

    await Promise.all([whenSplashIntroDone(), whenMainReady()]);

    // Grow the card to fill the window while the app window (title bar and all) fades in behind it.
    mainWindow.setOpacity(0);
    mainWindow.show();
    const grow =
        splashWindow && !splashWindow.isDestroyed()
            ? splashWindow.webContents
                  .executeJavaScript(`window.hgGrow ? window.hgGrow(${SPLASH_GROW_MS}) : null`)
                  .catch(() => {})
            : Promise.resolve();
    // Start the window fade a little after the card starts growing, so the frame appears as the card reaches it.
    const fade = wait(SPLASH_GROW_MS * 0.35).then(() => fadeInMainWindow(SPLASH_GROW_MS * 0.65));
    await Promise.all([grow, fade]);
    await wait(60);

    // The app window now shows the same frame underneath; drop the splash and hand off to login.
    if (splashWindow && !splashWindow.isDestroyed()) splashWindow.close();
    mainWindow.setOpacity(1);
    mainWindow.focus();
    clearTimeout(fallback);
    mainWindow.webContents
        .executeJavaScript("window.hgLaunchHandoff && window.hgLaunchHandoff()")
        .catch(() => {});
}

app.whenReady().then(() => {
    ipcMain.handle("heigen:get-ngrok-url", getNgrokPublicUrl);
    startBundledKiosk();
    if (process.env.HEIGEN_SKIP_DJANGO !== "1") {
        startDjango();
    }
    // Django boots while the launch intro plays.
    runLaunchSequence();
});

app.on("window-all-closed", () => {
    stopDjango();
    app.quit();
});

app.on("before-quit", () => {
    stopDjango();
    if (kioskServer) {
        kioskServer.close();
        kioskServer = null;
    }
});
