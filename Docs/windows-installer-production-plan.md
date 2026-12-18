# Production Windows Installer Plan

## Recommendation

Produce one signed Windows installer for the Heigen Studio staff desktop app
and its bundled kiosk web UI. Keep the Django API and PostgreSQL database on
managed hosting and have both the Windows app and separately installed Android
kiosks connect to that API over HTTPS.

This keeps API and database credentials off customer workstations, lets staff
and Android kiosks share one source of truth, and avoids making one Windows PC
the production server. The installer should be self-contained for end users:
no Git, Node.js, Python, npm, or command window should be required.

The Android kiosk remains a separate Android app release. Its API URL must be
configurable to the same hosted API as the Windows client.

## Current State

- `electron-app/package.json` configures electron-builder's NSIS
  installer target.
- `npm run dist:win` now builds the desktop assets and kiosk web export, then
  creates the NSIS installer in `electron-app/release/`.
- The installer stages the kiosk export and excludes the repository `.env`
  and Django source tree.
- Packaged startup reads a validated HTTPS `apiBaseUrl` from per-user
  `settings.json`, defaulting to `https://tback.pinoyflex.tv/api`, and does not
  start Django.
- The desktop shell forwards the configured API URL to staff-page iframes,
  and the Electron kiosk server injects it into the static web kiosk.
  The Android kiosk remains a separate release.
- Packaged startup migrates saved loopback API settings to the hosted HTTPS API;
  source-checkout development retains its local API defaults.
- The current installer build is unsigned; production publication still
  requires code signing and clean-machine verification.
- `install-windows.bat` installs development runtimes and dependencies from
  the source checkout. Keep it and `starter.bat` as developer/local tools;
  they are not the customer installation path.

## Target Installer

Use the existing electron-builder NSIS target rather than introducing a
second installer framework.

The customer installer should:

1. Install the signed Heigen Studio desktop application.
2. Install a prebuilt static kiosk web export alongside the desktop app.
3. Create Start Menu and optional desktop shortcuts.
4. Provide normal upgrade and uninstall behavior without deleting user data.
5. Require no administrator privileges unless the Windows signing or install
   policy specifically requires them.
6. Exclude `.env`, database backups, source control data, Python environments,
   npm `node_modules`, and development scripts.
7. Store only non-secret per-user settings outside the install directory, such
   as the API base URL, under the user's application data directory.

The API endpoint should be changeable after installation through a supported
settings UI or documented per-user settings file. Validate that it is an
HTTPS URL before saving it. Do not use a client-side file to store server
credentials or secrets.

## Backend and Hosting

Deploy Django and PostgreSQL independently of the Windows installer:

- Host the API on a managed service with HTTPS and a stable production URL.
- Keep `DJANGO_SECRET_KEY`, database credentials, SMTP credentials, and other
  secrets in the hosting provider's secret store, not in the installer,
  repository, or client configuration.
- Set production `DEBUG` off and configure specific allowed hosts and CORS
  origins for the production web and kiosk clients.
- Run migrations as a controlled deployment step, not as an installer side
  effect or each desktop application's startup action.
- Configure database backups, restore testing, health monitoring, and an API
  error/log retention policy.
- Confirm production authentication, authorization, rate limiting, and
  database access policies before exposing the API publicly.

## Implementation Phases

### Phase 1: Runtime configuration

- [x] Define one canonical HTTPS API base URL setting for the Electron UI and
  web kiosk.
- [x] Read the desktop setting from per-user application data so it can be
  changed without rebuilding or reinstalling.
- [x] Provide a default hosted API URL, editable through per-user settings,
  and validate it rather than falling back to localhost.
- Keep Android kiosk API configuration separate from the Windows installer
  and document how both releases point at the same backend.

### Phase 2: Separate development and production startup

- Preserve the current source-checkout workflow for developers.
- [x] Make packaged production startup use only the configured remote API.
- [x] Remove the packaged client's Django process fallback and local database
  assumptions.
- [x] Serve the packaged kiosk locally while its API requests use the
  configured HTTPS host.

### Phase 3: Build the release artifact

- [x] Build the kiosk static export as part of Windows packaging.
- [x] Stage the export as `resources/kiosk` for electron-builder.
- [x] Exclude `.env` and the Django source tree from Electron resources.
- [x] Build only the Windows NSIS installer via `dist:win`; keep portable and
  ZIP builds as optional internal artifacts.
- Build from lockfiles in a clean Windows release environment and retain
  checksums and build/version metadata.

### Phase 4: Sign and publish

- Obtain and protect an organizational code-signing certificate.
- Sign the installer and application executables, then verify signatures on
  the published artifacts.
- Publish through a controlled HTTPS download page with version, checksum,
  supported Windows versions, release notes, and rollback instructions.
- Define an update strategy before promising automatic updates.

### Phase 5: Release verification

Test on clean supported Windows 10/11 machines with no developer tools:

- Install, launch, upgrade from the previous release, and uninstall.
- Confirm no Python, Node.js, Git, or terminal window is required.
- Confirm staff UI and kiosk web UI both reach the configured API.
- Change the API URL without reinstalling and verify invalid URLs are rejected.
- Confirm no `.env`, API/database credentials, backups, or developer files are
  present in the installer or installed application.
- Test offline, API unavailable, expired login, and server error behavior.
- Verify uninstall preserves user configuration and user-created data unless
  the user explicitly chooses to remove them.

## Release Gates

Do not call the installer production-ready until:

- A production API URL and hosting owner are identified.
- The API and database pass the backend security and operational checks above.
- Both Windows and Android clients use the same verified API contract.
- A signed installer passes clean-machine install/upgrade/uninstall tests.
- Automated artifact inspection confirms no secrets or development runtime
  dependencies are shipped.

## Important Scope Note

If the requirement is instead to run the API locally on the Windows PC, that
is a different deployment model. It needs a production WSGI server, secure
secret/configuration provisioning, persistent data paths, service lifecycle
management, database provisioning/backups, and an explicit LAN access policy
for Android kiosks. Do not ship the current `runserver` setup as that model.
