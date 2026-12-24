# Exalted 3e — Character Sheet & Modular Compendium

A zero-dependency, static HTML/CSS/JS web app for **Exalted 3rd Edition** character creation, live combat tracking, and homebrew/modular splat management. Designed to host directly on **GitHub Pages** with all character saves and custom JSON packs stored locally in your browser's **IndexedDB**.

## Features

- **Modular Data Architecture (`data/`)**: Built-in canon splats (Solar, Lunar, Dragon-Blooded, Sidereal, Abyssal, Infernal) plus Martial Arts, Sidereal Martial Arts, Artifacts & Evocations (grouped by Artifact), and Sorcery Spells—loaded lazily on demand.
- **Data Manager (Upload Custom JSON)**: Drag and drop your own Exalt types, Martial Arts, Artifacts/Evocations, or Spell packs (e.g., Necromancy, Alchemicals, homebrew) with live schema validation, starter templates, and full backup/restore.
- **Freeform Character Sheet**:
  - Sticky live Chargen Budget Bar (Attributes P/S/T, Abilities, Caste/Favored, Merits, Specialties, Charms, Keys/Forms, and estimated Bonus Points) without locking you out of freeform edits.
  - Supports **Sub-Charms** (e.g., Infernal Keys, Alchemical Modes/Submodules) that count directly as Charm purchases during character creation, plus custom Sub-Charm additions.
  - **Experience & Advancement** tracker for Standard XP and Splat XP with an advancement log.
  - **Print / Save-as-PDF** stylesheet (`🖨 Print / PDF`).
- **Combat & Mote Tracker**:
  - Live Personal & Peripheral Essence pools with striped Committed Motes tracking and automatic Anima stepping.
  - Initiative (with Crashed badge), Onslaught, Willpower, Limit, and a tiered multi-row **Health Track** (`0`, `-1`, `-2`, `-4`, `Incap`) synced with Health Charms.
  - Active armor/weapon stats, one-click combat rolls, and a **Favorited Charms Quick-Ref** panel.
- **Exalted 3e Dice Roller**: Floating drawer accessible from any tab supporting Target Numbers, Double thresholds (`10s` / `9s+` / `8s+` / `7s+` / `No Doubles`), Rerolls (`1s`, `6s`, `Failures 1x`), Stunts, Specialties, Wound Penalties, and roll history.

## Running Locally or on GitHub Pages

- **GitHub Pages**: Push the repository to GitHub and enable **Settings → Pages → Deploy from a branch (`main` / root)**.
- **Local Development**: Because browsers block `fetch()` over `file://`, run a lightweight local server from the repo root:
  ```bash
  python -m http.server 8000
  ```
  Then open `http://localhost:8000`.
