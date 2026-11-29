# Heigen Color Guide

The brand palette and how to use it in the staff app, the kiosk and pubmats.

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

How the palette is applied so far (claim pop-up and Customer Data Points column):

| Element | Light mode | Dark mode |
|---|---|---|
| Card / panel surface | `#FFFBF4` | App dark surface |
| Main text | `#334B54` | `#F6EFE3` |
| Secondary text | `#4F6E79` | App muted text |
| Highlight panel (e.g. points balance) | Gradient `#4F6E79` to `#668A96`, beige text | Same |
| Selected item border, check, pill | `#4F6E79` | `#BCD5BE` border, `#668A96` pill |
| Primary action (e.g. Claim) | `#DE7F73` fill, `#FFFBF4` text, hover `#d06d61` | `#DE7F73`, hover `#E8897D` |
| Progress bar | `#DE7F73` on `rgba(222, 127, 115, 0.2)` | `#E8897D` on `rgba(232, 137, 125, 0.22)` |
| Warning hint (e.g. "Needs X more pts") | `#c4685c` | Same |

Styles live in `electron-app/styles/main.css`, `customers.css` and `theme-dark.css`. The rest of the app still uses the older teal (`#165166`) and has not been moved to this palette yet.

## Pubmat notes

- Put the logo in one place only, for better recognition: top middle, or always the same top corner.
- On dark backgrounds, use yellow or green shades for accents (illustrations, icons).
- Leave space on all sides. Keep text away from the border.
