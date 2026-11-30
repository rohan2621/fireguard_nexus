# FireGuard Nexus — Design System

## Color Tokens
- **Background**: `#0A0C10` (`--fg-bg`)
- **Surface**: `#11141A` (`--fg-surface`)
- **Elevated Surface**: `#171B22` (`--fg-elevated`)
- **Border**: `rgba(255, 255, 255, 0.08)` (`--fg-border`)
- **Primary Text**: `#E8EAED` (`--fg-text`)
- **Muted Text**: `#8B93A1` (`--fg-muted`)
- **Brand Accent**: `#FF5A1F` with glow `box-shadow: 0 0 24px rgba(255, 90, 31, 0.25)`

## Fixed Risk Palette
| Level | Hex | Behavior |
|---|---|---|
| `LOW` | `#22C55E` | Static pill & marker |
| `MODERATE` | `#EAB308` | Static pill & marker |
| `HIGH` | `#F97316` | Static pill & marker |
| `VERY_HIGH` | `#EF4444` | Highlighted ring |
| `EXTREME` | `#DC2626` | `.pulse-extreme` animation + `.edge-alert-pulse` screen border |

## Typography & Radii
- **UI Font**: `Inter`
- **Numeric / Coordinate Font**: `JetBrains Mono` (`.font-mono-num`, `tabular-nums`)
- **Card Radius**: `12px` (`rounded-card`)
- **Control Radius**: `8px` (`rounded-ctrl`)

## Glass Panels & Motion
- **Glass Panel (`.glass-panel`)**: `background: rgba(17, 20, 26, 0.72); backdrop-filter: blur(16px); border: 1px solid rgba(255, 255, 255, 0.08);`
- **Transitions**: `200ms ease`
- **Resilience**: Skeleton loaders during queries, designed empty states for every list, error boundaries wrapping every route.
