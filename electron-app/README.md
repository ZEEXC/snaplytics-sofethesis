# Electron Staff Admin Requirements

## Runtime Requirements

- Node.js 22.13+ or 24.3+ (current LTS recommended; same as the kiosk)
- npm 9+ (ships with modern Node.js)
- For source-checkout development, a backend API at `http://localhost:8000`

These are maintainer requirements. The installed Windows application includes
Electron and the static kiosk UI; end users do not need Node.js, npm, Python, or
a local Django backend.

## Build the Windows installer

From this directory, run:

```powershell
npm ci
npm run dist:win
```

The packaging command rebuilds the desktop assets and kiosk web export, then
creates the NSIS installer in `release/`. It does not include the repository
`.env` or Django source. The installer uses a centrally hosted HTTPS API. On first launch it creates
`%APPDATA%\heigen-admin\settings.json` with
`https://tback.pinoyflex.tv/api` as the default. Change `apiBaseUrl` there if
you move the API, then restart the app:

```json
{
  "apiBaseUrl": "https://tback.pinoyflex.tv/api"
}
```

The packaged app caches successful remote image responses on disk for up to
seven days, so saved images can be reused across pages and app restarts.
Source-checkout development keeps its existing cache behavior.

The API URL is a public endpoint, not a place for credentials. Keep database,
email, and Django secrets on the backend host. The Android kiosk is released
separately and must be configured for the same API.

The current build is unsigned. Sign and verify the installer and executables
with the organization's code-signing certificate before public distribution.

## Install Requirements

```bash
cd electron-app
npm install
```

Quick version check:

```bash
node -v
npm -v
```

## Project Dependencies

Dependencies are managed in `package.json`:

- `electron` (dev dependency)
- `dotenv`

Install and run from a shell:

```bash
cd electron-app
npm install
npm start
```

## Front-end assets (works offline)

The app no longer loads Tailwind, Chart.js, jsPDF or Google Fonts from the internet.
Local copies live in `vendor/`, `styles/fonts/` and `styles/tailwind.css`, and are committed.

After adding **new Tailwind classes** to any HTML/JS file, rebuild the CSS:

```bash
npm run build:assets   # one-off build (also runs automatically before `npm run dist`)
npm run watch:css      # rebuild on every save while editing markup
```

Shared look and behaviour:

- `styles/ui.css`: fonts (Inter for text, Montserrat for headings), brand and status colours, skeletons, badges, empty states, toasts, KPI cards
- `scripts/ui-kit.js`: applied automatically on every page. It shows a progress bar during requests, a spinner on the clicked button, skeletons for "Loading…" placeholders, badges for status words in tables, and empty states for "No … yet/found" rows, and it turns success alerts into toasts. Helpers: `HeigenUI.toast()`, `HeigenUI.emptyState()`.
- `scripts/shell-ui.js`: header buttons (search, kiosk, refresh, notifications) and the **Ctrl+K** quick search.
- `scripts/staff-shell.js`: keeps visited pages loaded so switching back is instant. Each page's data refreshes quietly when it's been 30 s since you last viewed it.

## Host the UI in a browser

The Electron shell cannot be hosted through ngrok, but the existing HTML/CSS/JS
frontend can be served as a regular website:

```bash
cd electron-app
npm run web
```

Open `http://127.0.0.1:4173`. To expose that UI publicly, install and authenticate the **official ngrok CLI**
once, then run:

```bash
npm run web:ngrok
```

The launcher uses the `ngrok` executable on your `PATH`, rather than the npm
package. This ensures it uses the same authenticated configuration as a direct
`ngrok http 4173` command. Confirm it is available with `ngrok version`.
If `ngrok` is installed but is not on the current terminal's `PATH`, set its
full path for this session, for example:

```powershell
$env:NGROK_PATH = "C:\path\to\ngrok.exe"
npm run web:ngrok
```

Authenticate the official CLI once. Keep the token in ngrok's local
configuration; do not put it in `package.json`, source code, or a committed
`.env` file:

```powershell
ngrok config add-authtoken "YOUR_NEW_TOKEN"
ngrok config check
```

If a token has been pasted into chat, source control, or another shared
location, revoke it and create a replacement before using it.

Only one process can use port `4173`. If you already ran `npm run web`, stop
that process with its PID, or use another port:

```powershell
$env:PORT = "4174"
npm run web:ngrok
```

Alternatively, if the existing local web server is still running, expose it
directly without starting a second web server:

```powershell
npx --yes ngrok http 4173
```

The default web server proxies browser `/api/...` requests to local Django on
port `8000`. This means you only need one ngrok tunnel. To start both local
processes from one PowerShell terminal:

```powershell
cd ..
Start-Process python -ArgumentList "manage.py", "runserver", "8000" `
    -WorkingDirectory "$PWD\Snaplytics"
cd .\electron-app
npm run web:ngrok
```

The same web server exposes a static Expo web export at `/kiosk/`.
`npm run web:ngrok` rebuilds the kiosk on every start into
`HeigenKiosk/dist-kiosk` with `KIOSK_BASE_URL=/kiosk`, so routes and asset
URLs live under `/kiosk/`. It also starts Django on `0.0.0.0:8000` when it is
not already running:

```powershell
cd electron-app
npm run web:ngrok
```

The public kiosk uses the static export and does not use Expo's development
server or port `8090`.

Then open `https://YOUR-NGROK-DOMAIN.ngrok-free.app/kiosk/` (including the
trailing slash). The kiosk uses
the same proxied `/api` path when opened through this public URL.

