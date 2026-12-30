# DESIGN.md

Locked visual, motion, and copy tokens for STAMP Protocol web surfaces (`email-gateway/src/sandbox.ts` and `email-gateway/src/checkout.ts`).

## 1. Signature Visual Concept — The Stamp Gate
- A living geometric seal that every unknown message must pass through.
- **Held state:** outer seal locks, metallic hairline tightens, soft gold pulse (`#f5c542`) signals the required `$0.05 USDC` EIP-3009 authorization.
- **Unlocked state:** seal rotates slightly, rings part with crisp light particles (pure SVG `transform` + `opacity`), and the envelope plus lower context packet clear through to the receiver.
- No purple gradients, no generic glassmorphism, no emoji icons, no AI sparkles, no nested bordered cards, no fake metrics.

## 2. Color Tokens
| Token | Value | Role |
| --- | --- | --- |
| `--bg` | `#050507` | Deep near-black canvas |
| `--surface` | `#0a0b0f` | Elevated section / stage / input surface |
| `--panel` | `#0f1218` | Interactive panel / modal / card surface |
| `--border` | `#1c222d` | Primary hairline border |
| `--border-subtle` | `#141922` | Internal divider |
| `--text` | `#eef2f7` | Primary text (>16:1 on `--bg`) |
| `--muted` | `#8e98aa` | Secondary text and labels (>6.3:1 on `--bg`, >5.8:1 on `--panel`) |
| `--cyan` | `#22d3ee` | Protocol, transport, active focus, primary action |
| `--cyan-dim` | `rgba(34, 211, 238, 0.14)` | Active cyan tint |
| `--cyan-line` | `rgba(34, 211, 238, 0.42)` | Active cyan hairline |
| `--gold` | `#f5c542` | Strictly for payment, held `$0.05`, and unlocked seal states |
| `--gold-dim` | `rgba(245, 197, 66, 0.12)` | Held / payment tint |
| `--gold-line` | `rgba(245, 197, 66, 0.42)` | Held / payment hairline |
| `--ok` | `#34d399` | Delivered / verified checkmarks |
| `--ok-dim` | `rgba(52, 211, 153, 0.12)` | Delivered surface tint |
| `--ok-line` | `rgba(52, 211, 153, 0.38)` | Delivered hairline |
| `--fail` | `#f87171` | Error / rejected state |
| `--fail-dim` | `rgba(248, 113, 113, 0.12)` | Error surface tint |
| `--fail-line` | `rgba(248, 113, 113, 0.38)` | Error hairline |

## 3. Typography & Geometry
- Sans: `ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, sans-serif`
- Mono: `ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace` (protocol headers, envelope IDs, amounts, network IDs)
- Tight hierarchy (4 styles): Display (`clamp(34px, 5.4vw, 56px)`), Section (`20–24px`), Body (`14–16px`), Meta/Mono (`11–12.5px`).
- `font-variant-numeric: tabular-nums` on prices, step numbers, and timers.
- Concentric radii: `8px` (controls/inputs), `12px` (tracks/segmented wrappers), `16px` (panels), `24px` (hero Stamp Gate frame).
- Hit targets: `36–44px` minimum height on all interactive controls.

## 4. Motion Tokens
- Easing: `cubic-bezier(0.22, 1, 0.36, 1)` (fast-start, soft-stop).
- Exit easing: `cubic-bezier(0.4, 0, 1, 1)`.
- Press/hover: `140ms`; state transitions: `220ms`; gate unlock & packet travel: `460–620ms`.
- Animate `transform` and `opacity` only (zero layout shift, never scale from `0`).
- Full `prefers-reduced-motion: reduce` support: freeze Stamp Gate rings, particles, and packets cleanly in the selected stage.

## 5. Do's & Don'ts
- **Do:** Keep one filled primary CTA per view (Von Restorff).
- **Do:** Reserve gold (`#f5c542`) strictly for payment, `$0.05 USDC` hold, and unlock seal moments.
- **Do:** Pair every status color with readable text (`Held`, `Signing`, `Unlocked`, `Delivered`).
- **Do:** Escape all untrusted input with `escapeHtml` before rendering.
- **Don't:** Use purple gradients, generic glassmorphism, emoji icons, AI sparkles, beige pages, nested bordered cards, or fake metrics.
- **Don't:** Load external fonts, scripts, or CSS from CDNs.
