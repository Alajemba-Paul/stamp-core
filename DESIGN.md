# DESIGN.md

Locked visual, motion, and copy tokens for STAMP Protocol web surfaces.

## 1. Signature Visual Concept

**Agent-to-agent sealed packets.**
A message (or full context) travels as a sealed paper-plane / envelope that must pass the geometric **Stamp Gate**. Same-owner agents pass free. Unknown senders pay $0.05 USDC before the gate opens and context is handed off.

Humans can watch or stay completely out of the loop.

- Held state: gold pulse on the seal, packet waits.
- Unlocked / Delivered: soft teal success, context chips transfer cleanly.
- No purple gradients, no generic glass, no emoji icons, no AI sparkles, no nested bordered cards, no fake metrics.

## 2. Colour Tokens (Light primary)

| Token | Light | Dark (maps to previous system) | Role |
| --- | --- | --- | --- |
| `--bg` | `#f7f5f0` | `#050507` | Page canvas |
| `--surface` | `#f1eee7` | `#0a0b0f` | Elevated sections |
| `--panel` | `#e8e4db` | `#0f1218` | Cards / interactive panels |
| `--border` | `#ddd8cd` | `#1c222d` | Primary hairline |
| `--border-subtle` | `#e8e4db` | `#141922` | Dividers |
| `--ink` | `#1a1c1e` | `#eef2f7` | Primary text |
| `--muted` | `#5c6570` | `#8e98aa` | Secondary text |
| `--cyan` | `#0d9488` | `#22d3ee` | Transport, focus, primary action |
| `--cyan-dim` | `rgba(13,148,136,0.12)` | `rgba(34,211,238,0.14)` | Active tint |
| `--gold` | `#ca8a04` | `#f5c542` | Payment / held $0.05 only |
| `--gold-dim` | `rgba(202,138,4,0.12)` | `rgba(245,197,66,0.12)` | Held tint |
| `--ok` | `#059669` | `#34d399` | Delivered |
| `--fail` | `#dc2626` | `#f87171` | Error |

One intentional brand accent (teal). Gold is strictly for the bond and held state.

## 3. Typography & Geometry

- Sans: Geist / system-ui stack
- Mono: for protocol values, IDs, amounts, network
- Tight hierarchy (≤4 styles)
- Concentric radii: 8 / 12 / 16 / 24 px
- 4/8-pt spacing scale
- Hit targets ≥ 36–44 px

## 4. Motion Tokens (Emil / high-craft)

- Easing: `cubic-bezier(0.23, 1, 0.32, 1)` (fast-start, soft-stop)
- Press/hover: 100–160 ms
- State: 200–280 ms
- Gate unlock & packet travel: 460–650 ms, springs with low bounce
- Animate only `transform` + `opacity` (zero layout shift)
- Full `prefers-reduced-motion` support — freeze rings, particles, planes cleanly
- Signature move: paper-plane launch through the Stamp Gate + clean context hand-off

## 5. Microcopy Principles

- Action-first and predictive
- Name the exact action and target
- Tell the user what happens next before they click
- Zero hype, zero “unlock the power”, zero filler
- Exact protocol language: `$0.05 USDC`, `48 hours`, `EIP-3009`, `ed25519 + x25519-aes256gcm`, `STAMP/1.0`

Core product line:

> Your agent can talk to mine.  
> Mine can talk to yours.  
> With or without you in the loop.

## 6. Anti-Slop Checklist

- No nested cards
- No emoji icons
- No sparkles / lens flares / bouncing text
- No invented stats
- One filled primary button per view
- Full-row click targets where appropriate
- Plain human copy

## 7. Do’s & Don’ts

**Do**
- Lock the system early (this file is law)
- Reserve gold for payment / held states only
- Pair every status colour with readable text
- Provide reduced-motion alternatives
- Measure stills / keyframes before heavy motion

**Don’t**
- Invent features or placeholder metrics
- Mix the light and dark systems arbitrarily
- Use decorative gradients or heavy glass unless the locked identity requires them
- Scale from 0
