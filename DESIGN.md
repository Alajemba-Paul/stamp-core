# DESIGN.md

Locked visual, motion, and copy tokens for STAMP Protocol web surfaces (`email-gateway/src/sandbox.ts` and `email-gateway/src/checkout.ts`).

## 1. Philosophy & Signature Move
- Restrained dark surface, single blue brand accent (`#3b82f6`), semantic color always paired with text.
- Zero external CDN dependencies, zero decorative glows, zero nested cards, zero emoji icons, zero grid backgrounds.
- **Signature move:** Two-track atomic handoff. The upper message envelope stops at the center `STAMP Relay` gate (`Held · 48h` / `Held · 402`), clears after `Verify & Settle`, and only then unlocks the lower Cross-Harness Context Handoff Lane.

## 2. Color Tokens
| Token | Value | Role |
| --- | --- | --- |
| `--bg` | `#0b0d10` | Page background |
| `--card` | `#12161c` | Primary surface card |
| `--surface` | `#0e1217` | Input, segmented track, SVG node fill |
| `--border` | `#232a35` | Hairline border |
| `--border-subtle` | `#1b212b` | Internal section divider |
| `--text` | `#e8edf5` | Primary text (>14:1 on `--bg`) |
| `--muted` | `#8b95a7` | Secondary text and labels (>5.5:1 on `--bg` and `--card`) |
| `--accent` | `#3b82f6` | Primary CTA and focus ring |
| `--accent-hover` | `#2563eb` | Primary CTA hover |
| `--accent-soft` | `rgba(59, 130, 246, 0.14)` | Selected pill / step tint |
| `--accent-border` | `rgba(59, 130, 246, 0.4)` | Selected pill / step hairline |
| `--warn-bg` / `--warn-fg` | `#2b220d` / `#fbbf24` | Held / 402 / 48h quarantine state |
| `--ok-bg` / `--ok-fg` | `#0d2b1f` / `#4ade80` | Released / settled state |
| `--fail-bg` / `--fail-fg` | `#2e1518` / `#f87171` | Error / rejected state |

## 3. Typography & Geometry
- Sans: `ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, sans-serif`
- Mono: `ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace` (headers, IDs, amounts, network IDs)
- Tight type scale (4 styles): Display (`clamp(28px, 4.5vw, 38px)`), Section heading (`16–20px`), Body (`13.5–15.5px`), Meta/Mono (`11–12.5px`).
- Use `font-variant-numeric: tabular-nums` on step numbers, amounts, and timers.
- 4/8-pt spacing scale; concentric radii: card `16px`, inner track/panel `12px`, control `8px`, pill `999px`.
- Hit targets: `36–44px` minimum height on all interactive controls.

## 4. Motion Tokens
- Enter / travel easing: `cubic-bezier(0.22, 1, 0.36, 1)` (ease-out, fast-start, soft-stop).
- Exit easing: `cubic-bezier(0.4, 0, 1, 1)` (ease-in).
- Press/hover: `100–160ms` (default `150ms`).
- State transitions: `150–250ms` (default `220ms`).
- Layout transitions: `200–350ms` (default `280ms`).
- Packet travel: `420–520ms`.
- Animate `transform` and `opacity` only (zero layout shift, never scale from `0`).
- Respect `prefers-reduced-motion: reduce`: disable transitions and freeze packets at stage `04 Context Handoff`.

## 5. Do's & Don'ts
- **Do:** Keep one filled primary button per view (Von Restorff).
- **Do:** Pair every status color with readable text (`Held · 48h`, `Verifying x402`, `Released`, `dkim=pass`).
- **Do:** Name exact actions and targets on every control (`Hold test email`, `Open checkout`, `Copy envelope ID`, `Play simulation` / `Pause simulation`).
- **Do:** Escape all untrusted input with `escapeHtml` before rendering.
- **Don't:** Nest cards inside cards (use `1px` hairline dividers instead).
- **Don't:** Add emoji icons, sparkles, neon glows, decorative gradients, or fuzzy drop shadows.
- **Don't:** Invent metrics, fake endpoints, or unverified protocol claims.
- **Don't:** Load external fonts, scripts, or CSS from CDNs.
