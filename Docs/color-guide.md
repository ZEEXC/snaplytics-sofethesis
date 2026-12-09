# Heigen Brand Guide

Colors, logo, fonts, icons, shapes and images for the staff app, the kiosk and pubmats.

Contents: [Colors](#primary-colors) · [Logo](#logo) · [Typography](#typography) · [Icons](#icons) · [Shape, shadow and spacing](#shape-shadow-and-spacing) · [Motion](#motion) · [Photos and images](#photos-and-images) · [Asset files](#asset-files) · [Pubmat notes](#pubmat-notes)

## Primary colors

| Name | Hex | RGB | CMYK |
|---|---|---|---|
| Blue-grey | `#668A96` | 102, 138, 150 | 32, 8, 0, 41 |
| Pale beige | `#F6EFE3` | 246, 239, 227 | 0, 3, 8, 4 |
| Coral | `#E8897D` | 232, 137, 125 | 0, 41, 46, 9 |

## Secondary colors

| Name | Hex | Use |
|---|---|---|
| Dark blue-grey | `#4F6E79` | Dark backgrounds, text on light backgrounds |
| Deep coral | `#DE7F73` | Dark backgrounds, calls to action |
| Pale beige | `#F6EFE3` | Light backgrounds, text on dark backgrounds |
| Mint green | `#BCD5BE` | Light backgrounds, accents on dark backgrounds |
| Soft yellow | `#FFDB7F` | Light backgrounds, accents on dark backgrounds |

Each secondary color also has three lighter tints (see the brand board) for hovers, fills and tracks.

## Text colors

| Text color | Hex | Use on |
|---|---|---|
| Pale beige | `#F6EFE3` | Dark backgrounds: all blues and pinks/corals |
| Off-white | `#FFFBF4` | Dark backgrounds |
| Dark blue-grey | `#4F6E79` | Light backgrounds: beige, mint, yellow |
| Darkest blue | `#334B54` | Light backgrounds, for headings and main text |

Rule: on any blue or coral background use beige text. On beige, mint or yellow backgrounds use one of the dark blues.

## Background pairings

| Background | Text | Accent |
|---|---|---|
| `#4F6E79` | `#F6EFE3` / `#FFFBF4` | `#BCD5BE` or `#FFDB7F` |
| `#DE7F73` | `#F6EFE3` / `#FFFBF4` | `#FFDB7F` |
| `#F6EFE3` | `#334B54` / `#4F6E79` | `#DE7F73` |
| `#BCD5BE` | `#334B54` / `#4F6E79` | `#4F6E79` |
| `#FFDB7F` | `#334B54` / `#4F6E79` | `#DE7F73` |

## In the app

How the palette is applied so far (claim pop-up, Customer Data Points column and the AI chat package draft card):

| Element | Light mode | Dark mode |
|---|---|---|
| Card / panel surface | `#FFFBF4` | App dark surface |
| Main text | `#334B54` | `#F6EFE3` |
| Secondary text | `#4F6E79` | App muted text |
| Highlight panel (e.g. points balance) | Gradient `#4F6E79` to `#668A96`, beige text | Same |
| Selected item border, check, pill | `#4F6E79` | `#71AAD0` border, `#2B7A96` pill |
| Primary action (e.g. Claim) | `#DE7F73` fill, `#FFFBF4` text, hover `#d06d61` | `#DE7F73`, hover `#E8897D` |
| Progress bar | `#DE7F73` on `rgba(222, 127, 115, 0.2)` | `#E8897D` on `rgba(232, 137, 125, 0.22)` |
| Warning hint (e.g. "Needs X more pts") | `#c4685c` | Same |
| List bullets on a light card | `#DE7F73` | Same |
| Dashed "draft" outline (AI suggestions) | `#4F6E79` | `#71AAD0` |

Styles live in `electron-app/styles/main.css`, `customers.css` and `theme-dark.css`. The whole staff app now uses this palette: the old teal (`#165166`) maps to `#4F6E79`, its darker shades to `#334B54`, Dark mode keeps its steel-blue accent (`#71AAD0`, chips `#2B7A96`, buttons `#468BB9`) instead of mint, by preference.

## Logo

- Name in text: **Heigen Studio**. Use it as the `alt` text of every logo image.
- Two versions exist:
  - **Full logo** (mark plus wordmark): the expanded sidebar, the kiosk header, pubmats.
  - **Mark only**: the collapsed sidebar, app icons, favicons and other small spaces.
- Kiosk files: `HeigenKiosk/assets/heigen-studio-logo.png` (stacked) and `heigen-studio-logo-horizontal.png` (horizontal). Use the horizontal one in wide, short spaces such as headers.
- The staff app sidebar (`electron-app/pages/staff_admin/shell.html`) still loads both logos from builder.io URLs. Offline, or if builder.io removes the files, the sidebar shows no logo. Move them into `electron-app/assets/` the next time they change.
- Clear space: leave at least the height of the letter "H" in the logo on every side. Nothing else goes inside that space.
- Backgrounds: on blue-grey or coral, use the light (beige) logo. On beige, mint, yellow or white, use the dark blue logo. On photos, place the logo on a calm area or on a solid brand-color band.
- Do not stretch, rotate, recolor outside the palette, add shadows or outlines, or put the logo on a busy part of a photo.
- One logo per screen or pubmat, always in the same place (see [Pubmat notes](#pubmat-notes)).

## Typography

Two fonts, both bundled with the staff app in `electron-app/styles/fonts/`, so they work offline:

| Role | Font | CSS token | Use for |
|---|---|---|---|
| Display | Montserrat | `var(--font-display)` | Page titles, card and modal headings, big numbers (prices, KPIs), buttons |
| Body | Inter | `var(--font-body)` | Body text, tables, form fields, labels, help text |

- The fallback is Segoe UI, then the system font. Do not add other font families (the old Poppins, Lato and others are being removed, see `ui-consistency-plan.md`).
- Weights: 400 for body, 600 for labels and emphasis, 700 for headings and buttons, 800 only for the largest page titles.
- The kiosk (`HeigenKiosk`) uses the device system font with the scale in `HeigenKiosk/src/constants/theme.js` (`typography`).
- Type scale. Use these sizes and avoid new in-between values:

| Use | Staff app | Kiosk |
|---|---|---|
| Page title | 1.5–2rem, 800 | 30 (h1) |
| Section or modal heading | 1.125rem, 700 | 24 / 20 (h2 / h3) |
| Card heading | 1rem, 700 | 18 (h4) |
| Body | 0.875rem (14px) | 16 |
| Small text, tables, buttons | 0.8125rem (13px) | 14 |
| Caption, chip, table header | 0.75rem (12px) | 12 |
| Price or KPI number | 1.5rem or more, 700 | 28 / 36 |

- Case: sentence case for titles, buttons and labels ("Create package", not "Create Package"). All caps only for small table headers and chips, with a little letter spacing.
- Peso amounts: `₱1,500`, formatted with `toLocaleString("en-PH")` (or `formatPrice` in `electron-app/scripts/`).

## Icons

- Staff app: inline SVG icons in the Lucide/Feather outline style: `viewBox="0 0 24 24"`, `fill="none"`, `stroke="currentColor"`, `stroke-width="2"`, round caps and joins. New icons must match. Copy them from [lucide.dev](https://lucide.dev) (ISC license).
- Icons take the text color (`currentColor`). Give an icon its own color only when it shows a status.
- Sizes: 16px inside buttons and chips, 20px in navigation and toolbars, 24px for empty states and large actions.
- Decorative icons get `aria-hidden="true"`. An icon-only button needs an `aria-label`.
- Kiosk: `HeigenKiosk/src/components/Icon.js` maps Ionicons names to Unicode symbols, so no icon font has to load. Add new icons to that map. Do not install an icon package.
- Emoji: only in short, friendly spots such as the "✨ Ask AI" button. Not in tables, forms or error messages.
- Pubmats: simple line or flat illustrations. On dark backgrounds use yellow `#FFDB7F` or mint `#BCD5BE`.

## Shape, shadow and spacing

Use the tokens in `electron-app/styles/main.css` (`:root`) and `HeigenKiosk/src/constants/theme.js`. Do not add new values.

| Token | Value | Use for |
|---|---|---|
| `--heigen-radius-xs` | 4px | Tiny tags, the tail corner of chat bubbles |
| `--heigen-radius-sm` | 8px | Inputs, small buttons, tabs |
| `--heigen-radius` | 12px | Cards, panels, dropdowns |
| `--heigen-radius-lg` | 16px | Modals, large panels, pop-ups |
| `--heigen-radius-pill` | 999px | Main buttons, chips, badges, toggles |

| Shadow token | Use for |
|---|---|
| `--heigen-shadow-sm` | Cards resting on the page |
| `--heigen-shadow-surface` | Large surfaces and panels |
| `--heigen-shadow-md` | Menus, pop-overs, floating buttons |
| `--heigen-shadow-sidebar` | The sidebar only |

- Keep shadows soft and blue-grey tinted (`rgba(79, 110, 121, …)`). No hard black shadows, no colored glows.
- Spacing steps: 4, 8, 12, 16, 20, 24, 32px (kiosk `spacing`, xs to xxxl). Use 16px card padding, 12px between items in a card and 24px between sections.
- Borders: 1px, `--heigen-border-ui` (`#e3eaed`). A dashed border means a draft or suggestion that is not saved yet (for example, AI package ideas).
- Touch targets: buttons at least 36px high in the staff app and 44px on the kiosk.

## Motion

- Default transition: `var(--heigen-transition)` (0.22s, ease-out curve). Hovers can use 0.15s.
- Animate opacity, color and small movements (a few px). Avoid big slides and bounces.
- Always respect `prefers-reduced-motion: reduce`: change movement to a simple fade, or remove it.

## Photos and images

- Style: warm, natural light, real people, soft backgrounds. Prefer the studio's own photos over stock photos.
- Package and category cards use a cover crop (`exportCoverCropFromFile` and `exportCoverCropFromUrl` in `electron-app/scripts/`), so keep faces near the center.
- Upload size: about 1200px on the long side, JPG or WebP. The backend checks the upload size (`validate_image_upload_size`).
- When there is no photo, the app shows a placeholder (`HEIGEN_MEDIA_PLACEHOLDER_DATA_URL`; on the kiosk, `DEFAULT_CATEGORY_IMAGE_URL`). The kiosk defaults are Unsplash links. Replace them with studio photos before launch.
- Text over a photo needs a dark blue-grey overlay (for example `rgba(51, 75, 84, 0.55)`) or a solid band, with beige text.
- Every content image gets a short `alt` text. Decorative images get `alt=""`.

## Asset files

| Asset | File | Notes |
|---|---|---|
| Kiosk logo, stacked | `HeigenKiosk/assets/heigen-studio-logo.png` | |
| Kiosk logo, horizontal | `HeigenKiosk/assets/heigen-studio-logo-horizontal.png` | |
| Kiosk app icon | `HeigenKiosk/assets/icon.png`, `adaptive-icon.png` | Set in `HeigenKiosk/app.json` |
| Kiosk favicon | `HeigenKiosk/assets/favicon.png` | |
| Kiosk splash | `HeigenKiosk/assets/splash.png` | |
| Staff app splash | `electron-app/assets/splash-heigen.png` | |
| Staff app icon | `electron-app/assets/logo-c.ico` | Named in `electron-app/package.json`, but **the file is missing** |
| Sidebar logos | builder.io URLs in `shell.html` | Move into `electron-app/assets/` |
| Guest page image | `electron-app/pages/guest/image/guest.png` | |
| Fonts | `electron-app/styles/fonts/*.woff2` | Inter and Montserrat, Latin and Latin Extended |

Naming for new files: lowercase with hyphens, starting with `heigen-` (for example `heigen-logo-mark.svg`). Use SVG for logos and icons, PNG for app icons, and WebP or JPG for photos.

## Pubmat notes

- Put the logo in one place only, for better recognition: top middle, or always the same top corner.
- On dark backgrounds, use yellow or green shades for accents (illustrations, icons).
- Leave space on all sides. Keep text away from the border.
- Use Montserrat for headlines and Inter for details, the same as in the app.
- Use one background color from the [pairings table](#background-pairings), with its text and accent colors.
- One main message, one photo and one call to action (for example "Book now") per pubmat.
