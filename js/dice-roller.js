/**
 * dice-roller.js — Phase 5 Exalted 3e Dice Roller Drawer
 * Supports Target Number, Double threshold (10s/9s/8s/7s/None), Rerolls (1s/6s/once),
 * Stunts, Specialties, Wound Penalty, Auto-Successes, and active-character trait presets.
 */

import { ALL_ATTRIBUTES, STANDARD_ABILITIES, computeDerivedStats } from "./sheet-logic.js";

function escapeHtml(str) {
  if (str === null || str === undefined) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export class DiceRollerController {
  constructor() {
    this.character = null;
    this.splatData = null;
    this.history = [];
    this.isOpen = false;

    this.state = {
      mode: "trait", // "trait" | "custom"
      attr: "Dexterity",
      ability: "Melee",
      customPool: 10,
      bonusDice: 0,
      autoSuccesses: 0,
      specialty: false,
      stunt: 0, // 0, 1, 2, 3
      applyWound: false,
      targetNum: 7,
      doubleAt: 10, // 10, 9, 8, 7, 0 (none)
      rerollMode: "none", // "none" | "1s" | "6s" | "failures"
      label: "",
    };

    this.drawer = document.getElementById("dice-drawer");
    this.toggleBtn = document.getElementById("btn-toggle-dice");

    this.toggleBtn?.addEventListener("click", () => this.toggle());
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && this.isOpen) this.close();
    });
  }

  setCharacter(character, splatData) {
    this.character = character;
    this.splatData = splatData;
    if (this.isOpen) this.render();
  }

  toggle() {
    if (this.isOpen) this.close();
    else this.open();
  }

  open() {
    this.isOpen = true;
    this.drawer?.classList.remove("hidden");
    this.render();
  }

  close() {
    this.isOpen = false;
    this.drawer?.classList.add("hidden");
  }

  openWithPool({ pool, label = "Combat Roll", doubleAt = 10, autoSuccesses = 0 }) {
    this.state.mode = "custom";
    this.state.customPool = Math.max(1, Number(pool) || 1);
    this.state.bonusDice = 0;
    this.state.autoSuccesses = Number(autoSuccesses) || 0;
    this.state.specialty = false;
    this.state.stunt = 0;
    this.state.applyWound = false;
    this.state.doubleAt = doubleAt;
    this.state.label = label;
    this.open();
  }

  getWoundPenalty() {
    if (!this.character) return 0;
    const derived = computeDerivedStats(this.character, this.splatData);
    const dmg = this.character.combat?.healthDamage || [];
    let worst = 0;
    for (let i = 0; i < derived.healthLevels.length; i++) {
      if (dmg[i]) {
        const lvl = derived.healthLevels[i];
        if (lvl === "Incap") return -4;
        if (typeof lvl === "number" && lvl < worst) worst = lvl;
      }
    }
    return worst;
  }

  getSubAbilities() {
    const raw = this.character?.customAbilities;
    if (!Array.isArray(raw)) return [];
    return raw.map((ca, idx) => ({
      value: `sub:${ca.id || idx}`,
      id: ca.id || String(idx),
      name: (ca.name || "").trim() || "Unnamed Sub-Ability",
      rating: Number(ca.rating) || 0,
    }));
  }

  resolveSelectedAbility() {
    const sel = this.state.ability || "Melee";
    if (sel.startsWith("sub:")) {
      const sub = this.getSubAbilities().find((x) => x.value === sel);
      if (sub) {
        return { value: sub.value, name: sub.name, rating: sub.rating, isSub: true };
      }
      // Sub-ability was deleted or user switched characters; fall back cleanly
      this.state.ability = "Melee";
      return {
        value: "Melee",
        name: "Melee",
        rating: Number(this.character?.abilities?.Melee) || 0,
        isSub: false,
      };
    }
    return {
      value: sel,
      name: sel,
      rating: Number(this.character?.abilities?.[sel]) || 0,
      isSub: false,
    };
  }

  computeEffectivePool() {
    const s = this.state;
    let base = 0;
    if (s.mode === "trait" && this.character) {
      const ab = this.resolveSelectedAbility();
      base = (Number(this.character.attributes?.[s.attr]) || 0) + ab.rating;
    } else {
      base = Number(s.customPool) || 0;
    }

    const stuntDice = s.stunt > 0 ? 2 : 0;
    const stuntSucc = s.stunt === 2 ? 1 : s.stunt === 3 ? 2 : 0;
    const specDice = s.specialty ? 1 : 0;
    const woundPen = s.applyWound ? this.getWoundPenalty() : 0;

    const totalDice = Math.max(0, base + (Number(s.bonusDice) || 0) + stuntDice + specDice + woundPen);
    const totalAuto = (Number(s.autoSuccesses) || 0) + stuntSucc;

    return { totalDice, totalAuto, woundPen };
  }

  rollD10() {
    return Math.floor(Math.random() * 10) + 1;
  }

  executeRoll() {
    const s = this.state;
    const { totalDice, totalAuto } = this.computeEffectivePool();
    const tn = Math.max(2, Math.min(10, Number(s.targetNum) || 7));
    const dbl = Number(s.doubleAt) || 0;

    const dice = [];
    const rerolled = [];

    for (let i = 0; i < totalDice; i++) {
      let val = this.rollD10();
      if (s.rerollMode === "1s" || s.rerollMode === "6s") {
        const targetVal = s.rerollMode === "1s" ? 1 : 6;
        let guard = 0;
        while (val === targetVal && guard < 15) {
          rerolled.push(val);
          val = this.rollD10();
          guard++;
        }
      } else if (s.rerollMode === "failures" && val < tn) {
        rerolled.push(val);
        val = this.rollD10();
      }
      dice.push(val);
    }

    dice.sort((a, b) => b - a);

    let rolledSuccesses = 0;
    let ones = 0;
    for (const d of dice) {
      if (d === 1) ones++;
      if (d >= tn) {
        rolledSuccesses += dbl > 0 && d >= dbl ? 2 : 1;
      }
    }

    const totalSuccesses = rolledSuccesses + totalAuto;
    const isBotch = totalSuccesses === 0 && ones > 0;

    const resolvedAb = s.mode === "trait" && this.character ? this.resolveSelectedAbility() : null;
    const title =
      s.label ||
      (resolvedAb
        ? `${s.attr} + ${resolvedAb.name}`
        : `Custom Pool (${totalDice}d)`);

    const entry = {
      time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
      title,
      totalDice,
      totalAuto,
      tn,
      dbl,
      rerollMode: s.rerollMode,
      dice,
      rerolled,
      totalSuccesses,
      isBotch,
    };

    this.history.unshift(entry);
    if (this.history.length > 20) this.history.pop();
    this.render();
  }

  render() {
    if (!this.drawer) return;
    const s = this.state;
    const hasChar = Boolean(this.character);
    if (!hasChar && s.mode === "trait") s.mode = "custom";
    const { totalDice, totalAuto, woundPen } = this.computeEffectivePool();
    const subAbilities = hasChar ? this.getSubAbilities() : [];
    const latest = this.history[0] || null;

    this.drawer.innerHTML = `
      <div class="dice-backdrop" data-close-dice></div>
      <aside class="dice-panel card" role="dialog" aria-label="Exalted 3e Dice Roller">
        <div class="card-title-row">
          <h2>🎲 Exalted 3e Dice Roller</h2>
          <button type="button" class="btn btn-secondary btn-sm" data-close-dice>Close ✕</button>
        </div>

        <div class="dice-mode-row">
          <button type="button" class="btn btn-sm ${s.mode === "trait" ? "btn-primary" : "btn-secondary"}" data-dice-mode="trait" ${!hasChar ? "disabled" : ""}>Character Trait</button>
          <button type="button" class="btn btn-sm ${s.mode === "custom" ? "btn-primary" : "btn-secondary"}" data-dice-mode="custom">Custom Pool</button>
        </div>

        ${
          s.mode === "trait" && hasChar
            ? `<div class="dice-grid-2">
                <div class="field">
                  <label>Attribute</label>
                  <select id="dice-attr" class="select input-sm">
                    ${ALL_ATTRIBUTES.map(
                      (a) =>
                        `<option value="${a}" ${a === s.attr ? "selected" : ""}>${a} (${this.character.attributes?.[a] ?? 1})</option>`
                    ).join("")}
                  </select>
                </div>
                <div class="field">
                  <label>Ability / Sub-Ability</label>
                  <select id="dice-ability" class="select input-sm">
                    ${
                      subAbilities.length
                        ? `<optgroup label="Standard Abilities">
                            ${STANDARD_ABILITIES.map(
                              (ab) =>
                                `<option value="${escapeHtml(ab)}" ${ab === s.ability ? "selected" : ""}>${escapeHtml(ab)} (${this.character.abilities?.[ab] ?? 0})</option>`
                            ).join("")}
                          </optgroup>
                          <optgroup label="Sub-Abilities">
                            ${subAbilities
                              .map(
                                (sub) =>
                                  `<option value="${escapeHtml(sub.value)}" ${sub.value === s.ability ? "selected" : ""}>${escapeHtml(sub.name)} (${sub.rating})</option>`
                              )
                              .join("")}
                          </optgroup>`
                        : STANDARD_ABILITIES.map(
                            (ab) =>
                              `<option value="${escapeHtml(ab)}" ${ab === s.ability ? "selected" : ""}>${escapeHtml(ab)} (${this.character.abilities?.[ab] ?? 0})</option>`
                          ).join("")
                    }
                  </select>
                </div>
              </div>`
            : `<div class="dice-grid-2">
                <div class="field">
                  <label>Base Dice Pool</label>
                  <input type="number" id="dice-custom-pool" class="input input-sm" min="0" max="100" value="${s.customPool}" />
                </div>
                <div class="field">
                  <label>Roll Label (optional)</label>
                  <input type="text" id="dice-label" class="input input-sm" value="${escapeHtml(s.label)}" placeholder="e.g., Withering Attack" />
                </div>
              </div>`
        }

        <div class="dice-grid-3">
          <div class="field">
            <label>Bonus / Pen Dice</label>
            <input type="number" id="dice-bonus" class="input input-sm" min="-30" max="50" value="${s.bonusDice}" />
          </div>
          <div class="field">
            <label>Auto-Successes</label>
            <input type="number" id="dice-auto" class="input input-sm" min="0" max="30" value="${s.autoSuccesses}" />
          </div>
          <div class="field">
            <label>Stunt</label>
            <select id="dice-stunt" class="select input-sm">
              <option value="0" ${s.stunt === 0 ? "selected" : ""}>None</option>
              <option value="1" ${s.stunt === 1 ? "selected" : ""}>1-pt (+2d)</option>
              <option value="2" ${s.stunt === 2 ? "selected" : ""}>2-pt (+2d, +1s)</option>
              <option value="3" ${s.stunt === 3 ? "selected" : ""}>3-pt (+2d, +2s)</option>
            </select>
          </div>
        </div>

        <div class="dice-grid-3">
          <div class="field">
            <label>Target #</label>
            <input type="number" id="dice-tn" class="input input-sm" min="2" max="10" value="${s.targetNum}" />
          </div>
          <div class="field">
            <label>Doubles</label>
            <select id="dice-double" class="select input-sm">
              <option value="10" ${s.doubleAt === 10 ? "selected" : ""}>Double 10s</option>
              <option value="9" ${s.doubleAt === 9 ? "selected" : ""}>Double 9s+</option>
              <option value="8" ${s.doubleAt === 8 ? "selected" : ""}>Double 8s+</option>
              <option value="7" ${s.doubleAt === 7 ? "selected" : ""}>Double 7s+</option>
              <option value="0" ${s.doubleAt === 0 ? "selected" : ""}>No Doubles (Dmg)</option>
            </select>
          </div>
          <div class="field">
            <label>Rerolls</label>
            <select id="dice-reroll" class="select input-sm">
              <option value="none" ${s.rerollMode === "none" ? "selected" : ""}>None</option>
              <option value="1s" ${s.rerollMode === "1s" ? "selected" : ""}>Reroll 1s</option>
              <option value="6s" ${s.rerollMode === "6s" ? "selected" : ""}>Reroll 6s</option>
              <option value="failures" ${s.rerollMode === "failures" ? "selected" : ""}>Reroll Fails (1x)</option>
            </select>
          </div>
        </div>

        <div class="dice-checks">
          <label class="small"><input type="checkbox" id="dice-spec" ${s.specialty ? "checked" : ""} /> Specialty (+1d)</label>
          ${
            hasChar
              ? `<label class="small"><input type="checkbox" id="dice-wound" ${s.applyWound ? "checked" : ""} /> Wound Penalty (${woundPen})</label>`
              : ""
          }
        </div>

        <button type="button" id="btn-roll-now" class="btn btn-primary" style="width:100%; font-size:1rem; padding:0.65rem;">
          Roll ${totalDice}d10${totalAuto > 0 ? ` + ${totalAuto}s` : ""}
        </button>

        ${
          latest
            ? `<div class="dice-result-box ${latest.isBotch ? "is-botch" : ""}">
                <div class="dice-result-head">
                  <strong>${escapeHtml(latest.title)}</strong>
                  <span class="dice-total-succ">${latest.isBotch ? "BOTCH!" : `${latest.totalSuccesses} Success${latest.totalSuccesses === 1 ? "" : "es"}`}</span>
                </div>
                <div class="dice-chips">
                  ${latest.dice
                    .map((d) => {
                      let cls = "die-chip";
                      if (d >= latest.tn) cls += latest.dbl > 0 && d >= latest.dbl ? " die-dbl" : " die-succ";
                      else if (d === 1) cls += " die-one";
                      return `<span class="${cls}">${d}</span>`;
                    })
                    .join("")}
                  ${latest.totalAuto > 0 ? `<span class="die-chip die-auto">+${latest.totalAuto}s</span>` : ""}
                </div>
                ${
                  latest.rerolled.length
                    ? `<div class="muted small" style="margin-top:0.35rem;">Rerolled: ${latest.rerolled.join(", ")}</div>`
                    : ""
                }
              </div>`
            : ""
        }

        ${
          this.history.length > 1
            ? `<div class="sub-section">
                <div class="card-title-row">
                  <h3>Recent Rolls</h3>
                  <button type="button" class="btn btn-secondary btn-sm" id="btn-clear-rolls">Clear</button>
                </div>
                <div class="dice-history">
                  ${this.history
                    .slice(1)
                    .map(
                      (h) => `
                    <div class="dice-hist-row">
                      <span><strong>${escapeHtml(h.title)}</strong> <span class="muted small">(${h.totalDice}d${h.totalAuto ? `+${h.totalAuto}s` : ""})</span></span>
                      <span class="${h.isBotch ? "danger-text" : "gold-text"}"><strong>${h.isBotch ? "BOTCH" : `${h.totalSuccesses}s`}</strong></span>
                    </div>`
                    )
                    .join("")}
                </div>
              </div>`
            : ""
        }
      </aside>
    `;

    this.bindEvents();
  }

  bindEvents() {
    this.drawer.querySelectorAll("[data-close-dice]").forEach((el) => {
      el.addEventListener("click", () => this.close());
    });

    this.drawer.querySelectorAll("[data-dice-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.state.mode = btn.dataset.diceMode;
        this.state.label = "";
        this.render();
      });
    });

    this.drawer.querySelector("#dice-attr")?.addEventListener("change", (e) => {
      this.state.attr = e.target.value;
      this.render();
    });
    this.drawer.querySelector("#dice-ability")?.addEventListener("change", (e) => {
      this.state.ability = e.target.value;
      this.render();
    });
    this.drawer.querySelector("#dice-custom-pool")?.addEventListener("input", (e) => {
      this.state.customPool = Number(e.target.value) || 0;
      this.updateRollButtonLabel();
    });
    this.drawer.querySelector("#dice-label")?.addEventListener("input", (e) => {
      this.state.label = e.target.value;
    });
    this.drawer.querySelector("#dice-bonus")?.addEventListener("input", (e) => {
      this.state.bonusDice = Number(e.target.value) || 0;
      this.updateRollButtonLabel();
    });
    this.drawer.querySelector("#dice-auto")?.addEventListener("input", (e) => {
      this.state.autoSuccesses = Number(e.target.value) || 0;
      this.updateRollButtonLabel();
    });
    this.drawer.querySelector("#dice-stunt")?.addEventListener("change", (e) => {
      this.state.stunt = Number(e.target.value) || 0;
      this.render();
    });
    this.drawer.querySelector("#dice-tn")?.addEventListener("change", (e) => {
      this.state.targetNum = Number(e.target.value) || 7;
    });
    this.drawer.querySelector("#dice-double")?.addEventListener("change", (e) => {
      this.state.doubleAt = Number(e.target.value);
    });
    this.drawer.querySelector("#dice-reroll")?.addEventListener("change", (e) => {
      this.state.rerollMode = e.target.value;
    });
    this.drawer.querySelector("#dice-spec")?.addEventListener("change", (e) => {
      this.state.specialty = e.target.checked;
      this.render();
    });
    this.drawer.querySelector("#dice-wound")?.addEventListener("change", (e) => {
      this.state.applyWound = e.target.checked;
      this.render();
    });

    this.drawer.querySelector("#btn-roll-now")?.addEventListener("click", () => this.executeRoll());
    this.drawer.querySelector("#btn-clear-rolls")?.addEventListener("click", () => {
      this.history = [];
      this.render();
    });
  }

  updateRollButtonLabel() {
    const btn = this.drawer.querySelector("#btn-roll-now");
    if (!btn) return;
    const { totalDice, totalAuto } = this.computeEffectivePool();
    btn.textContent = `Roll ${totalDice}d10${totalAuto > 0 ? ` + ${totalAuto}s` : ""}`;
  }
}
