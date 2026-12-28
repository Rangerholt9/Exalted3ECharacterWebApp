/**
 * combat-ui.js — Phase 4 Live Combat & Mote Tracker
 * Syncs bidirectionally with the active character from SheetController.
 */

import { computeDerivedStats, computeFreeExcellencies, makeId, getActiveWeapon, getActiveArmor, RANGE_BANDS, isRangedWeapon, normalizeRangeAcc, formatSignedStat } from "./sheet-logic.js";

const ANIMA_LEVELS = ["Dim", "Glowing", "Burning", "Bonfire"];
const DMG_ORDER = { A: 3, L: 2, B: 1, "": 0 };

function escapeHtml(str) {
  if (str === null || str === undefined) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export class CombatController {
  constructor({ showToast, requestSave, onRollPool }) {
    this.showToast = showToast;
    this.requestSave = requestSave;
    this.onRollPool = onRollPool || (() => {});
    this.character = null;
    this.splatData = null;
    this.charmFilter = "";
    this.root = document.getElementById("tab-combat");
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        this.root?.querySelector("#combat-portrait-modal")?.classList.add("hidden");
      }
    });
  }

  setCharacter(character, splatData) {
    this.character = character;
    this.splatData = splatData;
    this.ensureCombatDefaults();
    this.render();
  }

  ensureCombatDefaults() {
    if (!this.character) return;
    if (!this.character.combat || typeof this.character.combat !== "object") {
      this.character.combat = {};
    }
    const cb = this.character.combat;
    if (typeof cb.personalSpent !== "number") cb.personalSpent = 0;
    if (typeof cb.peripheralSpent !== "number") cb.peripheralSpent = 0;
    if (!Array.isArray(cb.committed)) cb.committed = [];
    if (typeof cb.willpowerSpent !== "number") cb.willpowerSpent = 0;
    if (!ANIMA_LEVELS.includes(cb.anima)) cb.anima = "Dim";
    if (typeof cb.initiative !== "number") cb.initiative = 3;
    if (typeof cb.onslaught !== "number") cb.onslaught = 0;
    if (typeof cb.limit !== "number") cb.limit = 0;
    if (!Array.isArray(cb.healthDamage)) cb.healthDamage = [];
    if (typeof cb.armorSoak !== "number") cb.armorSoak = 0;
    if (typeof cb.armorHardness !== "number") cb.armorHardness = 0;
    if (typeof cb.armorMobility !== "number") cb.armorMobility = 0;
    if (!RANGE_BANDS.some((b) => b.key === cb.activeRangeBand)) cb.activeRangeBand = "short";
    if (typeof cb.weaponName !== "string") cb.weaponName = "";
    if (typeof cb.weaponDefense !== "number") cb.weaponDefense = 0;
    if (typeof cb.weaponAccuracy !== "number") cb.weaponAccuracy = 0;
    if (typeof cb.weaponDamage !== "number") cb.weaponDamage = 7;
    if (typeof cb.weaponOverwhelming !== "number") cb.weaponOverwhelming = 1;
    if (typeof cb.combatNotes !== "string") cb.combatNotes = "";
  }

  getPoolStats() {
    const derived = computeDerivedStats(this.character, this.splatData);
    const cb = this.character.combat;

    const personalCommitted = cb.committed
      .filter((x) => x.pool === "personal")
      .reduce((s, x) => s + (Number(x.motes) || 0), 0);
    const peripheralCommitted = cb.committed
      .filter((x) => x.pool === "peripheral")
      .reduce((s, x) => s + (Number(x.motes) || 0), 0);

    const personalMax = derived.personalMax;
    const peripheralMax = derived.peripheralMax;

    const personalCap = Math.max(0, personalMax - personalCommitted);
    const peripheralCap = Math.max(0, peripheralMax - peripheralCommitted);

    // Clamp spent to available cap
    cb.personalSpent = Math.max(0, Math.min(personalCap, cb.personalSpent));
    cb.peripheralSpent = Math.max(0, Math.min(peripheralCap, cb.peripheralSpent));

    const personalAvail = personalCap - cb.personalSpent;
    const peripheralAvail = peripheralCap - cb.peripheralSpent;

    return {
      derived,
      personalMax,
      personalCommitted,
      personalSpent: cb.personalSpent,
      personalAvail,
      peripheralMax,
      peripheralCommitted,
      peripheralSpent: cb.peripheralSpent,
      peripheralAvail,
    };
  }

  getWoundPenalty(healthLevels, healthDamage) {
    let worst = 0;
    for (let i = 0; i < healthLevels.length; i++) {
      if (healthDamage[i]) {
        const lvl = healthLevels[i];
        if (lvl === "Incap") return "Incap";
        if (typeof lvl === "number" && lvl < worst) worst = lvl;
      }
    }
    return worst;
  }

  applyDamage(type) {
    const derived = computeDerivedStats(this.character, this.splatData);
    const total = derived.healthLevels.length;
    const dmg = [...(this.character.combat.healthDamage || [])].slice(0, total);
    while (dmg.length < total) dmg.push("");

    // Count existing damage types
    let a = 0, l = 0, b = 0;
    for (const d of dmg) {
      if (d === "A") a++;
      else if (d === "L") l++;
      else if (d === "B") b++;
    }

    if (type === "A") {
      if (a + l + b < total) a++;
      else if (b > 0) { b--; a++; }
      else if (l > 0) { l--; a++; }
    } else if (type === "L") {
      if (a + l + b < total) l++;
      else if (b > 0) { b--; l++; }
    } else if (type === "B") {
      if (a + l + b < total) b++;
      else if (b > 0) { b--; l++; } // Bashing wraps to Lethal when track is full
    }

    const next = [];
    for (let i = 0; i < a; i++) next.push("A");
    for (let i = 0; i < l; i++) next.push("L");
    for (let i = 0; i < b; i++) next.push("B");
    while (next.length < total) next.push("");

    this.character.combat.healthDamage = next;
    this.saveAndRender();
  }

  healOne() {
    const dmg = [...(this.character.combat.healthDamage || [])];
    // Heal rightmost damaged box (Bashing first, then Lethal, then Aggravated)
    for (let i = dmg.length - 1; i >= 0; i--) {
      if (dmg[i]) {
        dmg[i] = "";
        break;
      }
    }
    this.character.combat.healthDamage = dmg;
    this.saveAndRender();
  }

  adjustMotes(pool, delta) {
    const stats = this.getPoolStats();
    const cb = this.character.combat;
    if (pool === "personal") {
      const cap = Math.max(0, stats.personalMax - stats.personalCommitted);
      // delta < 0 means spending motes (increases spent); delta > 0 means regaining motes (decreases spent)
      cb.personalSpent = Math.max(0, Math.min(cap, cb.personalSpent - delta));
    } else {
      const cap = Math.max(0, stats.peripheralMax - stats.peripheralCommitted);
      const prevSpent = cb.peripheralSpent;
      cb.peripheralSpent = Math.max(0, Math.min(cap, cb.peripheralSpent - delta));
      const actuallySpent = cb.peripheralSpent - prevSpent;
      if (actuallySpent > 0) {
        // Auto-step Anima banner when spending Peripheral motes (4+m or 1-3m bumps Dim -> Glowing)
        const curIdx = ANIMA_LEVELS.indexOf(cb.anima);
        if (curIdx === 0 && actuallySpent >= 1) cb.anima = "Glowing";
        else if (curIdx === 1 && actuallySpent >= 4) cb.anima = "Burning";
        else if (curIdx === 2 && actuallySpent >= 4) cb.anima = "Bonfire";
      }
    }
    this.saveAndRender();
  }

  saveAndRender() {
    this.requestSave();
    this.render();
  }

  render() {
    if (!this.character) {
      this.root.innerHTML = `<div class="placeholder-card"><h2>No Active Character</h2><p class="muted">Create or select a character in the Character Sheet tab first.</p></div>`;
      return;
    }

    const c = this.character;
    const cb = c.combat;
    const stats = this.getPoolStats();
    const d = stats.derived;

    // Normalize healthDamage array length to match current healthLevels
    const hLen = d.healthLevels.length;
    while (cb.healthDamage.length < hLen) cb.healthDamage.push("");
    if (cb.healthDamage.length > hLen) cb.healthDamage = cb.healthDamage.slice(0, hLen);

    const woundPen = this.getWoundPenalty(d.healthLevels, cb.healthDamage);
    const woundNum = woundPen === "Incap" ? -4 : woundPen;
    const wpMax = Number(c.willpower) || 5;
    cb.willpowerSpent = Math.max(0, Math.min(wpMax, cb.willpowerSpent));
    const wpAvail = wpMax - cb.willpowerSpent;

    // Resolve active Weapon & Armor (synced from Character Sheet Equipment or Manual)
    const weapons = c.weapons || [];
    const armors = c.armors || [];
    const activeWeapon = getActiveWeapon(c);
    const activeArmor = getActiveArmor(c);

    const effArmorSoak = activeArmor ? (Number(activeArmor.soak) || 0) : (Number(cb.armorSoak) || 0);
    const effArmorHardness = activeArmor ? (Number(activeArmor.hardness) || 0) : (Number(cb.armorHardness) || 0);
    const effArmorMobility = activeArmor ? (Number(activeArmor.mobility) || 0) : (Number(cb.armorMobility) || 0);

    const activeIsRanged = isRangedWeapon(activeWeapon);
    const activeRangeAcc = activeIsRanged ? normalizeRangeAcc(activeWeapon.rangeAcc, activeWeapon.ability) : null;
    if (activeIsRanged && activeRangeAcc[cb.activeRangeBand] === null) {
      const firstAvail = RANGE_BANDS.find((b) => activeRangeAcc[b.key] !== null);
      if (firstAvail) cb.activeRangeBand = firstAvail.key;
    }
    const activeBandObj = RANGE_BANDS.find((b) => b.key === cb.activeRangeBand) || RANGE_BANDS[1];
    const activeBandAcc = activeIsRanged ? activeRangeAcc[activeBandObj.key] : null;
    const isOutOfRange = activeIsRanged && activeBandAcc === null;

    const effWeaponName = activeWeapon ? (activeWeapon.name || "Unnamed Weapon") : (cb.weaponName || "");
    const effWeaponAcc = activeIsRanged
      ? (activeBandAcc ?? 0)
      : activeWeapon
      ? (Number(activeWeapon.accuracy) || 0)
      : (Number(cb.weaponAccuracy) || 0);
    const effWeaponDmg = activeWeapon ? (Number(activeWeapon.damage) || 0) : (Number(cb.weaponDamage) || 0);
    const effWeaponDef = activeIsRanged
      ? 0
      : activeWeapon
      ? (Number(activeWeapon.defense) || 0)
      : (Number(cb.weaponDefense) || 0);
    const effWeaponOvw = activeWeapon ? (Number(activeWeapon.overwhelming) || 1) : (Number(cb.weaponOverwhelming) || 1);

    const dex = Number(c.attributes.Dexterity) || 1;
    const str = Number(c.attributes.Strength) || 1;
    const bestCombat = Math.max(
      Number(c.abilities.Melee) || 0,
      Number(c.abilities.Brawl) || 0,
      Number(c.abilities["Martial Arts"]) || 0,
      Number(c.abilities.Archery) || 0,
      Number(c.abilities.Thrown) || 0
    );
    const bestRanged = Math.max(
      Number(c.abilities.Archery) || 0,
      Number(c.abilities.Thrown) || 0
    );
    const wpnAbilityRating =
      activeWeapon && activeWeapon.ability && c.abilities[activeWeapon.ability] !== undefined
        ? Number(c.abilities[activeWeapon.ability]) || 0
        : activeIsRanged
        ? bestRanged
        : bestCombat;

    // Parry uses the active weapon's melee/brawl/MA ability when applicable, else derived base parry
    const parryBase =
      activeWeapon && ["Melee", "Brawl", "Martial Arts"].includes(activeWeapon.ability)
        ? Math.ceil((dex + wpnAbilityRating) / 2)
        : d.parry;

    const totalParry = Math.max(0, parryBase + effWeaponDef + woundNum - (Number(cb.onslaught) || 0));
    const totalEvasion = Math.max(0, d.evasion - effArmorMobility + woundNum - (Number(cb.onslaught) || 0));
    const totalSoak = d.naturalSoak + effArmorSoak;
    const totalHardness = effArmorHardness;

    const witheringPool = Math.max(0, dex + wpnAbilityRating + effWeaponAcc + woundNum);
    const decisivePool = Math.max(0, dex + wpnAbilityRating + woundNum);
    const witheringDmg = str + effWeaponDmg;
    const isCrashed = cb.initiative <= 0;

    const pAvailPct = stats.personalMax ? (stats.personalAvail / stats.personalMax) * 100 : 0;
    const pCommPct = stats.personalMax ? (stats.personalCommitted / stats.personalMax) * 100 : 0;
    const perAvailPct = stats.peripheralMax ? (stats.peripheralAvail / stats.peripheralMax) * 100 : 0;
    const perCommPct = stats.peripheralMax ? (stats.peripheralCommitted / stats.peripheralMax) * 100 : 0;

    const favoritedCharms = (c.charms || []).filter((ch) => Boolean(ch.isFavorite));
    const filteredCharms = favoritedCharms.filter((ch) => {
      if (!this.charmFilter) return true;
      const q = this.charmFilter.toLowerCase();
      return (
        (ch.name || "").toLowerCase().includes(q) ||
        (ch.group || "").toLowerCase().includes(q) ||
        (ch.keywords || []).join(" ").toLowerCase().includes(q) ||
        (ch.description || "").toLowerCase().includes(q)
      );
    });

    // Group health levels into rows by tier (0, -1, -2, -4, Incap) while preserving original indices
    const healthRowMap = new Map();
    d.healthLevels.forEach((lvl, idx) => {
      const key = String(lvl);
      if (!healthRowMap.has(key)) healthRowMap.set(key, { label: lvl === "Incap" ? "Incap" : `${lvl}`, cells: [] });
      healthRowMap.get(key).cells.push({ lvl, idx });
    });
    const healthRows = Array.from(healthRowMap.values());

    this.root.innerHTML = `
      <!-- Combat Top Bar -->
      <div class="combat-topbar card">
        <div class="combat-identity-row">
          ${
            c.portrait
              ? `<button type="button" id="btn-combat-portrait" class="combat-portrait-frame" title="View full portrait" aria-label="View full portrait of ${escapeHtml(c.name || "character")}">
                  <img src="${escapeHtml(c.portrait)}" alt="${escapeHtml(c.name || "Character")} portrait" class="portrait-img" style="object-position: center ${escapeHtml(c.portraitPosition || "center")};" />
                </button>`
              : ""
          }
          <div>
            <h2 style="margin:0;">${escapeHtml(c.name || "Unnamed")}</h2>
            <div class="muted small">
              ${escapeHtml(c.splatName || c.splatId)}${c.caste ? ` · ${escapeHtml(c.caste)}` : ""} · Essence ${c.essence}
            </div>
          </div>
        </div>
        <div class="combat-quick-actions">
          <button type="button" class="btn btn-secondary btn-sm" id="btn-scene-respire">+5m Respire</button>
          <button type="button" class="btn btn-secondary btn-sm" id="btn-end-scene">End Scene (Anima Dim / Onslaught 0)</button>
          <button type="button" class="btn btn-primary btn-sm" id="btn-full-rest">Full Rest (Refill Motes &amp; WP)</button>
        </div>
      </div>

      <!-- Row 1: Mote Pools + Initiative & Anima -->
      <div class="combat-grid-2">
        <!-- Essence Pools & Committed Motes -->
        <div class="card">
          <h2>Essence Pools</h2>

          <!-- Personal Pool -->
          <div class="pool-block">
            <div class="pool-header">
              <strong>Personal Essence</strong>
              <span class="pool-numbers">
                <strong class="gold-text">${stats.personalAvail}</strong> / ${stats.personalMax}
                ${stats.personalCommitted > 0 ? `<span class="muted small">(${stats.personalCommitted} committed)</span>` : ""}
              </span>
            </div>
            <div class="pool-bar" aria-label="Personal Essence">
              <div class="pool-bar-avail" style="width:${pAvailPct}%"></div>
              <div class="pool-bar-comm" style="width:${pCommPct}%"></div>
            </div>
            <div class="pool-controls">
              <button type="button" class="btn btn-sm" data-mote-pool="personal" data-mote-delta="-5">−5</button>
              <button type="button" class="btn btn-sm" data-mote-pool="personal" data-mote-delta="-3">−3</button>
              <button type="button" class="btn btn-sm" data-mote-pool="personal" data-mote-delta="-1">−1</button>
              <button type="button" class="btn btn-sm" data-mote-pool="personal" data-mote-delta="1">+1</button>
              <button type="button" class="btn btn-sm" data-mote-pool="personal" data-mote-delta="5">+5</button>
              <button type="button" class="btn btn-secondary btn-sm" data-mote-fill="personal">Fill</button>
            </div>
          </div>

          <!-- Peripheral Pool -->
          <div class="pool-block">
            <div class="pool-header">
              <strong>Peripheral Essence</strong>
              <span class="pool-numbers">
                <strong class="gold-text">${stats.peripheralAvail}</strong> / ${stats.peripheralMax}
                ${stats.peripheralCommitted > 0 ? `<span class="muted small">(${stats.peripheralCommitted} committed)</span>` : ""}
              </span>
            </div>
            <div class="pool-bar" aria-label="Peripheral Essence">
              <div class="pool-bar-avail peripheral" style="width:${perAvailPct}%"></div>
              <div class="pool-bar-comm" style="width:${perCommPct}%"></div>
            </div>
            <div class="pool-controls">
              <button type="button" class="btn btn-sm" data-mote-pool="peripheral" data-mote-delta="-5">−5</button>
              <button type="button" class="btn btn-sm" data-mote-pool="peripheral" data-mote-delta="-3">−3</button>
              <button type="button" class="btn btn-sm" data-mote-pool="peripheral" data-mote-delta="-1">−1</button>
              <button type="button" class="btn btn-sm" data-mote-pool="peripheral" data-mote-delta="1">+1</button>
              <button type="button" class="btn btn-sm" data-mote-pool="peripheral" data-mote-delta="5">+5</button>
              <button type="button" class="btn btn-secondary btn-sm" data-mote-fill="peripheral">Fill</button>
            </div>
          </div>

          <!-- Committed Motes -->
          <div class="sub-section">
            <div class="card-title-row">
              <h3>Committed Motes</h3>
              <button type="button" class="btn btn-secondary btn-sm" id="btn-add-commit">+ Commit Motes</button>
            </div>
            <div class="mini-list">
              ${
                cb.committed.length === 0
                  ? `<div class="muted small">No active mote commitments (Artifacts, Indefinite Charms, etc.).</div>`
                  : cb.committed
                      .map(
                        (cm) => `
                    <div class="commit-row">
                      <div>
                        <strong>${escapeHtml(cm.name)}</strong>
                        <span class="entry-group-pill">${cm.motes}m ${cm.pool === "personal" ? "Personal" : "Peripheral"}</span>
                      </div>
                      <button type="button" class="btn btn-danger btn-sm" data-del-commit="${escapeHtml(cm.id)}">Release</button>
                    </div>`
                      )
                      .join("")
              }
            </div>
          </div>
        </div>

        <!-- Initiative, Anima, Willpower & Limit -->
        <div class="card">
          <div class="combat-status-grid">
            <!-- Initiative -->
            <div class="status-box ${isCrashed ? "crashed-box" : ""}">
              <div class="status-label">
                Initiative ${isCrashed ? `<span class="crash-badge">CRASHED</span>` : ""}
              </div>
              <div class="init-value">${cb.initiative}</div>
              <div class="pool-controls" style="justify-content:center;">
                <button type="button" class="btn btn-sm" data-init-delta="-5">−5</button>
                <button type="button" class="btn btn-sm" data-init-delta="-1">−1</button>
                <button type="button" class="btn btn-sm" data-init-delta="1">+1</button>
                <button type="button" class="btn btn-sm" data-init-delta="5">+5</button>
                <button type="button" class="btn btn-secondary btn-sm" id="btn-init-reset">Reset 3</button>
              </div>
            </div>

            <!-- Onslaught -->
            <div class="status-box">
              <div class="status-label">Onslaught Penalty</div>
              <div class="init-value" style="color:${cb.onslaught > 0 ? "var(--warning)" : "var(--text)"};">
                ${cb.onslaught > 0 ? `−${cb.onslaught}` : "0"}
              </div>
              <div class="pool-controls" style="justify-content:center;">
                <button type="button" class="btn btn-sm" data-onslaught-delta="-1">−1</button>
                <button type="button" class="btn btn-sm" data-onslaught-delta="1">+1</button>
                <button type="button" class="btn btn-secondary btn-sm" id="btn-onslaught-clear">Clear</button>
              </div>
            </div>
          </div>

          <!-- Anima Banner -->
          <div class="sub-section">
            <div class="card-title-row">
              <h3>Anima Banner</h3>
              <span class="muted small">Active: <strong class="gold-text">${escapeHtml(cb.anima)}</strong></span>
            </div>
            <div class="anima-track">
              ${ANIMA_LEVELS.map(
                (lvl, idx) => `
                <button type="button" class="anima-btn anima-${lvl.toLowerCase()} ${cb.anima === lvl ? "active" : ""}" data-anima="${lvl}">
                  ${lvl}
                </button>`
              ).join("")}
            </div>
          </div>

          <!-- Willpower -->
          <div class="sub-section">
            <div class="card-title-row">
              <h3>Willpower (${wpAvail} / ${wpMax})</h3>
              <div style="display:flex; gap:0.35rem;">
                <button type="button" class="btn btn-sm" id="btn-wp-spend">−1</button>
                <button type="button" class="btn btn-sm" id="btn-wp-gain">+1</button>
                <button type="button" class="btn btn-secondary btn-sm" id="btn-wp-fill">Fill</button>
              </div>
            </div>
            <div class="box-track">
              ${Array.from({ length: wpMax }, (_, i) => {
                const isAvail = i < wpAvail;
                return `<button type="button" class="track-box ${isAvail ? "wp-avail" : "wp-spent"}" data-wp-idx="${i}" title="Set available Willpower to ${i + 1}"></button>`;
              }).join("")}
            </div>
          </div>

          <!-- Limit / Torment -->
          <div class="sub-section">
            <div class="card-title-row">
              <h3>Limit (${cb.limit} / 10)</h3>
              <div style="display:flex; gap:0.35rem;">
                <button type="button" class="btn btn-sm" data-limit-delta="-1">−1</button>
                <button type="button" class="btn btn-sm" data-limit-delta="1">+1</button>
                <button type="button" class="btn btn-secondary btn-sm" id="btn-limit-reset">Reset</button>
              </div>
            </div>
            <div class="box-track">
              ${Array.from({ length: 10 }, (_, i) => {
                const filled = i < cb.limit;
                return `<button type="button" class="track-box ${filled ? "limit-filled" : ""}" data-limit-idx="${i}" title="Set Limit to ${i + 1}"></button>`;
              }).join("")}
            </div>
          </div>
        </div>
      </div>

      <!-- Row 2: Health Track & Defenses / Loadout -->
      <div class="combat-grid-2" style="margin-top:1rem;">
        <!-- Health Track -->
        <div class="card">
          <div class="card-title-row">
            <h2>Health Track</h2>
            <span class="wound-badge ${woundPen === "Incap" ? "incap" : woundPen < 0 ? "wounded" : "healthy"}">
              Wound Penalty: ${woundPen === "Incap" ? "INCAPACITATED" : woundPen === 0 ? "None" : woundPen}
            </span>
          </div>
          <p class="muted small" style="margin-top:0;">
            Click any box to cycle Empty → Bashing (/) → Lethal (X) → Aggravated (*), or use the quick damage buttons:
          </p>
          <div class="pool-controls" style="margin-bottom:0.85rem;">
            <button type="button" class="btn btn-sm" data-dmg-add="B">+1 Bashing</button>
            <button type="button" class="btn btn-sm" data-dmg-add="L">+1 Lethal</button>
            <button type="button" class="btn btn-danger btn-sm" data-dmg-add="A">+1 Aggravated</button>
            <button type="button" class="btn btn-secondary btn-sm" id="btn-heal-one">Heal 1</button>
            <button type="button" class="btn btn-secondary btn-sm" id="btn-heal-all">Heal All</button>
          </div>
          <div class="health-tiers">
            ${healthRows
              .map(
                (row) => `
              <div class="health-tier-row">
                <div class="health-tier-label">${escapeHtml(row.label)}</div>
                <div class="health-tier-boxes">
                  ${row.cells
                    .map(({ lvl, idx }) => {
                      const val = cb.healthDamage[idx] || "";
                      const symbol = val === "B" ? "/" : val === "L" ? "X" : val === "A" ? "✳" : "";
                      return `
                        <button type="button" class="health-cell dmg-${val || "none"}" data-health-idx="${idx}" title="Level ${lvl}: ${val || "Undamaged"}">
                          <span class="health-mark">${symbol}</span>
                        </button>
                      `;
                    })
                    .join("")}
                </div>
              </div>
            `
              )
              .join("")}
          </div>
        </div>

        <!-- Defenses, Soak & Active Gear -->
        <div class="card">
          <h2>Defenses, Soak &amp; Active Gear</h2>
          <div class="combat-stat-strip">
            <div class="derived-item"><span>Parry</span><strong>${totalParry}</strong></div>
            <div class="derived-item"><span>Evasion</span><strong>${totalEvasion}</strong></div>
            <div class="derived-item"><span>Soak</span><strong>${totalSoak}</strong></div>
            <div class="derived-item"><span>Hardness</span><strong>${totalHardness}</strong></div>
            <div class="derived-item"><span>Resolve</span><strong>${d.resolve}</strong></div>
            <div class="derived-item"><span>Guile</span><strong>${d.guile}</strong></div>
          </div>

          <!-- Hot-Swap Equipment Selectors -->
          <div class="hotswap-grid">
            <div class="field">
              <label for="combat-weapon-swap">Equipped Weapon (Hot-Swap)</label>
              <select id="combat-weapon-swap" class="select input-sm">
                <option value="__manual__" ${!activeWeapon ? "selected" : ""}>Manual / Unarmed</option>
                ${weapons
                  .map(
                    (w) =>
                      `<option value="${escapeHtml(w.id)}" ${activeWeapon && activeWeapon.id === w.id ? "selected" : ""}>${w.isPrimary ? "★ " : ""}${escapeHtml(w.name || "Unnamed Weapon")} (${escapeHtml(w.ability)})</option>`
                  )
                  .join("")}
              </select>
              ${activeWeapon?.tags ? `<div class="muted small" style="margin-top:0.15rem;">Tags: ${escapeHtml(activeWeapon.tags)}</div>` : ""}
            </div>
            <div class="field">
              <label for="combat-armor-swap">Equipped Armor (Hot-Swap)</label>
              <select id="combat-armor-swap" class="select input-sm">
                <option value="__manual__" ${!activeArmor ? "selected" : ""}>Manual / Unarmored</option>
                ${armors
                  .map(
                    (a) =>
                      `<option value="${escapeHtml(a.id)}" ${activeArmor && activeArmor.id === a.id ? "selected" : ""}>${a.isPrimary ? "★ " : ""}${escapeHtml(a.name || "Unnamed Armor")} (Soak +${a.soak})</option>`
                  )
                  .join("")}
              </select>
              ${activeArmor?.tags ? `<div class="muted small" style="margin-top:0.15rem;">Tags: ${escapeHtml(activeArmor.tags)}</div>` : ""}
            </div>
          </div>

          ${
            activeIsRanged
              ? `<div class="combat-range-box">
                  <div class="combat-range-head">
                    <span>Active Range Band</span>
                    <span class="muted small">${activeBandObj.key === "extreme" ? "* Extreme requires Charms/magic" : "Tap range to update Withering Acc"}</span>
                  </div>
                  <div class="combat-range-bar" role="group" aria-label="Weapon Range Band">
                    ${RANGE_BANDS.map(({ key, label }) => {
                      const val = activeRangeAcc[key];
                      const disabled = val === null;
                      const isSel = key === activeBandObj.key && !disabled;
                      return `
                        <button type="button" class="combat-range-btn ${isSel ? "active" : ""}" data-range-band="${escapeHtml(key)}" ${disabled ? "disabled" : ""}>
                          <span class="cr-lbl">${escapeHtml(label)}</span>
                          <strong class="cr-val">${escapeHtml(formatSignedStat(val))}</strong>
                        </button>
                      `;
                    }).join("")}
                  </div>
                </div>`
              : ""
          }

          <div class="gear-grid">
            <div class="field">
              <label>Armor Soak</label>
              <input type="number" class="input input-sm" data-gear-arm="soak" value="${effArmorSoak}" min="0" max="30" />
            </div>
            <div class="field">
              <label>Armor Hardness</label>
              <input type="number" class="input input-sm" data-gear-arm="hardness" value="${effArmorHardness}" min="0" max="30" />
            </div>
            <div class="field">
              <label>Mobility Penalty</label>
              <input type="number" class="input input-sm" data-gear-arm="mobility" value="${effArmorMobility}" min="0" max="10" />
            </div>
            <div class="field">
              <label>Weapon Label</label>
              <input type="text" class="input input-sm" data-gear-wpn-str="name" value="${escapeHtml(effWeaponName)}" placeholder="${activeIsRanged ? "e.g., Chakram" : "e.g., Daiklave"}" />
            </div>
            ${
              activeIsRanged
                ? `<div class="field">
                    <label>Acc (${escapeHtml(activeBandObj.label)})</label>
                    <input type="number" step="1" class="input input-sm" data-gear-range-acc="${escapeHtml(activeBandObj.key)}" value="${activeBandAcc === null ? "" : activeBandAcc}" placeholder="—" min="-10" max="15" />
                  </div>`
                : `<div class="field">
                    <label>Weapon Acc</label>
                    <input type="number" step="1" class="input input-sm" data-gear-wpn="accuracy" value="${effWeaponAcc}" min="-10" max="15" />
                  </div>`
            }
            <div class="field">
              <label>Weapon Dmg</label>
              <input type="number" class="input input-sm" data-gear-wpn="damage" value="${effWeaponDmg}" min="0" max="30" />
            </div>
            ${
              activeIsRanged
                ? ""
                : `<div class="field">
                    <label>Weapon Def</label>
                    <input type="number" step="1" class="input input-sm" data-gear-wpn="defense" value="${effWeaponDef}" min="-5" max="10" />
                  </div>`
            }
            <div class="field">
              <label>Overwhelming</label>
              <input type="number" class="input input-sm" data-gear-wpn="overwhelming" value="${effWeaponOvw}" min="1" max="15" />
            </div>
          </div>

          <div class="attack-summary">
            <div class="attack-summary-stats">
              <span><strong>Withering${activeIsRanged ? ` (${escapeHtml(activeBandObj.label)})` : ""}:</strong> ${isOutOfRange ? "N/A" : `${witheringPool}d`}</span> ·
              <span><strong>Raw Dmg:</strong> ${witheringDmg} (Ovw ${effWeaponOvw})</span> ·
              <span><strong>Decisive:</strong> ${isOutOfRange ? "N/A" : `${decisivePool}d`}</span>
            </div>
            <div class="attack-summary-btns">
              <button type="button" class="btn btn-secondary btn-sm" data-quick-roll="withering" data-pool="${witheringPool}" data-dbl="10" ${isOutOfRange ? "disabled" : ""}>🎲 Withering</button>
              <button type="button" class="btn btn-secondary btn-sm" data-quick-roll="damage" data-pool="${witheringDmg}" data-dbl="0">🎲 Dmg</button>
              <button type="button" class="btn btn-secondary btn-sm" data-quick-roll="decisive" data-pool="${decisivePool}" data-dbl="10" ${isOutOfRange ? "disabled" : ""}>🎲 Decisive</button>
            </div>
          </div>
        </div>
      </div>

      <!-- Row 3: Quick Reference Charms & Combat Notes -->
      <div class="combat-grid-2" style="margin-top:1rem;">
        <div class="card">
          <div class="card-title-row">
            <h2>Favorited Charms Quick-Ref (${favoritedCharms.length})</h2>
            <input type="search" id="combat-charm-search" class="input input-sm" style="max-width:240px;" value="${escapeHtml(this.charmFilter)}" placeholder="Filter favorited charms..." />
          </div>
        ${(() => {
          const info = this.splatData?.exaltTypeInfo || {};
          if (!info.autoExcellencies) return "";
          const exc = computeFreeExcellencies(c, this.splatData);
          if (!exc.length) return "";
          return `<div class="xp-costs-strip" style="margin-bottom:0.65rem; align-items:center;"><strong>Free Excellencies (${exc.length}):</strong> ${exc.map((ab) => `<span class="keyword-pill">${escapeHtml(ab)}</span>`).join(" ")}</div>`;
        })()}

          <div class="combat-charm-list">
            ${
              filteredCharms.length === 0
                ? favoritedCharms.length === 0 ? `<div class="muted small">No favorited charms yet. Click <strong>☆ Favorite</strong> on any charm in the Character Sheet tab to pin it here.</div>` : `<div class="muted small">No favorited charms match your filter.</div>`
                : filteredCharms
                    .map((ch) => {
                      const ownedAlts = ch.purchasedAlternates || [];
                      return `
                        <details class="combat-charm-item">
                          <summary>
                            <div>
                              <strong class="gold-text">${escapeHtml(ch.name)}</strong>
                              <span class="entry-group-pill">${escapeHtml(ch.group)}</span>
                              ${ownedAlts.length ? `<span class="keyword-pill">+${ownedAlts.length} ${escapeHtml(this.splatData?.exaltTypeInfo?.alternateFormLabel || "Sub-Charm")}${ownedAlts.length === 1 ? "" : "s"}</span>` : ""}
                            </div>
                            <span class="muted small">${escapeHtml(ch.cost || "—")} · ${escapeHtml(ch.type || "")}</span>
                          </summary>
                          <div class="combat-charm-body">
                            ${ch.duration ? `<div class="muted small"><strong>Duration:</strong> ${escapeHtml(ch.duration)}</div>` : ""}
                            ${ch.keywords?.length ? `<div class="keyword-row">${ch.keywords.map((k) => `<span class="keyword-pill">${escapeHtml(k)}</span>`).join("")}</div>` : ""}
                            ${ch.description ? `<p class="entry-desc">${escapeHtml(ch.description)}</p>` : ""}
                            ${
                              ownedAlts.length
                                ? `<div class="entry-alternates">
                                    ${ownedAlts
                                      .map(
                                        (a) => `<div class="alt-item"><strong>${escapeHtml(a.label || this.splatData?.exaltTypeInfo?.alternateFormLabel || "Sub-Charm")}: ${escapeHtml(a.name)}</strong>${a.cost ? ` (${escapeHtml(a.cost)})` : ""}${a.description ? `<div>${escapeHtml(a.description)}</div>` : ""}</div>`
                                      )
                                      .join("")}
                                  </div>`
                                : ""
                            }
                          </div>
                        </details>
                      `;
                    })
                    .join("")
            }
          </div>
        </div>

        <div class="card">
          <h2>Combat &amp; Scene Notes</h2>
          <textarea id="combat-notes" class="input notes-area" rows="10" placeholder="Active scene buffs, environmental hazards, enemy Initiative notes, Stunt reminders...">${escapeHtml(cb.combatNotes || "")}</textarea>
        </div>
      </div>

      ${
        c.portrait
          ? `<div id="combat-portrait-modal" class="modal hidden" role="dialog" aria-modal="true" aria-labelledby="combat-portrait-modal-title">
              <div class="modal-backdrop" data-close-combat-portrait></div>
              <div class="modal-dialog portrait-modal-dialog card">
                <div class="card-title-row">
                  <div>
                    <h2 id="combat-portrait-modal-title">${escapeHtml(c.name || "Character Portrait")}</h2>
                    <div class="muted small">${escapeHtml(c.splatName || c.splatId)}${c.caste ? ` · ${escapeHtml(c.caste)}` : ""} · Essence ${c.essence}</div>
                  </div>
                  <button type="button" class="btn btn-secondary btn-sm" data-close-combat-portrait>Close ✕</button>
                </div>
                <div class="portrait-lightbox-wrap">
                  <img src="${escapeHtml(c.portrait)}" alt="${escapeHtml(c.name || "Character")} portrait" class="portrait-lightbox-img" />
                </div>
              </div>
            </div>`
          : ""
      }
    `;

    this.bindEvents();
  }

  bindEvents() {
    const cb = this.character.combat;
    const wpMax = Number(this.character.willpower) || 5;

    // Combat Portrait Lightbox
    this.root.querySelector("#btn-combat-portrait")?.addEventListener("click", () => {
      this.root.querySelector("#combat-portrait-modal")?.classList.remove("hidden");
    });
    this.root.querySelectorAll("[data-close-combat-portrait]").forEach((el) => {
      el.addEventListener("click", () => {
        this.root.querySelector("#combat-portrait-modal")?.classList.add("hidden");
      });
    });

    // Quick scene actions
    this.root.querySelector("#btn-scene-respire")?.addEventListener("click", () => {
      // Regain 5 motes (Peripheral first, then Personal)
      const stats = this.getPoolStats();
      let remain = 5;
      const perGain = Math.min(remain, cb.peripheralSpent);
      cb.peripheralSpent -= perGain;
      remain -= perGain;
      if (remain > 0) {
        cb.personalSpent = Math.max(0, cb.personalSpent - remain);
      }
      this.saveAndRender();
      this.showToast("Respired +5 motes.");
    });

    this.root.querySelector("#btn-end-scene")?.addEventListener("click", () => {
      cb.anima = "Dim";
      cb.onslaught = 0;
      cb.initiative = 3;
      this.saveAndRender();
      this.showToast("Scene reset: Anima Dim, Onslaught 0, Initiative 3.");
    });

    this.root.querySelector("#btn-full-rest")?.addEventListener("click", () => {
      cb.personalSpent = 0;
      cb.peripheralSpent = 0;
      cb.willpowerSpent = 0;
      cb.anima = "Dim";
      cb.onslaught = 0;
      this.saveAndRender();
      this.showToast("Full Rest: Motes and Willpower refilled.");
    });

    // Mote +/- and Fill
    this.root.querySelectorAll("[data-mote-pool]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.adjustMotes(btn.dataset.motePool, Number(btn.dataset.moteDelta));
      });
    });

    this.root.querySelectorAll("[data-mote-fill]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (btn.dataset.moteFill === "personal") cb.personalSpent = 0;
        else cb.peripheralSpent = 0;
        this.saveAndRender();
      });
    });

    // Committed motes
    this.root.querySelector("#btn-add-commit")?.addEventListener("click", () => {
      const name = prompt("Commitment name (e.g., Orichalcum Daiklave, Indefinite Charm):");
      if (!name || !name.trim()) return;
      const motesRaw = prompt("How many motes committed?", "5");
      const motes = Math.max(1, parseInt(motesRaw, 10) || 0);
      if (!motes) return;
      const poolRaw = prompt('Which pool? Type "personal" or "peripheral":', "peripheral");
      const pool = (poolRaw || "").trim().toLowerCase().startsWith("per") && !(poolRaw || "").trim().toLowerCase().startsWith("pers")
        ? "peripheral"
        : "personal";
      cb.committed.push({ id: makeId("cm"), name: name.trim(), motes, pool });
      this.saveAndRender();
      this.showToast(`Committed ${motes}m (${pool}) to ${name.trim()}.`);
    });

    this.root.querySelectorAll("[data-del-commit]").forEach((btn) => {
      btn.addEventListener("click", () => {
        cb.committed = cb.committed.filter((x) => x.id !== btn.dataset.delCommit);
        this.saveAndRender();
      });
    });

    // Initiative & Onslaught
    this.root.querySelectorAll("[data-init-delta]").forEach((btn) => {
      btn.addEventListener("click", () => {
        cb.initiative += Number(btn.dataset.initDelta);
        this.saveAndRender();
      });
    });
    this.root.querySelector("#btn-init-reset")?.addEventListener("click", () => {
      cb.initiative = 3;
      this.saveAndRender();
    });

    this.root.querySelectorAll("[data-onslaught-delta]").forEach((btn) => {
      btn.addEventListener("click", () => {
        cb.onslaught = Math.max(0, cb.onslaught + Number(btn.dataset.onslaughtDelta));
        this.saveAndRender();
      });
    });
    this.root.querySelector("#btn-onslaught-clear")?.addEventListener("click", () => {
      cb.onslaught = 0;
      this.saveAndRender();
    });

    // Anima
    this.root.querySelectorAll("[data-anima]").forEach((btn) => {
      btn.addEventListener("click", () => {
        cb.anima = btn.dataset.anima;
        this.saveAndRender();
      });
    });

    // Willpower
    this.root.querySelector("#btn-wp-spend")?.addEventListener("click", () => {
      cb.willpowerSpent = Math.min(wpMax, cb.willpowerSpent + 1);
      this.saveAndRender();
    });
    this.root.querySelector("#btn-wp-gain")?.addEventListener("click", () => {
      cb.willpowerSpent = Math.max(0, cb.willpowerSpent - 1);
      this.saveAndRender();
    });
    this.root.querySelector("#btn-wp-fill")?.addEventListener("click", () => {
      cb.willpowerSpent = 0;
      this.saveAndRender();
    });
    this.root.querySelectorAll("[data-wp-idx]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const targetAvail = Number(btn.dataset.wpIdx) + 1;
        const currentAvail = wpMax - cb.willpowerSpent;
        const nextAvail = currentAvail === targetAvail ? targetAvail - 1 : targetAvail;
        cb.willpowerSpent = Math.max(0, Math.min(wpMax, wpMax - nextAvail));
        this.saveAndRender();
      });
    });

    // Limit
    this.root.querySelectorAll("[data-limit-delta]").forEach((btn) => {
      btn.addEventListener("click", () => {
        cb.limit = Math.max(0, Math.min(10, cb.limit + Number(btn.dataset.limitDelta)));
        this.saveAndRender();
      });
    });
    this.root.querySelector("#btn-limit-reset")?.addEventListener("click", () => {
      cb.limit = 0;
      this.saveAndRender();
    });
    this.root.querySelectorAll("[data-limit-idx]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const val = Number(btn.dataset.limitIdx) + 1;
        cb.limit = cb.limit === val ? val - 1 : val;
        this.saveAndRender();
      });
    });

    // Health Track
    this.root.querySelectorAll("[data-dmg-add]").forEach((btn) => {
      btn.addEventListener("click", () => this.applyDamage(btn.dataset.dmgAdd));
    });
    this.root.querySelector("#btn-heal-one")?.addEventListener("click", () => this.healOne());
    this.root.querySelector("#btn-heal-all")?.addEventListener("click", () => {
      cb.healthDamage = cb.healthDamage.map(() => "");
      this.saveAndRender();
    });
    this.root.querySelectorAll("[data-health-idx]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.dataset.healthIdx);
        const cur = cb.healthDamage[idx] || "";
        const cycle = { "": "B", B: "L", L: "A", A: "" };
        cb.healthDamage[idx] = cycle[cur] ?? "";
        this.saveAndRender();
      });
    });

    // Hot-Swap Weapon & Armor selectors
    this.root.querySelector("#combat-weapon-swap")?.addEventListener("change", (e) => {
      cb.activeWeaponId = e.target.value;
      this.saveAndRender();
    });
    this.root.querySelectorAll("[data-range-band]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (btn.disabled) return;
        cb.activeRangeBand = btn.dataset.rangeBand;
        this.saveAndRender();
      });
    });
    this.root.querySelectorAll("[data-gear-range-acc]").forEach((input) => {
      input.addEventListener("change", () => {
        const activeWeapon = getActiveWeapon(this.character);
        if (!activeWeapon) return;
        if (!activeWeapon.rangeAcc || typeof activeWeapon.rangeAcc !== "object") {
          activeWeapon.rangeAcc = normalizeRangeAcc(null, activeWeapon.ability);
        }
        const key = input.dataset.gearRangeAcc;
        const raw = input.value.trim();
        activeWeapon.rangeAcc[key] = raw === "" ? null : Number(raw) || 0;
        this.saveAndRender();
      });
    });
    this.root.querySelector("#combat-armor-swap")?.addEventListener("change", (e) => {
      cb.activeArmorId = e.target.value;
      this.saveAndRender();
    });

    // Live gear stat edits (updates active equipped item if selected, else manual combat fields)
    this.root.querySelectorAll("[data-gear-arm]").forEach((input) => {
      input.addEventListener("change", () => {
        const prop = input.dataset.gearArm;
        const val = Number(input.value) || 0;
        const activeArmor = getActiveArmor(this.character);
        if (activeArmor) {
          activeArmor[prop] = val;
        } else {
          const map = { soak: "armorSoak", hardness: "armorHardness", mobility: "armorMobility" };
          cb[map[prop]] = val;
        }
        this.saveAndRender();
      });
    });
    this.root.querySelectorAll("[data-gear-wpn]").forEach((input) => {
      input.addEventListener("change", () => {
        const prop = input.dataset.gearWpn;
        const val = Number(input.value) || 0;
        const activeWeapon = getActiveWeapon(this.character);
        if (activeWeapon) {
          activeWeapon[prop] = val;
        } else {
          const map = {
            accuracy: "weaponAccuracy",
            damage: "weaponDamage",
            defense: "weaponDefense",
            overwhelming: "weaponOverwhelming",
          };
          cb[map[prop]] = val;
        }
        this.saveAndRender();
      });
    });
    this.root.querySelectorAll("[data-gear-wpn-str]").forEach((input) => {
      input.addEventListener("input", () => {
        const activeWeapon = getActiveWeapon(this.character);
        if (activeWeapon) {
          activeWeapon.name = input.value;
        } else {
          cb.weaponName = input.value;
        }
        this.requestSave();
      });
    });

    // Quick-ref charm search
    this.root.querySelector("#combat-charm-search")?.addEventListener("input", (e) => {
      this.charmFilter = e.target.value;
      const pos = e.target.selectionStart;
      this.render();
      const el = this.root.querySelector("#combat-charm-search");
      if (el) {
        el.focus();
        el.setSelectionRange(pos, pos);
      }
    });

    // Quick-roll buttons from Combat tab
    this.root.querySelectorAll("[data-quick-roll]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const kind = btn.dataset.quickRoll;
        const pool = Number(btn.dataset.pool) || 1;
        const doubleAt = Number(btn.dataset.dbl);
        const activeW = getActiveWeapon(this.character);
        const rawName = activeW ? activeW.name : cb.weaponName;
        const bandObj = isRangedWeapon(activeW)
          ? RANGE_BANDS.find((b) => b.key === cb.activeRangeBand) || RANGE_BANDS[1]
          : null;
        const wName = rawName ? `${rawName}${bandObj ? ` (${bandObj.label})` : ""} — ` : bandObj ? `${bandObj.label} — ` : "";
        const labels = {
          withering: `${wName}Withering Attack`,
          damage: `${rawName ? `${rawName} — ` : ""}Damage Roll`,
          decisive: `${wName}Decisive Attack`,
        };
        this.onRollPool({ pool, label: labels[kind] || "Combat Roll", doubleAt });
      });
    });

    // Combat notes
    this.root.querySelector("#combat-notes")?.addEventListener("input", (e) => {
      cb.combatNotes = e.target.value;
      this.requestSave();
    });
  }
}