Do **not** run `ngrok http 8090` for this setup. Port `8090` is Expo's
development server and does not contain a `/kiosk` route, so that produces an
`Unmatched Route` page. The ngrok tunnel must target the web proxy on port
`4173`:

```powershell
cd electron-app
npm run web:ngrok
```

Before running it, start Django in the same terminal or another local process:

```powershell
cd ..\Snaplytics
python manage.py runserver 8000
cd ..\electron-app
npm run web:ngrok
```

For a separate public API tunnel, set
`$env:HEIGEN_API_URL = "https://YOUR-DJANGO-TUNNEL.ngrok-free.app/api"` and
`$env:HEIGEN_PROXY_API = "false"`. Electron desktop startup is unchanged and
continues to use its local API fallback.

## Public link with Cloudflare Tunnel (no bandwidth cap)

`npm run web:cloudflare` works like `web:ngrok`, but uses a Cloudflare
[Quick Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/do-more-with-tunnels/trycloudflare/)
instead of ngrok. It needs no account and has no bandwidth cap.

```powershell
cd electron-app
npm run web:cloudflare
```

It builds the kiosk, starts Django if needed, serves the staff web on port
`4174` (so it can run next to the ngrok link on `4173`), and opens the tunnel.
It prints a link such as `https://word-word-word-word.trycloudflare.com/`;
add `/kiosk/` for the kiosk. A new link can take a few seconds to start
working.

- `cloudflared` is installed automatically the first time (winget, otherwise
  the signed download from
  [GitHub](https://github.com/cloudflare/cloudflared/releases/latest)).
  `install.bat` also installs it. Set `CLOUDFLARED_PATH` to use another copy.
- The link changes on every start. For a link that never changes, use a named
  Cloudflare Tunnel with your own domain.
- Quick Tunnels are meant for testing: up to 200 requests in progress at once
  and no uptime guarantee.

## Run from desktop (no `npm start` typing)

Requires **Node.js** and **npm** on your PATH (same as `npm start`).

For a complete Windows setup, double-click
`..\install.bat` from the repository root. It installs the
backend, kiosk, and Electron dependencies, runs migrations, and starts all
three local services. The Electron launcher skips its embedded Django process
when started by `start-all-windows.bat`, so only one backend listens on port
8000.

| OS | What to do |
|----|----------------|
| **Windows** | Double-click `electron-app/Heigen-Admin.bat`, or copy a shortcut to your Desktop. |
| **macOS** | Double-click `electron-app/Heigen-Admin.command` (opens Terminal briefly, then Electron). |
| **Linux** | Run `chmod +x Heigen-Admin.sh` once, then double-click `Heigen-Admin.sh` if your file manager allows, **or** run `npm run desktop:install-menu` to add an app-menu entry (and a Desktop symlink when `~/Desktop` exists). |

The launch scripts set `HEIGEN_MONOREPO_ROOT` to the parent folder of `electron-app` so Django can find `Snaplytics/`. Override with env `HEIGEN_MONOREPO_ROOT` (or legacy `HEIGEN_REPO_ROOT`) if your layout differs.

## Packaged `.exe` / installers (electron-builder)

The all-in-one Windows installer bundles the Django backend and its Python
runtime. The target computer does not need Python, Node.js, or a repository
checkout.

```text
cd Snaplytics
python -m pip install -r requirements.txt
python -m pip install pyinstaller
cd ..\electron-app
npm install
npm run dist:win:all
```

| Command | Output (under `electron-app/release/`) |
|---------|----------------------------------------|
| `npm run dist:win:all` | **NSIS** setup plus portable and zip outputs, with the backend bundled. |
| `npm run dist:win` | Electron-only build; it still requires Python and backend dependencies. |
| `npm run dist:win-cross` | **Portable** exe + **zip** only — use from Linux/macOS CI **without Wine**. Unzip the zip if you prefer a folder layout. |
| `npm run dist:linux` | **AppImage** (x64). |
| `npm run dist:mac` | **DMG** (needs macOS). |

`dist:*` scripts run **`node scripts/electron-dist.cjs`** (sets `CSC_IDENTITY_AUTO_DISCOVERY=false` for unsigned builds) so **Windows** does not need the `cross-env` CLI.

Installed layout: `Snaplytics/` and the packaged `backend/` runtime are copied
under `resources/`. The all-in-one installer starts the bundled backend.

The backend still needs deployment configuration, including database and SMTP
environment variables. Do not commit credentials; provide a `.env` file next
to the installed `resources` directory or configure those variables in the
deployment environment.

Icons for the packaged app, shortcuts, and taskbar use **`assets/splash-heigen.png`** (see `build.icon` in `package.json` and `main.js`).

## Notes

- Electron starts Django from `Snaplytics/manage.py` on launch (see `main.js`).
- If environment variables are needed, define them in a local `.env` file.
- Staff auth token is required for protected API endpoints.
- Staff shell kiosk modal auto-detects Expo web using a smart scan (priority ports + local ranges like `8090-8110`) and uses the first reachable URL.
- When the Electron shell is running while an ngrok tunnel is active locally, it also checks the ngrok inspector and uses the public `/kiosk/` route automatically.
- `kioskWebUrl` in `localStorage` is still respected and checked first.
- Last successful kiosk URL is cached and retried first on the next open.
- Start kiosk web with `cd ../HeigenKiosk && npm start` (configured to `expo start --port 8090`) for Electron shell embedding.
