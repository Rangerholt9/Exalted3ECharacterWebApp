/**
 * sheet-ui.js — Phase 3 Interactive Freeform Character Sheet, Live Chargen Budget Bar,
 * Charm/Spell/Evocation Picker Modal, and Character Persistence (IndexedDB + JSON Export/Import).
 */

import {
  ATTRIBUTE_GROUPS,
  STANDARD_ABILITIES,
  WEAPON_ABILITIES,
  RANGE_BANDS,
  RANGED_ACCURACY_PRESETS,
  RANGED_WEIGHT_PROFILES,
  isRangedWeapon,
  getDefaultRangeAcc,
  normalizeRangeAcc,
  rangeAccEquals,
  makeId,
  createBlankCharacter,
  normalizeCharacter,
  computeChargenBudget,
  computeDerivedStats,
  checkCharmMinimums,
  computeXpSummary,
  computeFreeExcellencies,
  THEME_FIELDS,
  getResolvedTheme,
  applyCharacterTheme,
  isValidHex,
  SHEET_SECTIONS,
  DEFAULT_SECTION_ORDER,
  normalizeSectionOrder,
  DEFAULT_LIST_PAGE_SIZES,
  normalizeListPageSizes,
} from "./sheet-logic.js";
import { saveCharacter, getAllCharacters, deleteCharacter } from "./db.js";
import { CATEGORY_LABELS } from "./data-manager.js";

function escapeHtml(str) {
  if (str === null || str === undefined) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const CHARM_PAGE_SIZES = [10, 20, 25, 50, 100];
const CHARM_PAGE_SIZE_STORAGE_KEY = "exalted3e_charm_page_size";

export class SheetController {
  constructor(dataManager, { showToast, onCharacterChange }) {
    this.dm = dataManager;
    this.showToast = showToast;
    this.onCharacterChange = onCharacterChange || (() => {});

    this.characters = [];
    this.character = null;
    this.splatData = null;
    this.saveTimer = null;

    // Sheet layout reorder & Merits/Specialties/Intimacies pagination state
    this.compactReorderMode = false;
    this.msiPage = { merits: 1, specialties: 1, intimacies: 1 };
    this._activeDragCleanup = null;

    // Sheet Charms collapse & pagination state
    this.expandedCharms = new Set(); // uid -> expanded (charms start collapsed by default)
    this.toggledAltStates = new Map(); // altKey -> boolean override (default: expanded if owned, collapsed otherwise)
    this.charmPage = 1;
    let savedPageSize = 10;
    try {
      const raw = Number(localStorage.getItem(CHARM_PAGE_SIZE_STORAGE_KEY));
      if (CHARM_PAGE_SIZES.includes(raw)) savedPageSize = raw;
    } catch {
      // Ignore storage restrictions
    }
    this.charmPageSize = savedPageSize;

    // Picker modal state
    this.pickerSource = null;
    this.pickerEntries = [];
    this.pickerFiltered = [];
    this.pickerVisible = 50;
    this.pickerPackData = null;
    this.pickerExpandedArtifacts = new Set();

    this.root = document.getElementById("tab-sheet");
    this._escBound = true;
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        this.root.querySelector("#picker-modal")?.classList.add("hidden");
      }
    });
  }

  async init() {
    this.characters = (await getAllCharacters()).map(normalizeCharacter);
    if (this.characters.length > 0) {
      this.characters.sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""));
      await this.loadCharacter(this.characters[0]);
    } else {
      await this.createNewCharacter();
    }
  }

  getAllExaltSources() {
    const builtIn = this.dm.getBuiltInExalts();
    const custom = this.dm.getCustomSources().filter((s) => s.category === "exaltType");
    return [...builtIn, ...custom];
  }

  getAllPickerSources() {
    const builtInExalts = this.dm.getBuiltInExalts();
    const builtInPacks = this.dm.getBuiltInPacks();
    const custom = this.dm.getCustomSources();
    return [...builtInExalts, ...builtInPacks, ...custom];
  }

  async resolveSplatData(splatKey, splatId) {
    const sources = this.getAllExaltSources();
    const src =
      sources.find((s) => s.sourceKey === splatKey) ||
      sources.find((s) => s.id === splatId) ||
      sources[0];
    if (!src) return { src: null, data: null };
    try {
      const data = await this.dm.loadSource(src);
      return { src, data };
    } catch (err) {
      console.warn("Could not load splat data:", err);
      return { src, data: null };
    }
  }

  async createNewCharacter(preferredSplatKey = null) {
    const sources = this.getAllExaltSources();
    const src = sources.find((s) => s.sourceKey === preferredSplatKey) || sources[0] || null;
    let data = null;
    if (src) {
      try {
        data = await this.dm.loadSource(src);
      } catch (e) {
        console.warn(e);
      }
    }
    const char = createBlankCharacter(src, data);
    this.character = char;
    this.splatData = data;
    this.expandedCharms.clear();
    this.toggledAltStates.clear();
    this.charmPage = 1;
    this.msiPage = { merits: 1, specialties: 1, intimacies: 1 };
    this.compactReorderMode = false;
    await saveCharacter(char);
    this.characters = [char, ...this.characters.filter((c) => c.id !== char.id)];
    this.render();
    this.onCharacterChange(this.character, this.splatData);
  }

  async loadCharacter(char) {
    this.character = normalizeCharacter(char);
    const { src, data } = await this.resolveSplatData(this.character.splatKey, this.character.splatId);
    if (src && !this.character.splatKey) {
      this.character.splatKey = src.sourceKey;
    }
    this.splatData = data;
    this.expandedCharms.clear();
    this.toggledAltStates.clear();
    this.charmPage = 1;
    this.msiPage = { merits: 1, specialties: 1, intimacies: 1 };
    this.compactReorderMode = false;
    this.syncCharmsWithSplatData();
    this.render();
    this.onCharacterChange(this.character, this.splatData);
  }

  /**
   * Enriches any already-saved character charms with premade formsOrAlternates
   * from the currently loaded splatData (helpful after JSON updates).
   */
  syncCharmsWithSplatData() {
    if (!this.character || !this.splatData) return;
    const { entries } = this.dm.extractEntries(this.splatData);
    const byId = new Map();
    const byName = new Map();
    for (const e of entries) {
      if (e.id) byId.set(e.id, e);
      if (e.name) byName.set(e.name.toLowerCase(), e);
    }
    let changed = false;
    for (const ch of this.character.charms || []) {
      const match = (ch.id && byId.get(ch.id)) || (ch.name && byName.get(ch.name.toLowerCase()));
      if (match && Array.isArray(match.formsOrAlternates) && match.formsOrAlternates.length > 0) {
        if (!Array.isArray(ch.formsOrAlternates) || ch.formsOrAlternates.length === 0) {
          ch.formsOrAlternates = match.formsOrAlternates;
          ch.description = match.description;
          changed = true;
        }
      }
    }
    if (changed) {
      this.scheduleSave();
    }
  }

  scheduleSave() {
    if (!this.character) return;
    this.character.updatedAt = new Date().toISOString();
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(async () => {
      await saveCharacter(this.character);
      const idx = this.characters.findIndex((c) => c.id === this.character.id);
      if (idx >= 0) this.characters[idx] = this.character;
      else this.characters.unshift(this.character);
      const statusEl = this.root.querySelector("#sheet-save-status");
      if (statusEl) statusEl.textContent = "Saved locally";
    }, 250);
    this.onCharacterChange(this.character, this.splatData);
  }

  /**
   * Called by app.js when custom JSON packs are added/removed in Data Manager.
   */
  refreshAvailableSources() {
    if (this.character) {
      this.render();
    }
  }

  // ---- Main Render ----
  render() {
    if (!this.character) return;
    if (this._activeDragCleanup) {
      this._activeDragCleanup();
      this._activeDragCleanup = null;
    }

    const c = this.character;
    c.sectionOrder = normalizeSectionOrder(c.sectionOrder);
    c.listPageSizes = normalizeListPageSizes(c.listPageSizes);

    const info = this.splatData?.exaltTypeInfo || {};
    const presets = this.splatData?.chargenPresets || [];
    const castes = info.castes || {};
    const exaltSources = this.getAllExaltSources();

    const budget = computeChargenBudget(c, this.splatData);
    const derived = computeDerivedStats(c, this.splatData);
    const hasCustomOrder = !c.sectionOrder.every((id, idx) => id === DEFAULT_SECTION_ORDER[idx]);
    const sectionLabels = Object.fromEntries(SHEET_SECTIONS.map((s) => [s.id, s.label]));

    const sectionHtmlMap = {
      identity: `
        <div class="card sheet-section">
          <div class="identity-grid">
            <div class="field">
              <label>Character Name</label>
              <input type="text" class="input" data-field="name" value="${escapeHtml(c.name)}" />
            </div>
            <div class="field">
              <label>Concept</label>
              <input type="text" class="input" data-field="concept" value="${escapeHtml(c.concept)}" placeholder="e.g., Wandering Sword-Saint" />
            </div>
            <div class="field">
              <label>Player</label>
              <input type="text" class="input" data-field="player" value="${escapeHtml(c.player)}" />
            </div>
            <div class="field">
              <label>Exalt Type</label>
              <select id="sheet-splat-select" class="select">
                ${exaltSources
                  .map(
                    (s) =>
                      `<option value="${escapeHtml(s.sourceKey)}" ${s.sourceKey === c.splatKey ? "selected" : ""}>${escapeHtml(s.name)}${s.isCustom ? " (Custom)" : ""}</option>`
                  )
                  .join("")}
              </select>
            </div>
            <div class="field">
              <label>Chargen Preset</label>
              <select id="sheet-preset-select" class="select">
                ${
                  presets.length
                    ? presets
                        .map(
                          (p) =>
                            `<option value="${escapeHtml(p.id)}" ${p.id === c.presetId ? "selected" : ""}>${escapeHtml(p.name)}</option>`
                        )
                        .join("")
                    : `<option value="default">Default</option>`
                }
              </select>
            </div>
            <div class="field">
              <label>${escapeHtml(info.casteLabel || "Caste")}</label>
              <select id="sheet-caste-select" class="select">
                <option value="">— None —</option>
                ${Object.keys(castes)
                  .map(
                    (cn) =>
                      `<option value="${escapeHtml(cn)}" ${cn === c.caste ? "selected" : ""}>${escapeHtml(cn)}</option>`
                  )
                  .join("")}
              </select>
            </div>
            ${
              info.supernalType
                ? (() => {
                    const supLabel = info.supernalLabel || "Supernal Ability";
                    const supShort = supLabel === "Primordial Ability" ? "Primordial" : supLabel.replace(/\s+Ability$/i, "");
                    const isAzimuthPrim = supLabel === "Primordial Ability" && c.caste === "Azimuth";
                    const casteOpts = c.caste && Array.isArray(castes[c.caste]) ? castes[c.caste] : [];
                    const supList = isAzimuthPrim && !casteOpts.includes("Martial Arts")
                      ? [...casteOpts, "Martial Arts"]
                      : casteOpts;
                    const supHint = isAzimuthPrim
                      ? "Azimuth Caste Abilities (+ Martial Arts)"
                      : supList.length
                      ? `${c.caste} Caste Abilities`
                      : supLabel;
                    return `<div class="field">
                      <label title="${escapeHtml(supHint)}">${escapeHtml(supLabel)}</label>
                      <select id="sheet-supernal-select" class="select" title="${escapeHtml(supHint)}">
                        <option value="">— Choose ${escapeHtml(supShort)} —</option>
                        ${STANDARD_ABILITIES.map((ab) => {
                          const isRec = supList.includes(ab);
                          return `<option value="${escapeHtml(ab)}" ${ab === c.supernalAbility ? "selected" : ""}>${escapeHtml(ab)}${isRec && supList.length ? " ★" : ""}</option>`;
                        }).join("")}
                      </select>
                    </div>`;
                  })()
                : ""
            }
            <div class="field field-compact">
              <label>Essence</label>
              <div class="stepper">
                <button class="btn btn-sm" data-step="essence" data-delta="-1">−</button>
                <span class="stepper-val" id="val-essence">${c.essence}</span>
                <button class="btn btn-sm" data-step="essence" data-delta="1">+</button>
              </div>
            </div>
            <div class="field field-compact">
              <label>Willpower</label>
              <div class="stepper">
                <button class="btn btn-sm" data-step="willpower" data-delta="-1">−</button>
                <span class="stepper-val" id="val-willpower">${c.willpower}</span>
                <button class="btn btn-sm" data-step="willpower" data-delta="1">+</button>
              </div>
            </div>
          </div>

          <!-- Quick Derived Readout -->
          <div id="derived-strip" class="derived-strip">
            ${this.renderDerivedStripInner(derived)}
          </div>
        </div>
      `,

      theme: `
        <details class="card sheet-section theme-customizer" id="theme-customizer-panel">
          <summary>
            <div style="display:flex; align-items:center; gap:0.5rem; flex-wrap:wrap;">
              <strong class="gold-text">🎨 Theme &amp; Colors</strong>
              <span class="entry-group-pill">${escapeHtml(getResolvedTheme(c).themeLabel)}</span>
              ${getResolvedTheme(c).hasOverrides ? `<span class="keyword-pill">Custom Override Active</span>` : ""}
            </div>
            <span class="muted small">Click to customize colors</span>
          </summary>
          <div class="theme-customizer-body">
            <div class="theme-grid">
              ${THEME_FIELDS.map(({ key, label }) => {
                const val = getResolvedTheme(c).theme[key] || "#000000";
                return `
                  <div class="theme-field">
                    <label for="theme-hex-${key}">${escapeHtml(label)}</label>
                    <div class="theme-swatch-row">
                      <input type="color" class="theme-color-picker" data-theme-color="${key}" value="${escapeHtml(val)}" aria-label="${escapeHtml(label)} color picker" />
                      <input type="text" id="theme-hex-${key}" class="input input-sm theme-hex-input" data-theme-hex="${key}" value="${escapeHtml(val)}" maxlength="7" placeholder="#rrggbb" />
                    </div>
                  </div>
                `;
              }).join("")}
            </div>
            <div style="margin-top:0.85rem; display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:0.5rem;">
              <span class="muted small">Overrides are saved per character and included in JSON exports.</span>
              <button type="button" id="btn-reset-theme" class="btn btn-secondary btn-sm">Reset to Splat Theme</button>
            </div>
          </div>
        </details>
      `,

      attributes: `
        <div class="card sheet-section">
          <div class="card-title-row">
            <h2>Attributes</h2>
            <span class="muted small">
              ${
                info.charmType === "attribute"
                  ? "Click C / F to toggle Caste / Favored Attributes (freeform)"
                  : "Primary / Secondary / Tertiary automatically track your highest-spent groups"
              }
            </span>
          </div>
          <div class="attr-columns">
            ${Object.entries(ATTRIBUTE_GROUPS)
              .map(([groupName, attrs]) => {
                const spent = attrs.reduce((s, a) => s + Math.max(0, (c.attributes[a] || 1) - 1), 0);
                return `
                  <div class="attr-group-box">
                    <div class="attr-group-header">
                      <strong>${groupName}</strong>
                      <span class="muted small" data-attr-group-spent="${groupName}">+${spent} dots</span>
                    </div>
                    ${attrs.map((a) => this.renderTraitRow("attribute", a, c.attributes[a] || 1, c.attributeTags[a] || "", info.charmType === "attribute", 1, 5)).join("")}
                  </div>
                `;
              })
              .join("")}
          </div>
        </div>
      `,

      abilities: `
        <div class="card sheet-section">
          <div class="card-title-row">
            <h2>Abilities</h2>
            <div class="ability-legend muted small">
              <span><strong>C</strong> = ${escapeHtml(info.casteLabel || "Caste")}</span> ·
              <span><strong>F</strong> = Favored</span>
              ${info.supernalType ? ` · <span class="supernal-legend">★ = ${escapeHtml((info.supernalLabel || "Supernal").replace(/\s+Ability$/i, ""))}</span>` : ""}
            </div>
          </div>
          <div class="abilities-grid">
            ${STANDARD_ABILITIES.map((ab) => {
              const isCasteOption = c.caste && (castes[c.caste] || []).includes(ab);
              const isSupernal = info.supernalType && c.supernalAbility === ab;
              return this.renderTraitRow(
                "ability",
                ab,
                c.abilities[ab] || 0,
                c.abilityTags[ab] || "",
                info.charmType !== "attribute",
                0,
                5,
                isCasteOption,
                isSupernal
              );
            }).join("")}
          </div>

          <!-- Custom / Sub-Abilities (Crafts, Martial Arts Styles, etc.) -->
          <div class="sub-section">
            <div class="card-title-row">
              <h3>Sub-Abilities (Craft Specialties, Martial Arts Styles, etc.)</h3>
              <button id="btn-add-custom-ability" class="btn btn-secondary btn-sm">+ Add Sub-Ability</button>
            </div>
            <div id="custom-abilities-list" class="mini-list">
              ${this.renderCustomAbilitiesList()}
            </div>
          </div>
        </div>
      `,

      meritsRow: `
        <div class="sheet-three-col">
          <div class="card sheet-section msi-card" data-msi-card="merits">
            <div class="card-title-row">
              <h2>Merits (<span data-msi-count="merits">${c.merits.length}</span>)</h2>
              <button id="btn-add-merit" class="btn btn-secondary btn-sm">+ Add Merit</button>
            </div>
            <div data-msi-toolbar="merits">${this.renderMsiToolbar("merits")}</div>
            <div id="merits-list" class="mini-list">
              ${this.renderMeritsList()}
            </div>
            <div data-msi-pager="merits">${this.renderMsiPager("merits")}</div>
          </div>

          <div class="card sheet-section msi-card" data-msi-card="specialties">
            <div class="card-title-row">
              <h2>Specialties (<span data-msi-count="specialties">${c.specialties.length}</span>)</h2>
              <button id="btn-add-specialty" class="btn btn-secondary btn-sm">+ Add Specialty</button>
            </div>
            <div data-msi-toolbar="specialties">${this.renderMsiToolbar("specialties")}</div>
            <div id="specialties-list" class="mini-list">
              ${this.renderSpecialtiesList()}
            </div>
            <div data-msi-pager="specialties">${this.renderMsiPager("specialties")}</div>
          </div>

          <div class="card sheet-section msi-card" data-msi-card="intimacies">
            <div class="card-title-row">
              <h2>Intimacies (<span data-msi-count="intimacies">${c.intimacies.length}</span>)</h2>
              <button id="btn-add-intimacy" class="btn btn-secondary btn-sm">+ Add Intimacy</button>
            </div>
            <div data-msi-toolbar="intimacies">${this.renderMsiToolbar("intimacies")}</div>
            <div id="intimacies-list" class="mini-list">
              ${this.renderIntimaciesList()}
            </div>
            <div data-msi-pager="intimacies">${this.renderMsiPager("intimacies")}</div>
          </div>
        </div>
      `,

      charms: `
        <div class="card sheet-section" id="sheet-charms-section">
          <div class="card-title-row">
            <h2>Charms, Spells &amp; Evocations (<span id="sheet-charm-count">${c.charms.length}</span>)</h2>
            <div style="display:flex; gap:0.45rem; flex-wrap:wrap;">
              <button id="btn-open-picker" class="btn btn-primary btn-sm">+ Pick from Database</button>
              <button id="btn-add-custom-charm" class="btn btn-secondary btn-sm">+ Add Ad-Hoc Entry</button>
            </div>
          </div>
          <div id="free-excellencies-strip">${this.renderFreeExcellenciesStripInner()}</div>
          <div id="charm-list-toolbar">${this.renderCharmListToolbar()}</div>
          <div id="sheet-charms-list" class="entry-list">
            ${this.renderSheetCharmsList()}
          </div>
          <div id="charm-pagination-bottom">${this.renderCharmPaginationBar()}</div>
        </div>
      `,

      xp: `
        <div class="card sheet-section">
          <div class="card-title-row">
            <h2>Experience &amp; Advancement</h2>
            <div style="display:flex; gap:0.4rem; flex-wrap:wrap;">
              <button type="button" id="btn-xp-earn" class="btn btn-primary btn-sm">+ Earn XP</button>
              <button type="button" id="btn-xp-spend" class="btn btn-secondary btn-sm">− Spend XP</button>
            </div>
          </div>
          ${this.renderXpSectionInner()}
        </div>
      `,

      equipment: `
        <div class="card sheet-section">
          <div class="card-title-row">
            <h2>Equipment — Weapons &amp; Armor</h2>
            <span class="muted small">Mark one Weapon and one Armor as <strong>Primary</strong> to sync with Combat &amp; Motes (hot-swappable anytime).</span>
          </div>

          <div class="equip-grid">
            <!-- Weapons -->
            <div class="equip-panel">
              <div class="card-title-row">
                <h3>Weapons</h3>
                <button type="button" id="btn-add-weapon" class="btn btn-secondary btn-sm">+ Add Weapon</button>
              </div>
              <div id="weapons-list" class="mini-list">
                ${this.renderWeaponsList()}
              </div>
            </div>

            <!-- Armor -->
            <div class="equip-panel">
              <div class="card-title-row">
                <h3>Armor</h3>
                <button type="button" id="btn-add-armor" class="btn btn-secondary btn-sm">+ Add Armor</button>
              </div>
              <div id="armors-list" class="mini-list">
                ${this.renderArmorsList()}
              </div>
            </div>
          </div>

          <div class="field" style="margin-top:0.85rem;">
            <label for="sheet-equip-notes">Other Gear &amp; Possessions</label>
            <textarea id="sheet-equip-notes" class="input notes-area" data-field="equipmentNotes" rows="2" placeholder="Hearthstones, mundane supplies, mounts, artifacts without combat stats...">${escapeHtml(c.equipmentNotes || "")}</textarea>
          </div>
        </div>
      `,

      details: `
        <div class="card sheet-section">
          <h2>Character Details &amp; Backstory</h2>
          <div class="details-grid">
            <div class="field">
              <label for="sheet-anima-power">Anima Power</label>
              <textarea id="sheet-anima-power" class="input notes-area" data-field="animaPower" rows="3" placeholder="Caste / Aspect anima effects, passive &amp; active powers...">${escapeHtml(c.animaPower || "")}</textarea>
            </div>
            <div class="field">
              <label for="sheet-limit-trigger">Limit Trigger</label>
              <textarea id="sheet-limit-trigger" class="input notes-area" data-field="limitTrigger" rows="3" placeholder="What triggers Limit / Torment / Great Curse...">${escapeHtml(c.limitTrigger || "")}</textarea>
            </div>
            <div class="field">
              <label for="sheet-appearance">Appearance &amp; Demeanor</label>
              <textarea id="sheet-appearance" class="input notes-area" data-field="appearance" rows="3" placeholder="Physical traits, attire, Caste Mark, Tell, iconic anima imagery...">${escapeHtml(c.appearance || "")}</textarea>
            </div>
            <div class="field">
              <label for="sheet-notes">General Notes</label>
              <textarea id="sheet-notes" class="input notes-area" data-field="notes" rows="3" placeholder="Campaign notes, allies, goals, miscellaneous reminders...">${escapeHtml(c.notes || "")}</textarea>
            </div>
          </div>

          <div class="field" style="margin-top:0.9rem;">
            <label for="sheet-backstory">Backstory</label>
            <textarea id="sheet-backstory" class="input notes-area backstory-area" data-field="backstory" rows="9" placeholder="Full character history, Exaltation story, relationships, and arc...">${escapeHtml(c.backstory || "")}</textarea>
          </div>
        </div>
      `,
    };

    const orderedSectionsHtml = c.sectionOrder
      .map((secId, idx) => {
        const bodyHtml = sectionHtmlMap[secId] || "";
        const label = sectionLabels[secId] || secId;
        return `
          <div class="sheet-section-shell" data-section-id="${escapeHtml(secId)}">
            <div class="section-move-bar">
              <button
                type="button"
                class="section-drag-handle"
                data-section-drag="${escapeHtml(secId)}"
                title="Drag to reorder section"
                aria-label="Drag ${escapeHtml(label)} to reorder"
              >
                <span class="drag-grip" aria-hidden="true">⋮⋮</span>
                <span class="section-move-label">${escapeHtml(label)}</span>
              </button>
              <div class="section-move-btns">
                <button type="button" class="btn btn-secondary btn-sm section-move-btn" data-section-move="${escapeHtml(secId)}" data-dir="-1" ${idx === 0 ? "disabled" : ""} title="Move section up" aria-label="Move ${escapeHtml(label)} up">↑</button>
                <button type="button" class="btn btn-secondary btn-sm section-move-btn" data-section-move="${escapeHtml(secId)}" data-dir="1" ${idx === c.sectionOrder.length - 1 ? "disabled" : ""} title="Move section down" aria-label="Move ${escapeHtml(label)} down">↓</button>
              </div>
            </div>
            <div class="section-shell-body">
              ${bodyHtml}
            </div>
          </div>
        `;
      })
      .join("");

    this.root.innerHTML = `
      <!-- Character Toolbar -->
      <div class="sheet-topbar card">
        <div class="sheet-char-switcher">
          <label class="small muted" for="char-select">Character:</label>
          <select id="char-select" class="select">
            ${this.characters
              .map(
                (ch) =>
                  `<option value="${escapeHtml(ch.id)}" ${ch.id === c.id ? "selected" : ""}>${escapeHtml(ch.name || "Unnamed")} (${escapeHtml(ch.splatName || ch.splatId)})</option>`
              )
              .join("")}
          </select>
          <button id="btn-new-char" class="btn btn-primary btn-sm">+ New</button>
          <button id="btn-toggle-reorder-mode" type="button" class="btn ${this.compactReorderMode ? "btn-primary" : "btn-secondary"} btn-sm" title="Collapse sections to compact bars for quick drag-and-drop rearranging">
            ${this.compactReorderMode ? "✓ Done Rearranging" : "↕ Rearrange"}
          </button>
          <button id="btn-reset-layout" type="button" class="btn btn-secondary btn-sm ${hasCustomOrder || this.compactReorderMode ? "" : "hidden"}" title="Restore default section order">
            Reset Layout
          </button>
          <button id="btn-print-char" class="btn btn-secondary btn-sm">🖨 Print / PDF</button>
          <button id="btn-export-char" class="btn btn-secondary btn-sm">Export JSON</button>
          <button id="btn-import-char" class="btn btn-secondary btn-sm">Import JSON</button>
          <input type="file" id="char-import-input" accept=".json,application/json" hidden />
          <button id="btn-delete-char" class="btn btn-danger btn-sm">Delete</button>
        </div>
        <span id="sheet-save-status" class="muted small">Saved locally</span>
      </div>

      <!-- Sticky Freeform Chargen Budget Bar -->
      <div id="chargen-budget-bar" class="budget-bar">
        ${this.renderBudgetBarInner(budget)}
      </div>

      <!-- Compact Rearrange Mode Hint Banner -->
      <div id="rearrange-banner" class="rearrange-banner ${this.compactReorderMode ? "" : "hidden"}">
        <span><strong>Rearrange Mode:</strong> Drag any block by <code>⋮⋮</code> or tap <strong>↑ / ↓</strong>. Your layout saves automatically with this character and exports with JSON.</span>
        <button type="button" id="btn-rearrange-done" class="btn btn-primary btn-sm">Done</button>
      </div>

      <!-- Movable Character Sheet Sections -->
      <div id="sheet-sections-container" class="sheet-sections-container ${this.compactReorderMode ? "is-rearrange-mode" : ""}">
        ${orderedSectionsHtml}
      </div>

      <!-- Charm Picker Modal -->
      <div id="picker-modal" class="modal hidden" role="dialog" aria-modal="true" aria-labelledby="picker-title">
        <div class="modal-backdrop" data-close-modal></div>
        <div class="modal-dialog card">
          <div class="card-title-row">
            <h2 id="picker-title">Add Charm, Spell, or Evocation</h2>
            <button class="btn btn-secondary btn-sm" data-close-modal>Close ✕</button>
          </div>
          <div class="picker-filters">
            <select id="picker-source-select" class="select"></select>
            <select id="picker-group-select" class="select">
              <option value="ALL">All Groups</option>
            </select>
            <select id="picker-essence-select" class="select">
              <option value="ALL">Any Essence</option>
              <option value="1">Essence 1</option>
              <option value="2">Essence 2</option>
              <option value="3">Essence 3</option>
              <option value="4">Essence 4</option>
              <option value="5">Essence 5+</option>
            </select>
            <input type="search" id="picker-search" class="input" placeholder="Search name, keyword, or text..." />
          </div>
          <div id="picker-count" class="muted small" style="margin-bottom:0.5rem;"></div>
          <div id="picker-results" class="picker-results"></div>
        </div>
      </div>
    `;

    this.bindEvents();
  }

  renderBudgetBarInner(b) {
    const pill = (label, spent, target, extra = "") => {
      let cls = "budget-pill";
      if (target > 0) {
        if (spent === target) cls += " ok";
        else if (spent > target) cls += " over";
      }
      return `<div class="${cls}">
        <span class="bp-label">${label}</span>
        <span class="bp-val">${spent} / ${target}${extra}</span>
      </div>`;
    };

    const attrText = b.attributes
      .map((a) => `${a.groupName.slice(0, 4)} ${a.spent}/${a.target}`)
      .join(" · ");
    const attrOver = b.attributes.some((a) => a.over > 0);
    const attrExact = b.attributes.every((a) => a.spent === a.target);

    return `
      <div class="budget-preset-tag">
        <strong>${escapeHtml(b.presetName)}</strong>
        <span class="muted small">Freeform Tracker</span>
      </div>
      <div class="budget-pills">
        <div class="budget-pill ${attrOver ? "over" : attrExact ? "ok" : ""}">
          <span class="bp-label">Attributes (P/S/T)</span>
          <span class="bp-val">${attrText}</span>
        </div>
        ${pill("Abilities", b.abilities.spent, b.abilities.target)}
        ${pill(b.isAttrSplat ? "Caste Attr" : "Caste", b.caste.spent, b.caste.target)}
        ${pill(b.isAttrSplat ? "Fav Attr" : "Favored", b.favored.spent, b.favored.target)}
        ${pill("Merits", b.merits.spent, b.merits.target)}
        ${pill("Specialties", b.specialties.spent, b.specialties.target)}
        ${pill("Charms", b.charms.spent, b.charms.target)}
        ${b.excellencies.target > 0 ? pill("Excellencies", b.excellencies.spent, b.excellencies.target) : ""}
        ${pill("Est. BP", b.bonusPoints.spent, b.bonusPoints.target)}
      </div>
    `;
  }

  renderDerivedStripInner(d) {
    return `
      <div class="derived-item"><span>Personal Motes</span><strong>${d.personalMax}</strong></div>
      <div class="derived-item"><span>Peripheral Motes</span><strong>${d.peripheralMax}</strong></div>
      <div class="derived-item"><span>Parry</span><strong>${d.parry}</strong></div>
      <div class="derived-item"><span>Evasion</span><strong>${d.evasion}</strong></div>
      <div class="derived-item"><span>Resolve</span><strong>${d.resolve}</strong></div>
      <div class="derived-item"><span>Guile</span><strong>${d.guile}</strong></div>
      <div class="derived-item"><span>Nat. Soak</span><strong>${d.naturalSoak}</strong></div>
      <div class="derived-item"><span>Health Levels</span><strong>${d.healthLevels.length}</strong></div>
    `;
  }

  renderTraitRow(kind, name, rating, tag, showCF, minDots, maxDots, isCasteHint = false, isSupernal = false) {
    const dotsHtml = [];
    for (let i = 1; i <= maxDots; i++) {
      const filled = i <= rating;
      dotsHtml.push(
        `<button type="button" class="dot-btn ${filled ? "filled" : ""}" data-dot-kind="${kind}" data-dot-name="${escapeHtml(name)}" data-dot-val="${i}" title="Set ${escapeHtml(name)} to ${i}" aria-label="${escapeHtml(name)} ${i}"></button>`
      );
    }

    const cfHtml = showCF
      ? `<div class="cf-group">
          <button type="button" class="cf-btn ${tag === "caste" ? "active-caste" : ""} ${isCasteHint && tag !== "caste" ? "hint-caste" : ""}" data-tag-kind="${kind}" data-tag-name="${escapeHtml(name)}" data-tag-val="caste" title="Toggle Caste">C</button>
          <button type="button" class="cf-btn ${tag === "favored" ? "active-favored" : ""}" data-tag-kind="${kind}" data-tag-name="${escapeHtml(name)}" data-tag-val="favored" title="Toggle Favored">F</button>
        </div>`
      : "";

    return `
      <div class="trait-row ${isSupernal ? "is-supernal" : ""}">
        <div class="trait-label">
          ${cfHtml}
          <span class="trait-name">${escapeHtml(name)}${isSupernal ? ' <span class="supernal-star" title="${escapeHtml(this.splatData?.exaltTypeInfo?.supernalLabel || "Supernal Ability")}">★</span>' : ""}</span>
        </div>
        <div class="dot-track" data-min="${minDots}">
          ${dotsHtml.join("")}
        </div>
      </div>
    `;
  }

  renderCustomAbilitiesList() {
    const list = this.character.customAbilities || [];
    if (!list.length) {
      return `<div class="muted small">None added (use for Craft disciplines, specific Martial Arts styles, etc.).</div>`;
    }
    return list
      .map((ca) => {
        const dots = [1, 2, 3, 4, 5]
          .map(
            (i) =>
              `<button type="button" class="dot-btn ${i <= ca.rating ? "filled" : ""}" data-ca-dot="${escapeHtml(ca.id)}" data-val="${i}"></button>`
          )
          .join("");
        return `
          <div class="mini-row">
            <div class="cf-group">
              <button type="button" class="cf-btn ${ca.tag === "caste" ? "active-caste" : ""}" data-ca-tag="${escapeHtml(ca.id)}" data-val="caste">C</button>
              <button type="button" class="cf-btn ${ca.tag === "favored" ? "active-favored" : ""}" data-ca-tag="${escapeHtml(ca.id)}" data-val="favored">F</button>
            </div>
            <input type="text" class="input input-sm" data-ca-name="${escapeHtml(ca.id)}" value="${escapeHtml(ca.name)}" placeholder="e.g., Craft (Weaponsmithing)" />
            <div class="dot-track">${dots}</div>
            <button type="button" class="btn btn-danger btn-sm" data-ca-del="${escapeHtml(ca.id)}">✕</button>
          </div>
        `;
      })
      .join("");
  }

  getMsiState(kind) {
    const rawList = this.character?.[kind] || [];
    const sorted = [
      ...rawList.filter((x) => Boolean(x.isFavorite)),
      ...rawList.filter((x) => !x.isFavorite),
    ];
    const total = sorted.length;
    const rawSize = Number(this.character?.listPageSizes?.[kind]);
    const pageSize = Number.isFinite(rawSize) && rawSize >= 1 ? Math.min(100, Math.floor(rawSize)) : 10;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.max(1, Math.min(totalPages, Number(this.msiPage?.[kind]) || 1));
    this.msiPage[kind] = page;
    const startIdx = (page - 1) * pageSize;
    const endIdx = Math.min(total, startIdx + pageSize);
    return {
      total,
      pageSize,
      totalPages,
      page,
      startIdx,
      endIdx,
      pageItems: sorted.slice(startIdx, endIdx),
    };
  }

  renderMsiToolbar(kind) {
    const st = this.getMsiState(kind);
    const labelMap = { merits: "Merits", specialties: "Specialties", intimacies: "Intimacies" };
    const rangeText = st.total > 0 ? `${st.startIdx + 1}–${st.endIdx} of ${st.total}` : "0 items";
    return `
      <div class="msi-toolbar">
        <span class="muted small msi-range-text" data-msi-range="${kind}">${rangeText}</span>
        <div class="msi-toolbar-right">
          <label class="msi-pagesize-wrap muted small">
            <span>Per pg:</span>
            <input
              type="number"
              min="1"
              max="100"
              inputmode="numeric"
              class="input input-sm msi-pagesize-input"
              data-msi-pagesize="${kind}"
              value="${st.pageSize}"
              aria-label="${labelMap[kind]} per page"
            />
          </label>
          <span class="msi-mini-pager" data-msi-mini-pager="${kind}">
            ${
              st.totalPages > 1
                ? `<button type="button" class="btn btn-secondary btn-sm msi-page-btn" data-msi-page-kind="${kind}" data-msi-page="${st.page - 1}" ${st.page <= 1 ? "disabled" : ""} aria-label="Previous ${labelMap[kind]} page">‹</button>
                   <span class="muted small msi-page-num">${st.page}/${st.totalPages}</span>
                   <button type="button" class="btn btn-secondary btn-sm msi-page-btn" data-msi-page-kind="${kind}" data-msi-page="${st.page + 1}" ${st.page >= st.totalPages ? "disabled" : ""} aria-label="Next ${labelMap[kind]} page">›</button>`
                : ""
            }
          </span>
        </div>
      </div>
    `;
  }

  renderMsiPager(kind) {
    const st = this.getMsiState(kind);
    if (st.totalPages <= 1) return "";
    return `
      <div class="msi-bottom-pager">
        <button type="button" class="btn btn-secondary btn-sm" data-msi-page-kind="${kind}" data-msi-page="${st.page - 1}" ${st.page <= 1 ? "disabled" : ""}>‹ Prev</button>
        <span class="muted small">Page ${st.page} / ${st.totalPages}</span>
        <button type="button" class="btn btn-secondary btn-sm" data-msi-page-kind="${kind}" data-msi-page="${st.page + 1}" ${st.page >= st.totalPages ? "disabled" : ""}>Next ›</button>
      </div>
    `;
  }

  refreshMsiCard(kind, { keepPageSizeInput = false, focusItemId = null } = {}) {
    const st = this.getMsiState(kind);
    const countEl = this.root.querySelector(`[data-msi-count="${kind}"]`);
    if (countEl) countEl.textContent = String(st.total);

    if (keepPageSizeInput) {
      const rangeEl = this.root.querySelector(`[data-msi-range="${kind}"]`);
      if (rangeEl) rangeEl.textContent = st.total > 0 ? `${st.startIdx + 1}–${st.endIdx} of ${st.total}` : "0 items";
      const miniPagerEl = this.root.querySelector(`[data-msi-mini-pager="${kind}"]`);
      if (miniPagerEl) {
        const labelMap = { merits: "Merits", specialties: "Specialties", intimacies: "Intimacies" };
        miniPagerEl.innerHTML =
          st.totalPages > 1
            ? `<button type="button" class="btn btn-secondary btn-sm msi-page-btn" data-msi-page-kind="${kind}" data-msi-page="${st.page - 1}" ${st.page <= 1 ? "disabled" : ""} aria-label="Previous ${labelMap[kind]} page">‹</button>
               <span class="muted small msi-page-num">${st.page}/${st.totalPages}</span>
               <button type="button" class="btn btn-secondary btn-sm msi-page-btn" data-msi-page-kind="${kind}" data-msi-page="${st.page + 1}" ${st.page >= st.totalPages ? "disabled" : ""} aria-label="Next ${labelMap[kind]} page">›</button>`
            : "";
      }
    } else {
      const toolbarEl = this.root.querySelector(`[data-msi-toolbar="${kind}"]`);
      if (toolbarEl) toolbarEl.innerHTML = this.renderMsiToolbar(kind);
    }

    const listIdMap = { merits: "#merits-list", specialties: "#specialties-list", intimacies: "#intimacies-list" };
    const listEl = this.root.querySelector(listIdMap[kind]);
    if (listEl) {
      if (kind === "merits") listEl.innerHTML = this.renderMeritsList();
      else if (kind === "specialties") listEl.innerHTML = this.renderSpecialtiesList();
      else if (kind === "intimacies") listEl.innerHTML = this.renderIntimaciesList();
    }

    const pagerEl = this.root.querySelector(`[data-msi-pager="${kind}"]`);
    if (pagerEl) pagerEl.innerHTML = this.renderMsiPager(kind);

    this.bindMsiCardEvents(kind, { bindPageSize: !keepPageSizeInput });

    if (focusItemId) {
      const selMap = {
        merits: `[data-merit-name="${focusItemId}"]`,
        specialties: `[data-spec-name="${focusItemId}"]`,
        intimacies: `[data-int-text="${focusItemId}"]`,
      };
      const inputEl = this.root.querySelector(selMap[kind]);
      if (inputEl) {
        inputEl.focus();
        inputEl.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
    }
  }

  renderMeritsList() {
    const st = this.getMsiState("merits");
    if (!st.total) return `<div class="muted small">No Merits added yet.</div>`;
    return st.pageItems
      .map((m) => {
        const dots = [1, 2, 3, 4, 5]
          .map(
            (i) =>
              `<button type="button" class="dot-btn ${i <= m.rating ? "filled" : ""}" data-merit-dot="${escapeHtml(m.id)}" data-val="${i}"></button>`
          )
          .join("");
        return `
          <div class="mini-row mini-row-stack ${m.isFavorite ? "is-favorited" : ""}">
            <div class="mini-row-top">
              <button type="button" class="btn btn-sm fav-btn mini-icon-btn ${m.isFavorite ? "is-fav" : ""}" data-msi-fav="merits" data-item-id="${escapeHtml(m.id)}" title="${m.isFavorite ? "Unstar (remove from top)" : "Star to show first"}" aria-pressed="${m.isFavorite ? "true" : "false"}">${m.isFavorite ? "★" : "☆"}</button>
              <input type="text" class="input input-sm" data-merit-name="${escapeHtml(m.id)}" value="${escapeHtml(m.name)}" placeholder="Merit name (e.g., Artifact)" />
              <div class="dot-track">${dots}</div>
              <button type="button" class="btn btn-danger btn-sm mini-icon-btn" data-merit-del="${escapeHtml(m.id)}" aria-label="Remove merit">✕</button>
            </div>
            <input type="text" class="input input-sm" data-merit-notes="${escapeHtml(m.id)}" value="${escapeHtml(m.notes || "")}" placeholder="Details / notes (optional)" />
          </div>
        `;
      })
      .join("");
  }

  renderSpecialtiesList() {
    const st = this.getMsiState("specialties");
    if (!st.total) return `<div class="muted small">No Specialties added yet.</div>`;
    return st.pageItems
      .map(
        (sp) => `
        <div class="mini-row specialty-row ${sp.isFavorite ? "is-favorited" : ""}">
          <button type="button" class="btn btn-sm fav-btn mini-icon-btn ${sp.isFavorite ? "is-fav" : ""}" data-msi-fav="specialties" data-item-id="${escapeHtml(sp.id)}" title="${sp.isFavorite ? "Unstar (remove from top)" : "Star to show first"}" aria-pressed="${sp.isFavorite ? "true" : "false"}">${sp.isFavorite ? "★" : "☆"}</button>
          <select class="select input-sm specialty-ability-sel" data-spec-ability="${escapeHtml(sp.id)}">
            ${STANDARD_ABILITIES.map(
              (ab) => `<option value="${escapeHtml(ab)}" ${ab === sp.ability ? "selected" : ""}>${escapeHtml(ab)}</option>`
            ).join("")}
          </select>
          <input type="text" class="input input-sm" data-spec-name="${escapeHtml(sp.id)}" value="${escapeHtml(sp.name)}" placeholder="Specialty (e.g., Daiklaves)" />
          <button type="button" class="btn btn-danger btn-sm mini-icon-btn" data-spec-del="${escapeHtml(sp.id)}" aria-label="Remove specialty">✕</button>
        </div>
      `
      )
      .join("");
  }

  renderIntimaciesList() {
    const st = this.getMsiState("intimacies");
    if (!st.total) return `<div class="muted small">No Intimacies added yet.</div>`;
    return st.pageItems
      .map(
        (it) => `
        <div class="mini-row mini-row-stack ${it.isFavorite ? "is-favorited" : ""}">
          <div class="mini-row-top">
            <button type="button" class="btn btn-sm fav-btn mini-icon-btn ${it.isFavorite ? "is-fav" : ""}" data-msi-fav="intimacies" data-item-id="${escapeHtml(it.id)}" title="${it.isFavorite ? "Unstar (remove from top)" : "Star to show first"}" aria-pressed="${it.isFavorite ? "true" : "false"}">${it.isFavorite ? "★" : "☆"}</button>
            <select class="select input-sm" data-int-intensity="${escapeHtml(it.id)}">
              ${["Defining", "Major", "Minor"]
                .map((lvl) => `<option value="${lvl}" ${lvl === it.intensity ? "selected" : ""}>${lvl}</option>`)
                .join("")}
            </select>
            <select class="select input-sm" data-int-type="${escapeHtml(it.id)}">
              ${["Tie", "Principle"]
                .map((t) => `<option value="${t}" ${t === it.type ? "selected" : ""}>${t}</option>`)
                .join("")}
            </select>
            <button type="button" class="btn btn-danger btn-sm mini-icon-btn" data-int-del="${escapeHtml(it.id)}" aria-label="Remove intimacy">✕</button>
          </div>
          <input type="text" class="input input-sm" data-int-text="${escapeHtml(it.id)}" value="${escapeHtml(it.text)}" placeholder="e.g., My Circle (Fierce Loyalty)" />
        </div>
      `
      )
      .join("");
  }

  renderWeaponsList() {
    const list = this.character.weapons || [];
    if (!list.length) {
      return `<div class="muted small">No weapons added yet. Click <strong>+ Add Weapon</strong> to track attacks &amp; hot-swap in combat.</div>`;
    }
    return list
      .map((w) => {
        const ranged = isRangedWeapon(w);
        const rangeAcc = ranged ? normalizeRangeAcc(w.rangeAcc, w.ability) : null;
        const abilityOptions = WEAPON_ABILITIES.map(
          ({ value, label }) =>
            `<option value="${escapeHtml(value)}" ${value === w.ability ? "selected" : ""}>${escapeHtml(label)}</option>`
        ).join("");
        const hasKnownAbility = WEAPON_ABILITIES.some((a) => a.value === w.ability);
        const extraAbilityOpt =
          !hasKnownAbility && w.ability
            ? `<option value="${escapeHtml(w.ability)}" selected>${escapeHtml(w.ability)}</option>`
            : "";

        const statsBlock = ranged
          ? `
          <div class="equip-ranged-presets">
            <select class="select input-sm equip-preset-sel" data-wpn-weight-preset="${escapeHtml(w.id)}" aria-label="Apply weapon category damage and overwhelming">
              <option value="">Category Preset…</option>
              ${Object.entries(RANGED_WEIGHT_PROFILES)
                .map(([key, p]) => `<option value="${escapeHtml(key)}">${escapeHtml(p.label)}</option>`)
                .join("")}
            </select>
            <select class="select input-sm equip-preset-sel" data-wpn-range-preset="${escapeHtml(w.id)}" aria-label="Apply ranged accuracy preset">
              <option value="">Range Table Preset…</option>
              ${Object.entries(RANGED_ACCURACY_PRESETS)
                .map(([key, p]) => `<option value="${escapeHtml(key)}">${escapeHtml(p.label)}</option>`)
                .join("")}
            </select>
          </div>
          <div class="equip-stats-row equip-stats-2">
            <label class="equip-stat-field"><span>Damage (+)</span><input type="number" inputmode="numeric" class="input input-sm" data-wpn-num="${escapeHtml(w.id)}" data-prop="damage" value="${w.damage}" min="0" /></label>
            <label class="equip-stat-field"><span>Overwhelming</span><input type="number" inputmode="numeric" class="input input-sm" data-wpn-num="${escapeHtml(w.id)}" data-prop="overwhelming" value="${w.overwhelming}" min="1" /></label>
          </div>
          <div class="equip-range-box">
            <div class="equip-range-header">
              <span>Ranged Accuracy by Range</span>
              <span class="equip-range-hint">* Extreme requires Charms/magic · blank = N/A</span>
            </div>
            <div class="equip-range-grid">
              ${RANGE_BANDS.map(({ key, label }) => {
                const v = rangeAcc[key];
                const valAttr = v === null || v === undefined ? "" : String(v);
                return `
                  <label class="equip-range-cell">
                    <span>${escapeHtml(label)}</span>
                    <input type="number" step="1" class="input input-sm" data-wpn-range="${escapeHtml(w.id)}" data-range-key="${escapeHtml(key)}" value="${escapeHtml(valAttr)}" placeholder="—" aria-label="${escapeHtml(label)} accuracy" />
                  </label>
                `;
              }).join("")}
            </div>
          </div>`
          : `
          <div class="equip-stats-row">
            <label class="equip-stat-field"><span>Acc</span><input type="number" step="1" class="input input-sm" data-wpn-num="${escapeHtml(w.id)}" data-prop="accuracy" value="${w.accuracy}" /></label>
            <label class="equip-stat-field"><span>Dmg</span><input type="number" inputmode="numeric" class="input input-sm" data-wpn-num="${escapeHtml(w.id)}" data-prop="damage" value="${w.damage}" /></label>
            <label class="equip-stat-field"><span>Def</span><input type="number" step="1" class="input input-sm" data-wpn-num="${escapeHtml(w.id)}" data-prop="defense" value="${w.defense}" /></label>
            <label class="equip-stat-field"><span>Ovw</span><input type="number" inputmode="numeric" class="input input-sm" data-wpn-num="${escapeHtml(w.id)}" data-prop="overwhelming" value="${w.overwhelming}" min="1" /></label>
          </div>`;

        return `
        <div class="equip-card equip-card-weapon ${ranged ? "is-ranged" : ""} ${w.isPrimary ? "is-primary" : ""}" data-equip-card="${escapeHtml(w.id)}">
          <div class="equip-card-top">
            <button type="button" class="btn btn-sm fav-btn equip-primary-btn ${w.isPrimary ? "is-fav" : ""}" data-wpn-primary="${escapeHtml(w.id)}" title="Set as Primary Weapon (syncs with Combat)">
              ${w.isPrimary ? "★ Primary" : "☆ Primary"}
            </button>
            <input type="text" class="input input-sm equip-name-input" data-wpn-str="${escapeHtml(w.id)}" data-prop="name" value="${escapeHtml(w.name)}" placeholder="${ranged ? "Weapon name (e.g., Chakram, Powerbow)" : "Weapon name (e.g., Orichalcum Daiklave)"}" aria-label="Weapon name" />
            <select class="select input-sm equip-ability-sel" data-wpn-str="${escapeHtml(w.id)}" data-prop="ability" title="Attack Ability" aria-label="Attack Ability">
              ${abilityOptions}${extraAbilityOpt}
            </select>
            <button type="button" class="btn btn-danger btn-sm equip-del-btn" data-wpn-del="${escapeHtml(w.id)}" aria-label="Remove weapon">✕</button>
          </div>
          ${statsBlock}
          <input type="text" class="input input-sm equip-tags-input" data-wpn-str="${escapeHtml(w.id)}" data-prop="tags" value="${escapeHtml(w.tags || "")}" placeholder="${ranged ? "Tags / notes (e.g., Lethal, Cutting, Medium range, Concealable)" : "Tags / notes (e.g., Artifact, Lethal, Balanced, Attune 5m)"}" aria-label="Weapon tags and notes" />
        </div>
      `;
      })
      .join("");
  }

  renderArmorsList() {
    const list = this.character.armors || [];
    if (!list.length) {
      return `<div class="muted small">No armor added yet. Click <strong>+ Add Armor</strong> to track Soak, Hardness &amp; Mobility Penalty.</div>`;
    }
    return list
      .map(
        (a) => `
        <div class="equip-card equip-card-armor ${a.isPrimary ? "is-primary" : ""}" data-equip-card="${escapeHtml(a.id)}">
          <div class="equip-card-top">
            <button type="button" class="btn btn-sm fav-btn equip-primary-btn ${a.isPrimary ? "is-fav" : ""}" data-arm-primary="${escapeHtml(a.id)}" title="Set as Primary Armor (syncs with Combat)">
              ${a.isPrimary ? "★ Primary" : "☆ Primary"}
            </button>
            <input type="text" class="input input-sm equip-name-input" data-arm-str="${escapeHtml(a.id)}" data-prop="name" value="${escapeHtml(a.name)}" placeholder="Armor name (e.g., Reinforced Buff Jacket)" aria-label="Armor name" />
            <button type="button" class="btn btn-danger btn-sm equip-del-btn" data-arm-del="${escapeHtml(a.id)}" aria-label="Remove armor">✕</button>
          </div>
          <div class="equip-stats-row equip-stats-3">
            <label class="equip-stat-field"><span>Soak</span><input type="number" inputmode="numeric" class="input input-sm" data-arm-num="${escapeHtml(a.id)}" data-prop="soak" value="${a.soak}" min="0" /></label>
            <label class="equip-stat-field"><span>Hardness</span><input type="number" inputmode="numeric" class="input input-sm" data-arm-num="${escapeHtml(a.id)}" data-prop="hardness" value="${a.hardness}" min="0" /></label>
            <label class="equip-stat-field"><span>Mobility</span><input type="number" inputmode="numeric" class="input input-sm" data-arm-num="${escapeHtml(a.id)}" data-prop="mobility" value="${a.mobility}" min="0" /></label>
          </div>
          <input type="text" class="input input-sm equip-tags-input" data-arm-str="${escapeHtml(a.id)}" data-prop="tags" value="${escapeHtml(a.tags || "")}" placeholder="Tags / notes (e.g., Medium, Artifact, Silent, Attune 4m)" aria-label="Armor tags and notes" />
        </div>
      `
      )
      .join("");
  }

  renderXpSectionInner() {
    const xp = computeXpSummary(this.character);
    const splatLabel = `${this.character.splatName || "Splat"} XP`;
    const costs = this.splatData?.exaltTypeInfo?.experienceCosts || {};
    const costPairs = [
      ["Fav. Charm", costs.favoredCharm],
      ["Non-Fav. Charm", costs.nonFavoredCharm],
      ["MA (Fav/Non)", costs.maFavored && costs.maNonFavored ? `${costs.maFavored}/${costs.maNonFavored}` : null],
      ["Spell (Fav/Non)", costs.spellFavored && costs.spellNonFavored ? `${costs.spellFavored}/${costs.spellNonFavored}` : null],
      ["Evocation", costs.evocation],
      [costs.smaFavored ? "SMA (Fav/Non)" : "SMA", costs.smaFavored && costs.sma ? `${costs.smaFavored}/${costs.sma}` : costs.sma],
    ].filter(([, v]) => v !== null && v !== undefined);

    const log = this.character.xpLog || [];

    return `
      <div class="xp-summary-grid">
        <div class="derived-item">
          <span>Standard XP (Avail / Total)</span>
          <strong>${xp.regular.available} <span class="muted small">/ ${xp.regular.earned}</span></strong>
        </div>
        <div class="derived-item">
          <span>${escapeHtml(splatLabel)} (Avail / Total)</span>
          <strong>${xp.splat.available} <span class="muted small">/ ${xp.splat.earned}</span></strong>
        </div>
        <div class="derived-item">
          <span>Total Spent</span>
          <strong>${xp.regular.spent + xp.splat.spent}</strong>
        </div>
      </div>
      ${
        costPairs.length
          ? `<div class="xp-costs-strip muted small">
              <strong>${escapeHtml(this.character.splatName || "Splat")} XP Costs:</strong>
              ${costPairs.map(([k, v]) => `<span>${escapeHtml(k)}: <code>${escapeHtml(v)}</code></span>`).join(" · ")}
            </div>`
          : ""
      }
      <div id="xp-log-list" class="mini-list" style="margin-top:0.65rem;">
        ${
          log.length === 0
            ? `<div class="muted small">No XP logged yet. Use <strong>+ Earn XP</strong> or <strong>− Spend XP</strong> above to track session awards and advancement purchases.</div>`
            : log
                .map(
                  (e) => `
              <div class="xp-log-row">
                <div>
                  <span class="xp-delta ${e.kind === "spend" ? "spend" : "earn"}">${e.kind === "spend" ? "−" : "+"}${e.amount} ${e.pool === "splat" ? escapeHtml(splatLabel) : "XP"}</span>
                  <strong>${escapeHtml(e.note || (e.kind === "spend" ? "Advancement" : "Session Award"))}</strong>
                  <span class="muted small">· ${escapeHtml(e.date || "")}</span>
                </div>
                <button type="button" class="btn btn-danger btn-sm" data-xp-del="${escapeHtml(e.id)}">✕</button>
              </div>`
                )
                .join("")
        }
      </div>
    `;
  }

  getCharmPagination() {
    const list = this.character?.charms || [];
    const total = list.length;
    const pageSize = CHARM_PAGE_SIZES.includes(this.charmPageSize) ? this.charmPageSize : 10;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.max(1, Math.min(totalPages, this.charmPage));
    this.charmPage = page;
    const startIdx = (page - 1) * pageSize;
    const endIdx = Math.min(total, startIdx + pageSize);
    return {
      list,
      total,
      pageSize,
      totalPages,
      page,
      startIdx,
      endIdx,
      pageItems: list.slice(startIdx, endIdx),
    };
  }

  isAltExpanded(altKey, isOwned) {
    if (this.toggledAltStates.has(altKey)) {
      return Boolean(this.toggledAltStates.get(altKey));
    }
    return Boolean(isOwned);
  }

  renderCharmListToolbar() {
    const pg = this.getCharmPagination();
    if (!pg.total) return "";

    const allExpanded = pg.list.every((ch) => this.expandedCharms.has(ch.uid));
    return `
      <div class="charm-list-toolbar">
        <div class="charm-toolbar-group">
          <button type="button" id="btn-toggle-all-charms" class="btn btn-secondary btn-sm">
            ${allExpanded ? "Collapse All" : "Expand All"}
          </button>
          <span class="muted small charm-range-label">
            Showing ${pg.startIdx + 1}–${pg.endIdx} of ${pg.total}
          </span>
        </div>
        <div class="charm-toolbar-group">
          <label class="muted small" for="charm-page-size">Per page:</label>
          <select id="charm-page-size" class="select input-sm charm-page-size-select" aria-label="Charms per page">
            ${CHARM_PAGE_SIZES.map(
              (size) => `<option value="${size}" ${size === pg.pageSize ? "selected" : ""}>${size}</option>`
            ).join("")}
          </select>
          ${
            pg.totalPages > 1
              ? `<div class="charm-mini-pager">
                  <button type="button" class="btn btn-secondary btn-sm" data-charm-page="${pg.page - 1}" ${pg.page <= 1 ? "disabled" : ""} aria-label="Previous page">‹</button>
                  <span class="muted small charm-page-indicator">Page ${pg.page} / ${pg.totalPages}</span>
                  <button type="button" class="btn btn-secondary btn-sm" data-charm-page="${pg.page + 1}" ${pg.page >= pg.totalPages ? "disabled" : ""} aria-label="Next page">›</button>
                </div>`
              : ""
          }
        </div>
      </div>
    `;
  }

  renderCharmPaginationBar() {
    const pg = this.getCharmPagination();
    if (pg.totalPages <= 1) return "";

    const pages = [];
    const addPage = (p) => {
      if (!pages.includes(p)) pages.push(p);
    };
    addPage(1);
    for (let p = Math.max(2, pg.page - 1); p <= Math.min(pg.totalPages - 1, pg.page + 1); p++) {
      addPage(p);
    }
    addPage(pg.totalPages);
    pages.sort((a, b) => a - b);

    const buttonsHtml = [];
    for (let i = 0; i < pages.length; i++) {
      const p = pages[i];
      if (i > 0 && p - pages[i - 1] > 1) {
        buttonsHtml.push(`<span class="muted small charm-page-ellipsis">…</span>`);
      }
      buttonsHtml.push(
        `<button type="button" class="btn btn-sm ${p === pg.page ? "btn-primary" : "btn-secondary"}" data-charm-page="${p}" data-charm-page-scroll="1" ${p === pg.page ? 'aria-current="page"' : ""}>${p}</button>`
      );
    }

    return `
      <div class="charm-pagination" role="navigation" aria-label="Charms pagination">
        <button type="button" class="btn btn-secondary btn-sm" data-charm-page="${pg.page - 1}" data-charm-page-scroll="1" ${pg.page <= 1 ? "disabled" : ""}>‹ Prev</button>
        <div class="charm-page-numbers">${buttonsHtml.join("")}</div>
        <button type="button" class="btn btn-secondary btn-sm" data-charm-page="${pg.page + 1}" data-charm-page-scroll="1" ${pg.page >= pg.totalPages ? "disabled" : ""}>Next ›</button>
      </div>
    `;
  }

  refreshCharmsSection({ scrollToTop = false } = {}) {
    const countEl = this.root.querySelector("#sheet-charm-count");
    if (countEl) countEl.textContent = String((this.character?.charms || []).length);
    const toolbarEl = this.root.querySelector("#charm-list-toolbar");
    if (toolbarEl) toolbarEl.innerHTML = this.renderCharmListToolbar();
    const listEl = this.root.querySelector("#sheet-charms-list");
    if (listEl) listEl.innerHTML = this.renderSheetCharmsList();
    const bottomPagerEl = this.root.querySelector("#charm-pagination-bottom");
    if (bottomPagerEl) bottomPagerEl.innerHTML = this.renderCharmPaginationBar();
    this.bindCharmListEvents();
    this.updateLiveCounters();

    if (scrollToTop) {
      const section = this.root.querySelector("#sheet-charms-section");
      if (section) {
        const rect = section.getBoundingClientRect();
        if (rect.top < 70) {
          section.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      }
    }
  }

  renderSheetCharmsList() {
    const pg = this.getCharmPagination();
    if (!pg.total) {
      return `<div class="empty-state">No Charms, Spells, or Evocations added yet. Click <strong>+ Pick from Database</strong> above.</div>`;
    }

    return pg.pageItems
      .map((ch) => {
        const isExpanded = this.expandedCharms.has(ch.uid);
        const minsParts = [];
        if (ch.mins?.trait !== null && ch.mins?.trait !== undefined) minsParts.push(`${ch.group} ${ch.mins.trait}`);
        if (ch.mins?.essence !== null && ch.mins?.essence !== undefined) minsParts.push(`Ess ${ch.mins.essence}`);
        const check = checkCharmMinimums(ch, this.character, this.splatData);

        const kwHtml = (ch.keywords || [])
          .map((k) => `<span class="keyword-pill">${escapeHtml(k)}</span>`)
          .join("");

        const altLabel = this.splatData?.exaltTypeInfo?.alternateFormLabel || "Sub-Charm";
        const availableAlts = ch.formsOrAlternates || [];
        const purchasedAlts = ch.purchasedAlternates || [];

        // Build collapsible rows for built-in Sub-Charms / Keys (collapsed by default unless owned)
        const builtInAltRows = availableAlts
          .map((alt, idx) => {
            const owned = purchasedAlts.find((p) => p.name === alt.name);
            const altKey = `${ch.uid}::builtin::${alt.name}`;
            const altExpanded = this.isAltExpanded(altKey, Boolean(owned));
            const hasDesc = Boolean(alt.description && alt.description.trim());
            const metaBits = [];
            if (alt.prerequisites) metaBits.push(`Prereqs: ${alt.prerequisites}`);
            else if (alt.mins?.essence) metaBits.push(`Essence ${alt.mins.essence}`);
            if (alt.cost) metaBits.push(`Cost: ${alt.cost}`);

            return `
              <div class="alt-sheet-row ${owned ? "alt-owned" : ""} ${altExpanded ? "is-expanded" : "is-collapsed"}" data-alt-row="${escapeHtml(altKey)}">
                <div class="alt-sheet-main">
                  ${
                    hasDesc
                      ? `<button type="button" class="alt-toggle-btn" data-toggle-alt="${escapeHtml(altKey)}" aria-expanded="${altExpanded ? "true" : "false"}" title="${altExpanded ? "Collapse" : "Expand"} ${escapeHtml(alt.label || altLabel)}">
                          <span class="alt-chevron" aria-hidden="true">${altExpanded ? "▾" : "▸"}</span>
                          <span class="alt-sheet-head">
                            <strong>${escapeHtml(alt.label || altLabel)}: ${escapeHtml(alt.name)}</strong>
                            ${owned ? `<span class="alt-owned-tag">Owned</span>` : ""}
                            ${metaBits.length ? `<span class="muted small"> · ${escapeHtml(metaBits.join(" · "))}</span>` : ""}
                          </span>
                        </button>`
                      : `<div class="alt-sheet-head">
                          <strong>${escapeHtml(alt.label || altLabel)}: ${escapeHtml(alt.name)}</strong>
                          ${owned ? `<span class="alt-owned-tag">Owned</span>` : ""}
                          ${metaBits.length ? `<span class="muted small"> · ${escapeHtml(metaBits.join(" · "))}</span>` : ""}
                        </div>`
                  }
                  ${hasDesc ? `<div class="alt-item-desc">${escapeHtml(alt.description)}</div>` : ""}
                </div>
                <div class="alt-sheet-actions">
                  ${
                    owned
                      ? `<button type="button" class="btn btn-danger btn-sm" data-alt-remove-charm="${escapeHtml(ch.uid)}" data-alt-remove-uid="${escapeHtml(owned.uid)}" data-alt-reset-key="${escapeHtml(altKey)}">Remove</button>`
                      : `<button type="button" class="btn btn-secondary btn-sm" data-alt-buy-charm="${escapeHtml(ch.uid)}" data-alt-buy-idx="${idx}" data-alt-reset-key="${escapeHtml(altKey)}">+ Buy ${escapeHtml(alt.label || altLabel)}</button>`
                  }
                </div>
              </div>
            `;
          })
          .join("");

        // Build collapsible rows for user-added custom Sub-Charms / Keys (owned, so expanded by default)
        const builtInNames = new Set(availableAlts.map((a) => a.name));
        const customOwnedRows = purchasedAlts
          .filter((p) => !builtInNames.has(p.name))
          .map((p) => {
            const altKey = `${ch.uid}::custom::${p.uid}`;
            const altExpanded = this.isAltExpanded(altKey, true);
            const hasDesc = Boolean(p.description && p.description.trim());
            return `
              <div class="alt-sheet-row alt-owned ${altExpanded ? "is-expanded" : "is-collapsed"}" data-alt-row="${escapeHtml(altKey)}">
                <div class="alt-sheet-main">
                  ${
                    hasDesc
                      ? `<button type="button" class="alt-toggle-btn" data-toggle-alt="${escapeHtml(altKey)}" aria-expanded="${altExpanded ? "true" : "false"}" title="${altExpanded ? "Collapse" : "Expand"} ${escapeHtml(p.label || altLabel)}">
                          <span class="alt-chevron" aria-hidden="true">${altExpanded ? "▾" : "▸"}</span>
                          <span class="alt-sheet-head">
                            <strong>${escapeHtml(p.label || altLabel)}: ${escapeHtml(p.name)}</strong>
                            <span class="alt-owned-tag">Owned</span>
                            ${p.cost ? `<span class="muted small"> · Cost: ${escapeHtml(p.cost)}</span>` : ""}
                          </span>
                        </button>`
                      : `<div class="alt-sheet-head">
                          <strong>${escapeHtml(p.label || altLabel)}: ${escapeHtml(p.name)}</strong>
                          <span class="alt-owned-tag">Owned</span>
                          ${p.cost ? `<span class="muted small"> · Cost: ${escapeHtml(p.cost)}</span>` : ""}
                        </div>`
                  }
                  ${hasDesc ? `<div class="alt-item-desc">${escapeHtml(p.description)}</div>` : ""}
                </div>
                <div class="alt-sheet-actions">
                  <button type="button" class="btn btn-danger btn-sm" data-alt-remove-charm="${escapeHtml(ch.uid)}" data-alt-remove-uid="${escapeHtml(p.uid)}" data-alt-reset-key="${escapeHtml(altKey)}">Remove</button>
                </div>
              </div>
            `;
          })
          .join("");

        const hasAlts = Boolean(builtInAltRows || customOwnedRows);
        const ownedCount = purchasedAlts.length;
        const totalAvailAlts = availableAlts.length;
        const hasBodyContent = Boolean(kwHtml || ch.description || hasAlts);

        return `
          <article class="entry-card sheet-charm-card ${isExpanded ? "is-expanded" : "is-collapsed"}" data-charm-card="${escapeHtml(ch.uid)}">
            <div class="charm-card-summary" data-charm-summary="${escapeHtml(ch.uid)}">
              <div class="entry-head">
                <div class="charm-head-left">
                  <button
                    type="button"
                    class="charm-toggle-btn"
                    data-toggle-charm="${escapeHtml(ch.uid)}"
                    aria-expanded="${isExpanded ? "true" : "false"}"
                    title="${isExpanded ? "Collapse charm details" : "Expand charm details"}"
                  >
                    <span class="charm-chevron" aria-hidden="true">${isExpanded ? "▾" : "▸"}</span>
                    <h3 class="entry-title">${escapeHtml(ch.name)}</h3>
                  </button>
                  <span class="entry-group-pill">${escapeHtml(ch.group)}</span>
                  <span class="min-badge ${check.met ? "met" : "unmet"}" data-charm-min-badge="${escapeHtml(ch.uid)}"${check.matchedAbility ? ` title="Checked via ${escapeHtml(check.matchedAbility)}"` : ""}>${escapeHtml(check.reason)}</span>
                  ${ownedCount > 0 ? `<span class="keyword-pill">${ownedCount} ${escapeHtml(altLabel)}${ownedCount === 1 ? "" : "s"} Owned</span>` : ""}
                  ${!ownedCount && totalAvailAlts > 0 ? `<span class="entry-group-pill">${totalAvailAlts} ${escapeHtml(altLabel)}${totalAvailAlts === 1 ? "" : "s"}</span>` : ""}
                </div>
                <div class="charm-head-actions">
                  <button type="button" class="btn btn-sm fav-btn ${ch.isFavorite ? "is-fav" : ""}" data-fav-charm="${escapeHtml(ch.uid)}" title="${ch.isFavorite ? "Remove from Combat Quick-Ref" : "Favorite for Combat Quick-Ref"}" aria-pressed="${ch.isFavorite ? "true" : "false"}">${ch.isFavorite ? "★ Favorited" : "☆ Favorite"}</button>
                  <button type="button" class="btn btn-secondary btn-sm" data-add-custom-alt="${escapeHtml(ch.uid)}">+ Custom ${escapeHtml(altLabel)}</button>
                  <button type="button" class="btn btn-danger btn-sm" data-remove-charm="${escapeHtml(ch.uid)}">Remove</button>
                </div>
              </div>
              <div class="entry-meta">
                ${ch.cost ? `<span><strong>Cost:</strong> ${escapeHtml(ch.cost)}</span>` : ""}
                ${ch.type ? `<span><strong>Type:</strong> ${escapeHtml(ch.type)}</span>` : ""}
                ${ch.duration ? `<span><strong>Duration:</strong> ${escapeHtml(ch.duration)}</span>` : ""}
                ${minsParts.length ? `<span><strong>Mins:</strong> ${escapeHtml(minsParts.join(", "))}</span>` : ""}
                ${ch.prerequisites?.length ? `<span><strong>Prereqs:</strong> ${escapeHtml(ch.prerequisites.join(", "))}</span>` : ""}
                ${ch.page ? `<span><strong>Ref:</strong> ${escapeHtml(ch.page)}</span>` : ""}
              </div>
            </div>
            <div class="charm-card-body">
              ${kwHtml ? `<div class="keyword-row">${kwHtml}</div>` : ""}
              ${ch.description ? `<p class="entry-desc">${escapeHtml(ch.description)}</p>` : ""}
              ${
                hasAlts
                  ? `<div class="alt-sheet-list">
                      <div class="alt-section-label">Available &amp; Purchased ${escapeHtml(altLabel)}s</div>
                      ${builtInAltRows}
                      ${customOwnedRows}
                    </div>`
                  : ""
              }
              ${!hasBodyContent ? `<div class="muted small" style="margin-top:0.45rem;">No additional description.</div>` : ""}
            </div>
          </article>
        `;
      })
      .join("");
  }

  renderFreeExcellenciesStripInner() {
    const info = this.splatData?.exaltTypeInfo || {};
    if (!info.autoExcellencies) return "";
    const list = computeFreeExcellencies(this.character, this.splatData);
    const limitNote =
      info.excellencyDiceLimit === "attributePlusAbility"
        ? "1m/die · 2m/+1 static · Limit: (Attr + Abil) dice / ⌊(Attr + Abil)/2⌋ static"
        : "1m/die · 2m/+1 static";
    const pills = list.length
      ? list
          .map((ab) => `<span class="keyword-pill">${escapeHtml(ab)}</span>`)
          .join(" ")
      : `<span class="muted small">None yet — mark Caste/Favored Abilities with 1+ dot or add a Charm.</span>`;
    return `
      <div class="xp-costs-strip" style="margin-bottom:0.75rem; align-items:center;" title="${escapeHtml(limitNote)}">
        <strong>Free Excellencies (${list.length}):</strong>
        ${pills}
        <span class="muted small" style="margin-left:auto;">${escapeHtml(limitNote)}</span>
      </div>
    `;
  }

  // ---- Lightweight partial update for budget bar & derived stats ----
  updateLiveCounters() {
    const budget = computeChargenBudget(this.character, this.splatData);
    const derived = computeDerivedStats(this.character, this.splatData);
    const bar = this.root.querySelector("#chargen-budget-bar");
    if (bar) bar.innerHTML = this.renderBudgetBarInner(budget);
    const strip = this.root.querySelector("#derived-strip");
    if (strip) strip.innerHTML = this.renderDerivedStripInner(derived);
    const excStrip = this.root.querySelector("#free-excellencies-strip");
    if (excStrip) excStrip.innerHTML = this.renderFreeExcellenciesStripInner();

    for (const [groupName, attrs] of Object.entries(ATTRIBUTE_GROUPS)) {
      const spent = attrs.reduce((s, a) => s + Math.max(0, (this.character.attributes[a] || 1) - 1), 0);
      const el = this.root.querySelector(`[data-attr-group-spent="${groupName}"]`);
      if (el) el.textContent = `+${spent} dots`;
    }
    this.updateCharmMinBadges();
  }

  updateCharmMinBadges() {
    const listEl = this.root.querySelector("#sheet-charms-list");
    if (!listEl) return;
    const byUid = new Map((this.character?.charms || []).map((ch) => [ch.uid, ch]));
    listEl.querySelectorAll("[data-charm-min-badge]").forEach((badge) => {
      const ch = byUid.get(badge.dataset.charmMinBadge);
      if (!ch) return;
      const check = checkCharmMinimums(ch, this.character, this.splatData);
      badge.className = `min-badge ${check.met ? "met" : "unmet"}`;
      badge.textContent = check.reason;
      badge.title = check.matchedAbility ? `Checked via ${check.matchedAbility}` : "";
    });
  }

  // ---- Event Wiring ----
  bindEvents() {
    const c = this.character;

    // Character Switcher & Persistence
    this.root.querySelector("#char-select")?.addEventListener("change", async (e) => {
      const found = this.characters.find((ch) => ch.id === e.target.value);
      if (found) await this.loadCharacter(found);
    });

    this.root.querySelector("#btn-new-char")?.addEventListener("click", async () => {
      await this.createNewCharacter(c.splatKey);
      this.showToast("Created new character.");
    });

    this.root.querySelector("#btn-print-char")?.addEventListener("click", () => {
      window.print();
    });

    this.root.querySelector("#btn-xp-earn")?.addEventListener("click", () => this.promptXpEntry("earn"));
    this.root.querySelector("#btn-xp-spend")?.addEventListener("click", () => this.promptXpEntry("spend"));
    this.root.querySelectorAll("[data-xp-del]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.character.xpLog = (this.character.xpLog || []).filter((x) => x.id !== btn.dataset.xpDel);
        this.scheduleSave();
        this.render();
      });
    });

    this.root.querySelector("#btn-export-char")?.addEventListener("click", () => {
      const blob = new Blob([JSON.stringify(this.character, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      const safeName = (this.character.name || "character").toLowerCase().replace(/[^a-z0-9]+/g, "-");
      a.href = url;
      a.download = `${safeName}.exalted3e.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      this.showToast("Exported character JSON.");
    });

    const importInput = this.root.querySelector("#char-import-input");
    this.root.querySelector("#btn-import-char")?.addEventListener("click", () => importInput?.click());
    importInput?.addEventListener("change", async () => {
      const file = importInput.files?.[0];
      if (!file) return;
      try {
        const parsed = JSON.parse(await file.text());
        const imported = normalizeCharacter(parsed);
        imported.id = makeId("char"); // avoid clobbering existing
        await saveCharacter(imported);
        this.characters.unshift(imported);
        await this.loadCharacter(imported);
        this.showToast(`Imported "${imported.name}".`);
      } catch (err) {
        this.showToast(`Import failed: ${err.message}`, true);
      }
      importInput.value = "";
    });

    this.root.querySelector("#btn-delete-char")?.addEventListener("click", async () => {
      if (!confirm(`Delete "${this.character.name}" from browser storage?`)) return;
      await deleteCharacter(this.character.id);
      this.characters = this.characters.filter((ch) => ch.id !== this.character.id);
      if (this.characters.length > 0) {
        await this.loadCharacter(this.characters[0]);
      } else {
        await this.createNewCharacter();
      }
      this.showToast("Character deleted.");
    });

    // Identity fields
    this.root.querySelectorAll("[data-field]").forEach((input) => {
      input.addEventListener("input", () => {
        this.character[input.dataset.field] = input.value;
        if (input.dataset.field === "name") {
          const opt = this.root.querySelector(`#char-select option[value="${this.character.id}"]`);
          if (opt) opt.textContent = `${input.value || "Unnamed"} (${this.character.splatName || this.character.splatId})`;
        }
        this.scheduleSave();
      });
    });

    // Splat change
    this.root.querySelector("#sheet-splat-select")?.addEventListener("change", async (e) => {
      const { src, data } = await this.resolveSplatData(e.target.value, "");
      if (!src) return;
      this.character.splatKey = src.sourceKey;
      this.character.splatId = data?.id || src.id;
      this.character.splatName = data?.name || src.name;
      this.splatData = data;
      const firstPreset = data?.chargenPresets?.[0];
      this.character.presetId = firstPreset?.id || "default";
      const firstCaste = Object.keys(data?.exaltTypeInfo?.castes || {})[0] || "";
      this.character.caste = firstCaste;
      if (data?.exaltTypeInfo?.startingEssence && this.character.essence < data.exaltTypeInfo.startingEssence) {
        this.character.essence = data.exaltTypeInfo.startingEssence;
      }
      this.scheduleSave();
      this.render();
    });

    // Preset change
    this.root.querySelector("#sheet-preset-select")?.addEventListener("change", (e) => {
      this.character.presetId = e.target.value;
      const preset = (this.splatData?.chargenPresets || []).find((p) => p.id === e.target.value);
      if (preset?.startingEssence && Number(this.character.essence) < Number(preset.startingEssence)) {
        this.character.essence = Number(preset.startingEssence);
        this.scheduleSave();
        this.render();
        return;
      }
      this.updateLiveCounters();
      this.scheduleSave();
    });

    // Caste change
    this.root.querySelector("#sheet-caste-select")?.addEventListener("change", (e) => {
      this.character.caste = e.target.value;
      this.scheduleSave();
      this.render();
    });

    // Supernal change
    this.root.querySelector("#sheet-supernal-select")?.addEventListener("change", (e) => {
      this.character.supernalAbility = e.target.value;
      this.scheduleSave();
      this.render();
    });

    // Essence / Willpower steppers
    this.root.querySelectorAll("[data-step]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const field = btn.dataset.step;
        const delta = Number(btn.dataset.delta);
        const min = field === "essence" ? 1 : 1;
        const max = field === "essence" ? 5 : 10;
        const next = Math.max(min, Math.min(max, (Number(this.character[field]) || min) + delta));
        this.character[field] = next;
        this.scheduleSave();
        this.render();
      });
    });

    // Attribute & Ability dots (click active dot to toggle down by 1 if at current rating)
    this.root.querySelectorAll("[data-dot-kind]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const kind = btn.dataset.dotKind;
        const name = btn.dataset.dotName;
        const val = Number(btn.dataset.dotVal);
        const min = kind === "attribute" ? 1 : 0;
        const map = kind === "attribute" ? this.character.attributes : this.character.abilities;
        const current = map[name] ?? min;
        map[name] = current === val ? Math.max(min, val - 1) : val;

        // Update dots in this row without full re-render
        const track = btn.closest(".dot-track");
        track.querySelectorAll(".dot-btn").forEach((d) => {
          d.classList.toggle("filled", Number(d.dataset.dotVal) <= map[name]);
        });
        this.updateLiveCounters();
        this.scheduleSave();
      });
    });

    // Caste / Favored tags
    this.root.querySelectorAll("[data-tag-kind]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const kind = btn.dataset.tagKind;
        const name = btn.dataset.tagName;
        const val = btn.dataset.tagVal;
        const tagMap = kind === "attribute" ? this.character.attributeTags : this.character.abilityTags;
        tagMap[name] = tagMap[name] === val ? "" : val;
        this.scheduleSave();
        this.render();
      });
    });

    // Sub-abilities
    this.root.querySelector("#btn-add-custom-ability")?.addEventListener("click", () => {
      this.character.customAbilities.push({ id: makeId("ca"), name: "", rating: 1, tag: "" });
      this.scheduleSave();
      this.render();
    });
    this.root.querySelectorAll("[data-ca-name]").forEach((el) => {
      el.addEventListener("input", () => {
        const item = this.character.customAbilities.find((x) => x.id === el.dataset.caName);
        if (item) {
          item.name = el.value;
          this.updateLiveCounters();
          this.scheduleSave();
        }
      });
    });
    this.root.querySelectorAll("[data-ca-dot]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const item = this.character.customAbilities.find((x) => x.id === btn.dataset.caDot);
        if (!item) return;
        const val = Number(btn.dataset.val);
        item.rating = item.rating === val ? val - 1 : val;
        this.scheduleSave();
        this.render();
      });
    });
    this.root.querySelectorAll("[data-ca-tag]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const item = this.character.customAbilities.find((x) => x.id === btn.dataset.caTag);
        if (!item) return;
        const val = btn.dataset.val;
        item.tag = item.tag === val ? "" : val;
        this.scheduleSave();
        this.render();
      });
    });
    this.root.querySelectorAll("[data-ca-del]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.character.customAbilities = this.character.customAbilities.filter((x) => x.id !== btn.dataset.caDel);
        this.scheduleSave();
        this.render();
      });
    });

    // Section Reordering (Drag & Drop + Up/Down buttons + Compact Rearrange Mode)
    this.bindSectionReorderEvents();

    // Merits, Specialties & Intimacies (Add buttons + Pagination + Star pinning + Field edits)
    this.root.querySelector("#btn-add-merit")?.addEventListener("click", () => {
      const m = { id: makeId("merit"), name: "", rating: 1, notes: "", isFavorite: false };
      this.character.merits.push(m);
      const pageSize = this.character.listPageSizes?.merits || 10;
      this.msiPage.merits = Math.max(1, Math.ceil(this.character.merits.length / pageSize));
      this.scheduleSave();
      this.refreshMsiCard("merits", { focusItemId: m.id });
      this.updateLiveCounters();
    });
    this.root.querySelector("#btn-add-specialty")?.addEventListener("click", () => {
      const s = { id: makeId("spec"), ability: "Melee", name: "", isFavorite: false };
      this.character.specialties.push(s);
      const pageSize = this.character.listPageSizes?.specialties || 10;
      this.msiPage.specialties = Math.max(1, Math.ceil(this.character.specialties.length / pageSize));
      this.scheduleSave();
      this.refreshMsiCard("specialties", { focusItemId: s.id });
      this.updateLiveCounters();
    });
    this.root.querySelector("#btn-add-intimacy")?.addEventListener("click", () => {
      const it = { id: makeId("int"), intensity: "Major", type: "Tie", text: "", isFavorite: false };
      this.character.intimacies.push(it);
      const pageSize = this.character.listPageSizes?.intimacies || 10;
      this.msiPage.intimacies = Math.max(1, Math.ceil(this.character.intimacies.length / pageSize));
      this.scheduleSave();
      this.refreshMsiCard("intimacies", { focusItemId: it.id });
    });

    this.bindMsiCardEvents("merits");
    this.bindMsiCardEvents("specialties");
    this.bindMsiCardEvents("intimacies");

    // Charm & Key/Alternate Form handlers
    this.bindCharmListEvents();

    // Ad-hoc custom charm entry
    this.root.querySelector("#btn-add-custom-charm")?.addEventListener("click", () => {
      const name = prompt("Charm / Spell / Evocation name:");
      if (!name || !name.trim()) return;
      const group = prompt("Ability / Style / Artifact / Circle:", "Universal") || "Universal";
      const cost = prompt("Cost (e.g., 3m, 1wp):", "—") || "—";
      const desc = prompt("Short description (optional):", "") || "";
      this.character.charms.push({
        uid: makeId("ch"),
        id: makeId("custom"),
        name: name.trim(),
        group: group.trim(),
        sourceName: "Ad-Hoc",
        category: "custom",
        cost: cost.trim(),
        type: "",
        keywords: [],
        duration: "",
        mins: { trait: null, essence: null },
        prerequisites: [],
        page: "",
        description: desc.trim(),
        formsOrAlternates: [],
        purchasedAlternates: [],
        isFavorite: false,
        isExcellency: false,
      });
      this.charmPage = Math.max(1, Math.ceil(this.character.charms.length / this.charmPageSize));
      this.scheduleSave();
      this.refreshCharmsSection();
      this.showToast(`Added "${name.trim()}".`);
    });

    // Equipment: Weapons
    this.root.querySelector("#btn-add-weapon")?.addEventListener("click", () => {
      const isFirst = this.character.weapons.length === 0;
      const w = {
        id: makeId("wpn"),
        name: "",
        ability: "Melee",
        accuracy: 2,
        damage: 9,
        defense: 1,
        overwhelming: 1,
        tags: "",
        isPrimary: isFirst,
      };
      this.character.weapons.push(w);
      if (isFirst) this.character.combat.activeWeaponId = w.id;
      this.scheduleSave();
      this.render();
      this.root.querySelector(`[data-equip-card="${w.id}"]`)?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
    this.root.querySelectorAll("[data-wpn-primary]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.wpnPrimary;
        const target = this.character.weapons.find((w) => w.id === id);
        if (!target) return;
        const nextPrimary = !target.isPrimary;
        this.character.weapons.forEach((w) => {
          w.isPrimary = w.id === id ? nextPrimary : false;
        });
        this.character.combat.activeWeaponId = nextPrimary ? id : "__manual__";
        this.scheduleSave();
        this.render();
      });
    });
    this.root.querySelectorAll("[data-wpn-str]").forEach((el) => {
      const evt = el.tagName === "SELECT" ? "change" : "input";
      el.addEventListener(evt, () => {
        const w = this.character.weapons.find((x) => x.id === el.dataset.wpnStr);
        if (!w) return;
        const prop = el.dataset.prop;
        const prevAbility = w.ability;
        const wasRanged = isRangedWeapon(w);
        w[prop] = el.value;
        if (prop === "ability") {
          const nowRanged = isRangedWeapon(w);
          if (nowRanged) {
            if (!w.rangeAcc || !wasRanged) {
              w.rangeAcc = getDefaultRangeAcc(w.ability);
              if (!wasRanged) w.defense = 0;
            } else if (rangeAccEquals(w.rangeAcc, getDefaultRangeAcc(prevAbility))) {
              w.rangeAcc = getDefaultRangeAcc(w.ability);
            }
          }
          this.scheduleSave();
          this.render();
          return;
        }
        this.scheduleSave();
      });
    });
    this.root.querySelectorAll("[data-wpn-num]").forEach((el) => {
      el.addEventListener("input", () => {
        const w = this.character.weapons.find((x) => x.id === el.dataset.wpnNum);
        if (w) {
          w[el.dataset.prop] = Number(el.value) || 0;
          this.scheduleSave();
        }
      });
    });
    this.root.querySelectorAll("[data-wpn-range]").forEach((el) => {
      el.addEventListener("input", () => {
        const w = this.character.weapons.find((x) => x.id === el.dataset.wpnRange);
        if (!w) return;
        if (!w.rangeAcc || typeof w.rangeAcc !== "object") {
          w.rangeAcc = getDefaultRangeAcc(w.ability);
        }
        const key = el.dataset.rangeKey;
        const raw = el.value.trim();
        if (raw === "") {
          w.rangeAcc[key] = null;
        } else {
          const parsed = Number(raw);
          if (Number.isFinite(parsed)) {
            w.rangeAcc[key] = parsed;
          }
        }
        this.scheduleSave();
      });
    });
    this.root.querySelectorAll("[data-wpn-range-preset]").forEach((el) => {
      el.addEventListener("change", () => {
        const preset = RANGED_ACCURACY_PRESETS[el.value];
        const w = this.character.weapons.find((x) => x.id === el.dataset.wpnRangePreset);
        if (!preset || !w) return;
        w.rangeAcc = { ...preset.ranges };
        this.scheduleSave();
        this.render();
      });
    });
    this.root.querySelectorAll("[data-wpn-weight-preset]").forEach((el) => {
      el.addEventListener("change", () => {
        const prof = RANGED_WEIGHT_PROFILES[el.value];
        const w = this.character.weapons.find((x) => x.id === el.dataset.wpnWeightPreset);
        if (!prof || !w) return;
        w.damage = prof.damage;
        w.overwhelming = prof.overwhelming;
        this.scheduleSave();
        this.render();
      });
    });
    this.root.querySelectorAll("[data-wpn-del]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.wpnDel;
        this.character.weapons = this.character.weapons.filter((w) => w.id !== id);
        if (this.character.combat.activeWeaponId === id) {
          const nextPri = this.character.weapons.find((w) => w.isPrimary) || this.character.weapons[0];
          this.character.combat.activeWeaponId = nextPri ? nextPri.id : "__manual__";
        }
        this.scheduleSave();
        this.render();
      });
    });

    // Equipment: Armor
    this.root.querySelector("#btn-add-armor")?.addEventListener("click", () => {
      const isFirst = this.character.armors.length === 0;
      const a = {
        id: makeId("arm"),
        name: "",
        soak: 5,
        hardness: 0,
        mobility: 1,
        tags: "",
        isPrimary: isFirst,
      };
      this.character.armors.push(a);
      if (isFirst) this.character.combat.activeArmorId = a.id;
      this.scheduleSave();
      this.render();
      this.root.querySelector(`[data-equip-card="${a.id}"]`)?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
    this.root.querySelectorAll("[data-arm-primary]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.armPrimary;
        const target = this.character.armors.find((a) => a.id === id);
        if (!target) return;
        const nextPrimary = !target.isPrimary;
        this.character.armors.forEach((a) => {
          a.isPrimary = a.id === id ? nextPrimary : false;
        });
        this.character.combat.activeArmorId = nextPrimary ? id : "__manual__";
        this.scheduleSave();
        this.render();
      });
    });
    this.root.querySelectorAll("[data-arm-str]").forEach((el) => {
      el.addEventListener("input", () => {
        const a = this.character.armors.find((x) => x.id === el.dataset.armStr);
        if (a) {
          a[el.dataset.prop] = el.value;
          this.scheduleSave();
        }
      });
    });
    this.root.querySelectorAll("[data-arm-num]").forEach((el) => {
      el.addEventListener("input", () => {
        const a = this.character.armors.find((x) => x.id === el.dataset.armNum);
        if (a) {
          a[el.dataset.prop] = Number(el.value) || 0;
          this.scheduleSave();
        }
      });
    });
    this.root.querySelectorAll("[data-arm-del]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.armDel;
        this.character.armors = this.character.armors.filter((a) => a.id !== id);
        if (this.character.combat.activeArmorId === id) {
          const nextPri = this.character.armors.find((a) => a.isPrimary) || this.character.armors[0];
          this.character.combat.activeArmorId = nextPri ? nextPri.id : "__manual__";
        }
        this.scheduleSave();
        this.render();
      });
    });

    // Theme & Color Overrides
    this.root.querySelectorAll("[data-theme-color]").forEach((picker) => {
      picker.addEventListener("input", () => {
        const key = picker.dataset.themeColor;
        const val = picker.value;
        if (!this.character.themeOverrides || typeof this.character.themeOverrides !== "object") {
          this.character.themeOverrides = {};
        }
        this.character.themeOverrides[key] = val;
        const hexInput = this.root.querySelector(`[data-theme-hex="${key}"]`);
        if (hexInput) hexInput.value = val;
        applyCharacterTheme(this.character);
        this.scheduleSave();
      });
    });
    this.root.querySelectorAll("[data-theme-hex]").forEach((hexInput) => {
      hexInput.addEventListener("input", () => {
        const key = hexInput.dataset.themeHex;
        const val = hexInput.value.trim();
        if (!isValidHex(val)) return;
        if (!this.character.themeOverrides || typeof this.character.themeOverrides !== "object") {
          this.character.themeOverrides = {};
        }
        this.character.themeOverrides[key] = val;
        const picker = this.root.querySelector(`[data-theme-color="${key}"]`);
        if (picker) picker.value = val;
        applyCharacterTheme(this.character);
        this.scheduleSave();
      });
    });
    this.root.querySelector("#btn-reset-theme")?.addEventListener("click", () => {
      this.character.themeOverrides = {};
      applyCharacterTheme(this.character);
      this.scheduleSave();
      this.render();
      this.showToast("Reset colors to splat theme.");
    });

    // Picker Modal
    this.root.querySelector("#btn-open-picker")?.addEventListener("click", () => this.openPickerModal());
    this.root.querySelectorAll("[data-close-modal]").forEach((el) => {
      el.addEventListener("click", () => {
        this.root.querySelector("#picker-modal")?.classList.add("hidden");
      });
    });

    this.root.querySelector("#picker-source-select")?.addEventListener("change", (e) => {
      const src = this.getAllPickerSources().find((s) => s.sourceKey === e.target.value);
      if (src) this.loadPickerSource(src);
    });
    this.root.querySelector("#picker-group-select")?.addEventListener("change", () => this.filterPicker());
    this.root.querySelector("#picker-essence-select")?.addEventListener("change", () => this.filterPicker());
    this.root.querySelector("#picker-search")?.addEventListener("input", () => this.filterPicker());
  }

  bindMsiCardEvents(kind, { bindPageSize = true } = {}) {
    const card = this.root.querySelector(`[data-msi-card="${kind}"]`);
    if (!card) return;

    // Editable per-page count
    if (bindPageSize) {
      const sizeInput = card.querySelector(`[data-msi-pagesize="${kind}"]`);
      if (sizeInput) {
        sizeInput.addEventListener("input", () => {
          const parsed = Math.floor(Number(sizeInput.value));
          if (!Number.isFinite(parsed) || parsed < 1) return;
          const clamped = Math.min(100, parsed);
          this.character.listPageSizes = normalizeListPageSizes({
            ...(this.character.listPageSizes || DEFAULT_LIST_PAGE_SIZES),
            [kind]: clamped,
          });
          this.msiPage[kind] = 1;
          this.scheduleSave();
          this.refreshMsiCard(kind, { keepPageSizeInput: true });
        });
        sizeInput.addEventListener("change", () => {
          const parsed = Math.floor(Number(sizeInput.value));
          const clamped = !Number.isFinite(parsed) || parsed < 1 ? 10 : Math.min(100, parsed);
          sizeInput.value = String(clamped);
          this.character.listPageSizes = normalizeListPageSizes({
            ...(this.character.listPageSizes || DEFAULT_LIST_PAGE_SIZES),
            [kind]: clamped,
          });
          this.msiPage[kind] = 1;
          this.scheduleSave();
          this.refreshMsiCard(kind);
        });
      }
    }

    // Pagination buttons (top & bottom)
    card.querySelectorAll(`[data-msi-page-kind="${kind}"]`).forEach((btn) => {
      btn.addEventListener("click", () => {
        if (btn.disabled) return;
        const target = Number(btn.dataset.msiPage);
        if (!Number.isFinite(target)) return;
        this.msiPage[kind] = target;
        this.refreshMsiCard(kind);
      });
    });

    // Star / Favorite pinning
    card.querySelectorAll(`[data-msi-fav="${kind}"]`).forEach((btn) => {
      btn.addEventListener("click", () => {
        const list = this.character?.[kind] || [];
        const item = list.find((x) => x.id === btn.dataset.itemId);
        if (!item) return;
        item.isFavorite = !item.isFavorite;
        this.scheduleSave();
        this.refreshMsiCard(kind);
      });
    });

    if (kind === "merits") {
      card.querySelectorAll("[data-merit-name]").forEach((el) => {
        el.addEventListener("input", () => {
          const m = this.character.merits.find((x) => x.id === el.dataset.meritName);
          if (m) { m.name = el.value; this.scheduleSave(); }
        });
      });
      card.querySelectorAll("[data-merit-notes]").forEach((el) => {
        el.addEventListener("input", () => {
          const m = this.character.merits.find((x) => x.id === el.dataset.meritNotes);
          if (m) { m.notes = el.value; this.scheduleSave(); }
        });
      });
      card.querySelectorAll("[data-merit-dot]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const m = this.character.merits.find((x) => x.id === btn.dataset.meritDot);
          if (!m) return;
          const val = Number(btn.dataset.val);
          m.rating = m.rating === val ? Math.max(1, val - 1) : val;
          const track = btn.closest(".dot-track");
          track?.querySelectorAll(".dot-btn").forEach((d) => {
            d.classList.toggle("filled", Number(d.dataset.val) <= m.rating);
          });
          this.updateLiveCounters();
          this.scheduleSave();
        });
      });
      card.querySelectorAll("[data-merit-del]").forEach((btn) => {
        btn.addEventListener("click", () => {
          this.character.merits = this.character.merits.filter((x) => x.id !== btn.dataset.meritDel);
          this.scheduleSave();
          this.refreshMsiCard("merits");
          this.updateLiveCounters();
        });
      });
    } else if (kind === "specialties") {
      card.querySelectorAll("[data-spec-ability]").forEach((el) => {
        el.addEventListener("change", () => {
          const s = this.character.specialties.find((x) => x.id === el.dataset.specAbility);
          if (s) { s.ability = el.value; this.scheduleSave(); }
        });
      });
      card.querySelectorAll("[data-spec-name]").forEach((el) => {
        el.addEventListener("input", () => {
          const s = this.character.specialties.find((x) => x.id === el.dataset.specName);
          if (s) { s.name = el.value; this.scheduleSave(); }
        });
      });
      card.querySelectorAll("[data-spec-del]").forEach((btn) => {
        btn.addEventListener("click", () => {
          this.character.specialties = this.character.specialties.filter((x) => x.id !== btn.dataset.specDel);
          this.scheduleSave();
          this.refreshMsiCard("specialties");
          this.updateLiveCounters();
        });
      });
    } else if (kind === "intimacies") {
      card.querySelectorAll("[data-int-intensity]").forEach((el) => {
        el.addEventListener("change", () => {
          const it = this.character.intimacies.find((x) => x.id === el.dataset.intIntensity);
          if (it) { it.intensity = el.value; this.scheduleSave(); }
        });
      });
      card.querySelectorAll("[data-int-type]").forEach((el) => {
        el.addEventListener("change", () => {
          const it = this.character.intimacies.find((x) => x.id === el.dataset.intType);
          if (it) { it.type = el.value; this.scheduleSave(); }
        });
      });
      card.querySelectorAll("[data-int-text]").forEach((el) => {
        el.addEventListener("input", () => {
          const it = this.character.intimacies.find((x) => x.id === el.dataset.intText);
          if (it) { it.text = el.value; this.scheduleSave(); }
        });
      });
      card.querySelectorAll("[data-int-del]").forEach((btn) => {
        btn.addEventListener("click", () => {
          this.character.intimacies = this.character.intimacies.filter((x) => x.id !== btn.dataset.intDel);
          this.scheduleSave();
          this.refreshMsiCard("intimacies");
        });
      });
    }
  }

  applySectionOrderToDom({ highlightId = null, scrollToId = null } = {}) {
    const container = this.root.querySelector("#sheet-sections-container");
    if (!container || !this.character) return;
    const order = normalizeSectionOrder(this.character.sectionOrder);
    this.character.sectionOrder = order;

    const shellsById = new Map();
    container.querySelectorAll(":scope > .sheet-section-shell").forEach((el) => {
      shellsById.set(el.dataset.sectionId, el);
    });

    order.forEach((secId, idx) => {
      const shell = shellsById.get(secId);
      if (!shell) return;
      container.appendChild(shell);
      const upBtn = shell.querySelector('[data-section-move][data-dir="-1"]');
      const downBtn = shell.querySelector('[data-section-move][data-dir="1"]');
      if (upBtn) upBtn.disabled = idx === 0;
      if (downBtn) downBtn.disabled = idx === order.length - 1;
    });

    const hasCustomOrder = !order.every((id, idx) => id === DEFAULT_SECTION_ORDER[idx]);
    const resetBtn = this.root.querySelector("#btn-reset-layout");
    if (resetBtn) {
      resetBtn.classList.toggle("hidden", !hasCustomOrder && !this.compactReorderMode);
    }

    if (highlightId) {
      const movedShell = shellsById.get(highlightId);
      if (movedShell) {
        movedShell.classList.remove("just-moved");
        void movedShell.offsetWidth;
        movedShell.classList.add("just-moved");
        setTimeout(() => movedShell.classList.remove("just-moved"), 650);
      }
    }

    if (scrollToId) {
      const targetShell = shellsById.get(scrollToId);
      targetShell?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }

  moveSection(secId, delta) {
    const order = normalizeSectionOrder(this.character.sectionOrder);
    const idx = order.indexOf(secId);
    const nextIdx = idx + delta;
    if (idx < 0 || nextIdx < 0 || nextIdx >= order.length) return;
    [order[idx], order[nextIdx]] = [order[nextIdx], order[idx]];
    this.character.sectionOrder = order;
    this.applySectionOrderToDom({ highlightId: secId, scrollToId: secId });
    this.scheduleSave();
  }

  setCompactReorderMode(enabled) {
    this.compactReorderMode = Boolean(enabled);
    const container = this.root.querySelector("#sheet-sections-container");
    const banner = this.root.querySelector("#rearrange-banner");
    const toggleBtn = this.root.querySelector("#btn-toggle-reorder-mode");
    const resetBtn = this.root.querySelector("#btn-reset-layout");
    if (container) container.classList.toggle("is-rearrange-mode", this.compactReorderMode);
    if (banner) banner.classList.toggle("hidden", !this.compactReorderMode);
    if (toggleBtn) {
      toggleBtn.classList.toggle("btn-primary", this.compactReorderMode);
      toggleBtn.classList.toggle("btn-secondary", !this.compactReorderMode);
      toggleBtn.textContent = this.compactReorderMode ? "✓ Done Rearranging" : "↕ Rearrange";
    }
    if (resetBtn) {
      const order = normalizeSectionOrder(this.character?.sectionOrder);
      const hasCustomOrder = !order.every((id, idx) => id === DEFAULT_SECTION_ORDER[idx]);
      resetBtn.classList.toggle("hidden", !hasCustomOrder && !this.compactReorderMode);
    }
  }

  bindSectionReorderEvents() {
    this.root.querySelector("#btn-toggle-reorder-mode")?.addEventListener("click", () => {
      this.setCompactReorderMode(!this.compactReorderMode);
    });
    this.root.querySelector("#btn-rearrange-done")?.addEventListener("click", () => {
      this.setCompactReorderMode(false);
    });
    this.root.querySelector("#btn-reset-layout")?.addEventListener("click", () => {
      this.character.sectionOrder = [...DEFAULT_SECTION_ORDER];
      this.applySectionOrderToDom();
      this.scheduleSave();
      this.showToast("Reset section layout to default.");
    });

    // Up / Down buttons
    this.root.querySelectorAll("[data-section-move]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (btn.disabled) return;
        this.moveSection(btn.dataset.sectionMove, Number(btn.dataset.dir));
      });
    });

    // Pointer-based Drag-and-Drop (works seamlessly on Desktop Mouse + Mobile Touch)
    const container = this.root.querySelector("#sheet-sections-container");
    if (!container) return;

    container.querySelectorAll("[data-section-drag]").forEach((handle) => {
      handle.addEventListener("pointerdown", (e) => {
        if (e.pointerType === "mouse" && e.button !== 0) return;
        const secId = handle.dataset.sectionDrag;
        const shell = handle.closest(".sheet-section-shell");
        if (!shell || !secId) return;

        e.preventDefault();
        try {
          handle.setPointerCapture(e.pointerId);
        } catch {
          // Ignore capture failures on synthetic events
        }

        const shellRect = shell.getBoundingClientRect();
        const label = handle.querySelector(".section-move-label")?.textContent || secId;

        // Floating drag ghost following pointer
        const ghost = document.createElement("div");
        ghost.className = "section-drag-ghost";
        ghost.innerHTML = `<span class="drag-grip" aria-hidden="true">⋮⋮</span> <strong>${escapeHtml(label)}</strong>`;
        const ghostWidth = Math.min(shellRect.width, window.innerWidth - 24);
        ghost.style.width = `${ghostWidth}px`;
        ghost.style.left = `${Math.max(12, Math.min(shellRect.left, window.innerWidth - ghostWidth - 12))}px`;
        ghost.style.top = `${e.clientY - 22}px`;
        document.body.appendChild(ghost);

        // Zero-height glowing drop indicator line between sections
        const indicator = document.createElement("div");
        indicator.className = "section-drop-indicator";

        shell.classList.add("is-dragging");
        document.body.classList.add("is-dragging-section");

        let lastClientY = e.clientY;
        let currentTargetIdx = -1;
        let scrollRaf = null;

        const updateDropTarget = (clientY) => {
          ghost.style.top = `${clientY - 22}px`;
          const shells = Array.from(container.querySelectorAll(":scope > .sheet-section-shell"));
          let insertIdx = shells.length;
          for (let i = 0; i < shells.length; i++) {
            const rect = shells[i].getBoundingClientRect();
            const mid = rect.top + rect.height / 2;
            if (clientY < mid) {
              insertIdx = i;
              break;
            }
          }
          currentTargetIdx = insertIdx;
          const refNode = shells[insertIdx] || null;
          if (indicator.nextSibling !== refNode || indicator.parentNode !== container) {
            container.insertBefore(indicator, refNode);
          }
        };

        const autoScrollStep = () => {
          const edge = 75;
          let delta = 0;
          if (lastClientY < edge) {
            delta = -Math.ceil(((edge - lastClientY) / edge) * 16);
          } else if (lastClientY > window.innerHeight - edge) {
            delta = Math.ceil(((lastClientY - (window.innerHeight - edge)) / edge) * 16);
          }
          if (delta !== 0) {
            window.scrollBy(0, delta);
            updateDropTarget(lastClientY);
          }
          scrollRaf = requestAnimationFrame(autoScrollStep);
        };

        updateDropTarget(e.clientY);
        scrollRaf = requestAnimationFrame(autoScrollStep);

        const onMove = (ev) => {
          lastClientY = ev.clientY;
          updateDropTarget(ev.clientY);
        };

        const cleanup = () => {
          if (scrollRaf) cancelAnimationFrame(scrollRaf);
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onUp);
          window.removeEventListener("pointercancel", onCancel);
          window.removeEventListener("keydown", onKey);
          shell.classList.remove("is-dragging");
          document.body.classList.remove("is-dragging-section");
          ghost.remove();
          indicator.remove();
          this._activeDragCleanup = null;
        };

        const onUp = () => {
          const targetIdx = currentTargetIdx;
          cleanup();
          if (targetIdx < 0) return;

          const order = normalizeSectionOrder(this.character.sectionOrder);
          const fromIdx = order.indexOf(secId);
          if (fromIdx < 0) return;

          const adjustedTarget = fromIdx < targetIdx ? targetIdx - 1 : targetIdx;
          if (adjustedTarget === fromIdx) return;

          order.splice(fromIdx, 1);
          order.splice(adjustedTarget, 0, secId);
          this.character.sectionOrder = order;
          this.applySectionOrderToDom({ highlightId: secId });
          this.scheduleSave();
        };

        const onCancel = () => cleanup();
        const onKey = (ev) => {
          if (ev.key === "Escape") cleanup();
        };

        this._activeDragCleanup = cleanup;
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
        window.addEventListener("pointercancel", onCancel);
        window.addEventListener("keydown", onKey);
      });
    });
  }

  promptXpEntry(kind) {
    const verb = kind === "spend" ? "spend" : "award";
    const amtRaw = prompt(`How much XP to ${verb}?`, kind === "spend" ? "8" : "5");
    if (amtRaw === null) return;
    const amount = Math.max(1, parseInt(amtRaw, 10) || 0);
    if (!amount) return;
    const splatName = this.character.splatName || "Splat";
    const poolRaw = prompt(`Pool: type "regular" or "${splatName.toLowerCase()}" (splat):`, "regular");
    if (poolRaw === null) return;
    const p = poolRaw.trim().toLowerCase();
    const pool = p === "" || p.startsWith("reg") || p === "xp" ? "regular" : "splat";
    const note = prompt(
      kind === "spend" ? "What did you purchase? (e.g., Bought Stone-Flayer Touch Sub-Charm)" : "Session / source note (e.g., Session 4):",
      ""
    );
    if (note === null) return;
    if (!Array.isArray(this.character.xpLog)) this.character.xpLog = [];
    this.character.xpLog.unshift({
      id: makeId("xp"),
      date: new Date().toISOString().slice(0, 10),
      kind,
      pool,
      amount,
      note: note.trim(),
    });
    this.scheduleSave();
    this.render();
    this.showToast(`${kind === "spend" ? "Spent" : "Awarded"} ${amount} ${pool === "splat" ? splatName + " XP" : "XP"}.`);
  }

  // ---- Charm Picker Modal ----
  async openPickerModal() {
    const modal = this.root.querySelector("#picker-modal");
    const srcSelect = this.root.querySelector("#picker-source-select");
    const sources = this.getAllPickerSources();

    srcSelect.innerHTML = sources
      .map(
        (s) =>
          `<option value="${escapeHtml(s.sourceKey)}">${escapeHtml(s.name)} (${escapeHtml(CATEGORY_LABELS[s.category] || s.category)})${s.isCustom ? " ★" : ""}</option>`
      )
      .join("");

    // Default to character's current splat
    const defaultSrc =
      sources.find((s) => s.sourceKey === this.character.splatKey) || sources[0];
    if (defaultSrc) {
      srcSelect.value = defaultSrc.sourceKey;
      modal.classList.remove("hidden");
      await this.loadPickerSource(defaultSrc);
    } else {
      modal.classList.remove("hidden");
      this.root.querySelector("#picker-results").innerHTML =
        `<div class="empty-state">No data sources available.</div>`;
    }
  }

  async loadPickerSource(src) {
    this.pickerSource = src;
    const resultsEl = this.root.querySelector("#picker-results");
    resultsEl.innerHTML = `<div class="empty-state">Loading ${escapeHtml(src.name)}...</div>`;

    try {
      const data = await this.dm.loadSource(src);
      this.pickerPackData = data;
      this.pickerExpandedArtifacts = new Set();
      const { entries, groups } = this.dm.extractEntries(data);
      this.pickerEntries = entries.map((e) => ({
        ...e,
        sourceName: src.name,
        category: data.category,
      }));

      const groupSelect = this.root.querySelector("#picker-group-select");
      groupSelect.innerHTML = `<option value="ALL">All Groups (${groups.length})</option>`;
      for (const g of groups) {
        const opt = document.createElement("option");
        opt.value = g;
        opt.textContent = g;
        groupSelect.appendChild(opt);
      }

      this.root.querySelector("#picker-search").value = "";
      this.root.querySelector("#picker-essence-select").value = "ALL";
      this.filterPicker();
    } catch (err) {
      resultsEl.innerHTML = `<div class="empty-state">Error: ${escapeHtml(err.message)}</div>`;
    }
  }

  filterPicker() {
    const q = (this.root.querySelector("#picker-search")?.value || "").trim().toLowerCase();
    const grp = this.root.querySelector("#picker-group-select")?.value || "ALL";
    const ess = this.root.querySelector("#picker-essence-select")?.value || "ALL";

    this.pickerFiltered = this.pickerEntries.filter((entry) => {
      if (grp !== "ALL" && entry.group !== grp) return false;
      if (ess !== "ALL") {
        const eMin = entry.mins?.essence;
        const target = Number(ess);
        if (target === 5) {
          if (!eMin || eMin < 5) return false;
        } else if (eMin !== target) {
          return false;
        }
      }
      if (q) {
        const hay = [
          entry.name,
          entry.group,
          entry.description,
          (entry.keywords || []).join(" "),
          (entry.prerequisites || []).join(" "),
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    this.pickerVisible = 50;
    this.renderPickerResults();
  }

  bindCharmListEvents() {
    // Expand / Collapse All button
    this.root.querySelector("#btn-toggle-all-charms")?.addEventListener("click", () => {
      const list = this.character?.charms || [];
      if (!list.length) return;
      const allExpanded = list.every((ch) => this.expandedCharms.has(ch.uid));
      if (allExpanded) {
        this.expandedCharms.clear();
      } else {
        for (const ch of list) this.expandedCharms.add(ch.uid);
      }
      this.refreshCharmsSection();
    });

    // Per-page selector
    this.root.querySelector("#charm-page-size")?.addEventListener("change", (e) => {
      const nextSize = Number(e.target.value);
      if (!CHARM_PAGE_SIZES.includes(nextSize)) return;
      this.charmPageSize = nextSize;
      this.charmPage = 1;
      try {
        localStorage.setItem(CHARM_PAGE_SIZE_STORAGE_KEY, String(nextSize));
      } catch {
        // Ignore storage restrictions
      }
      this.refreshCharmsSection();
    });

    // Pagination buttons (top & bottom)
    this.root.querySelectorAll("[data-charm-page]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (btn.disabled) return;
        const target = Number(btn.dataset.charmPage);
        if (!Number.isFinite(target)) return;
        this.charmPage = target;
        this.refreshCharmsSection({ scrollToTop: btn.dataset.charmPageScroll === "1" });
      });
    });

    // Individual charm collapse/expand (click chevron/title or anywhere on the 2-line summary except action buttons)
    const toggleCharm = (uid, summaryEl) => {
      if (!uid) return;
      if (this.expandedCharms.has(uid)) {
        this.expandedCharms.delete(uid);
      } else {
        this.expandedCharms.add(uid);
      }
      const card = summaryEl?.closest(".sheet-charm-card");
      if (card) {
        const expanded = this.expandedCharms.has(uid);
        card.classList.toggle("is-expanded", expanded);
        card.classList.toggle("is-collapsed", !expanded);
        const toggleBtn = card.querySelector(".charm-toggle-btn");
        if (toggleBtn) {
          toggleBtn.setAttribute("aria-expanded", String(expanded));
          toggleBtn.title = expanded ? "Collapse charm details" : "Expand charm details";
          const chev = toggleBtn.querySelector(".charm-chevron");
          if (chev) chev.textContent = expanded ? "▾" : "▸";
        }
      }
      const toggleAllBtn = this.root.querySelector("#btn-toggle-all-charms");
      if (toggleAllBtn) {
        const list = this.character?.charms || [];
        const allExpanded = list.length > 0 && list.every((ch) => this.expandedCharms.has(ch.uid));
        toggleAllBtn.textContent = allExpanded ? "Collapse All" : "Expand All";
      }
    };

    this.root.querySelectorAll("[data-charm-summary]").forEach((summaryEl) => {
      summaryEl.addEventListener("click", (e) => {
        if (e.target.closest(".charm-head-actions")) return;
        toggleCharm(summaryEl.dataset.charmSummary, summaryEl);
      });
    });

    // Individual Key / Sub-Charm collapse/expand
    this.root.querySelectorAll("[data-toggle-alt]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const altKey = btn.dataset.toggleAlt;
        const row = btn.closest(".alt-sheet-row");
        const currentlyExpanded = row ? row.classList.contains("is-expanded") : false;
        const nextExpanded = !currentlyExpanded;
        this.toggledAltStates.set(altKey, nextExpanded);
        if (row) {
          row.classList.toggle("is-expanded", nextExpanded);
          row.classList.toggle("is-collapsed", !nextExpanded);
        }
        btn.setAttribute("aria-expanded", String(nextExpanded));
        const chev = btn.querySelector(".alt-chevron");
        if (chev) chev.textContent = nextExpanded ? "▾" : "▸";
      });
    });

    // Toggle Favorite for Combat Quick-Ref
    this.root.querySelectorAll("[data-fav-charm]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const ch = this.character.charms.find((x) => x.uid === btn.dataset.favCharm);
        if (!ch) return;
        ch.isFavorite = !ch.isFavorite;
        this.scheduleSave();
        this.refreshCharmsSection();
      });
    });

    // Remove base charm
    this.root.querySelectorAll("[data-remove-charm]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const uid = btn.dataset.removeCharm;
        this.character.charms = this.character.charms.filter((ch) => ch.uid !== uid);
        this.expandedCharms.delete(uid);
        this.scheduleSave();
        this.refreshCharmsSection();
      });
    });

    // Buy built-in Sub-Charm / Key
    this.root.querySelectorAll("[data-alt-buy-charm]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const ch = this.character.charms.find((x) => x.uid === btn.dataset.altBuyCharm);
        if (!ch) return;
        const alt = (ch.formsOrAlternates || [])[Number(btn.dataset.altBuyIdx)];
        if (!alt) return;
        if (!Array.isArray(ch.purchasedAlternates)) ch.purchasedAlternates = [];
        ch.purchasedAlternates.push({
          uid: makeId("alt"),
          name: alt.name,
          label: alt.label || this.splatData?.exaltTypeInfo?.alternateFormLabel || "Sub-Charm",
          cost: alt.cost || "",
          prerequisites: alt.prerequisites || "",
          description: alt.description || "",
        });
        if (btn.dataset.altResetKey) {
          this.toggledAltStates.delete(btn.dataset.altResetKey);
        }
        this.scheduleSave();
        this.refreshCharmsSection();
        this.showToast(`Added ${alt.label || this.splatData?.exaltTypeInfo?.alternateFormLabel || "Sub-Charm"}: "${alt.name}".`);
      });
    });

    // Remove purchased Sub-Charm / Key
    this.root.querySelectorAll("[data-alt-remove-charm]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const ch = this.character.charms.find((x) => x.uid === btn.dataset.altRemoveCharm);
        if (!ch) return;
        ch.purchasedAlternates = (ch.purchasedAlternates || []).filter(
          (a) => a.uid !== btn.dataset.altRemoveUid
        );
        if (btn.dataset.altResetKey) {
          this.toggledAltStates.delete(btn.dataset.altResetKey);
        }
        this.scheduleSave();
        this.refreshCharmsSection();
      });
    });

    // Add custom Sub-Charm / Key to any owned charm
    this.root.querySelectorAll("[data-add-custom-alt]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const ch = this.character.charms.find((x) => x.uid === btn.dataset.addCustomAlt);
        if (!ch) return;
        const altLbl = this.splatData?.exaltTypeInfo?.alternateFormLabel || "Sub-Charm";
        const name = prompt(`Name of ${altLbl} for "${ch.name}":`);
        if (!name || !name.trim()) return;
        const moteCost = prompt("Mote / WP surcharge (optional, e.g. +2m):", "") || "";
        const desc = prompt("Effect description (optional):", "") || "";

        if (!Array.isArray(ch.purchasedAlternates)) ch.purchasedAlternates = [];
        ch.purchasedAlternates.push({
          uid: makeId("alt"),
          name: name.trim(),
          label: altLbl,
          cost: moteCost.trim(),
          prerequisites: "",
          description: desc.trim(),
        });
        this.expandedCharms.add(ch.uid);
        this.scheduleSave();
        this.refreshCharmsSection();
        this.showToast(`Added ${altLbl}: "${name.trim()}".`);
      });
    });
  }

  addCharmToCharacter(item, selectedAlts = []) {
    const purchasedAlternates = selectedAlts.map((alt) => ({
      uid: makeId("alt"),
      name: alt.name,
      label: alt.label || this.splatData?.exaltTypeInfo?.alternateFormLabel || "Sub-Charm",
      cost: alt.cost || "",
      prerequisites: alt.prerequisites || "",
      description: alt.description || "",
    }));

    this.character.charms.push({
      ...item,
      uid: makeId("ch"),
      formsOrAlternates: Array.isArray(item.formsOrAlternates) ? item.formsOrAlternates : [],
      purchasedAlternates,
      isFavorite: false,
      isExcellency: (item.keywords || []).includes("Excellency"),
    });
    this.scheduleSave();
    this.refreshCharmsSection();
    this.renderPickerResults();
    const altLbl = this.splatData?.exaltTypeInfo?.alternateFormLabel || "Sub-Charm";
    const altNote = purchasedAlternates.length ? ` (+${purchasedAlternates.length} ${altLbl}${purchasedAlternates.length === 1 ? "" : "s"})` : "";
    this.showToast(`Added "${item.name}"${altNote}.`);
  }

  buildPickerRow(item) {
    const existingCount = this.character.charms.filter(
      (ch) => ch.id === item.id && ch.group === item.group
    ).length;
    const check = checkCharmMinimums(item, this.character, this.splatData);
    const alts = item.formsOrAlternates || [];
    const altLabel = this.splatData?.exaltTypeInfo?.alternateFormLabel || "Sub-Charm";
    const subCount = alts.length;

    const altsPickerHtml = subCount
      ? `<div class="picker-alts">
          <div class="alt-section-label">Premade ${escapeHtml(altLabel)}s (optional — check to include):</div>
          ${alts
            .map((alt, idx) => {
              const meta = [];
              if (alt.prerequisites) meta.push(alt.prerequisites);
              else if (alt.mins?.essence) meta.push(`Essence ${alt.mins.essence}`);
              if (alt.cost) meta.push(alt.cost);
              return `
                <label class="picker-alt-option">
                  <input type="checkbox" class="picker-alt-cb" data-alt-idx="${idx}" />
                  <div>
                    <strong>Sub-Charm: ${escapeHtml(alt.name)}</strong>
                    ${meta.length ? `<span class="muted small"> (${escapeHtml(meta.join(" · "))})</span>` : ""}
                    ${alt.description ? `<div class="muted small">${escapeHtml(alt.description.slice(0, 140))}${alt.description.length > 140 ? "…" : ""}</div>` : ""}
                  </div>
                </label>
              `;
            })
            .join("")}
        </div>`
      : "";

    const row = document.createElement("div");
    row.className = "picker-item";
    row.innerHTML = `
      <div class="picker-item-main">
        <div class="picker-item-head">
          <strong>${escapeHtml(item.name)}</strong>
          <span class="entry-group-pill">${escapeHtml(item.group)}</span>
          <span class="min-badge ${check.met ? "met" : "unmet"}"${check.matchedAbility ? ` title="Checked via ${escapeHtml(check.matchedAbility)}"` : ""}>${escapeHtml(check.reason)}</span>
          ${subCount > 0 ? `<span class="keyword-pill">${subCount} ${escapeHtml(altLabel)}${subCount === 1 ? "" : "s"}</span>` : ""}
        </div>
        <div class="muted small">
          ${item.cost ? `Cost: ${escapeHtml(item.cost)} · ` : ""}
          ${item.type ? `${escapeHtml(item.type)} · ` : ""}
          ${item.duration ? `${escapeHtml(item.duration)}` : ""}
          ${item.prerequisites?.length ? ` · Prereqs: ${escapeHtml(item.prerequisites.join(", "))}` : ""}
        </div>
        ${item.description ? `<div class="picker-desc">${escapeHtml(item.description.slice(0, 220))}${item.description.length > 220 ? "…" : ""}</div>` : ""}
        ${altsPickerHtml}
      </div>
      <button type="button" class="btn btn-primary btn-sm picker-add-btn">
        ${existingCount > 0 ? `Add Another (${existingCount})` : "+ Add"}
      </button>
    `;
    row.querySelector(".picker-add-btn").addEventListener("click", () => {
      const checked = Array.from(row.querySelectorAll(".picker-alt-cb:checked")).map(
        (cb) => alts[Number(cb.dataset.altIdx)]
      );
      this.addCharmToCharacter(item, checked);
    });
    return row;
  }

  getPickerAccordionMeta(packData) {
    const cat = packData?.category;
    if (cat === "artifact") {
      const map = new Map();
      for (const [name, meta] of Object.entries(packData.artifacts || {})) {
        const parts = [];
        if (meta.material) parts.push(meta.material);
        if (meta.type) parts.push(meta.type);
        map.set(name, parts.join(" · "));
      }
      return { parents: map, parentSingular: "artifact", parentPlural: "artifacts", childSingular: "Evocation", childPlural: "Evocations" };
    }
    if (cat === "martialArt" || cat === "sma") {
      const map = new Map();
      for (const [name, meta] of Object.entries(packData.styles || {})) {
        const parts = [];
        if (meta.weapons) parts.push(meta.weapons);
        if (meta.isHomebrew) parts.push("Homebrew");
        map.set(name, parts.join(" · "));
      }
      return {
        parents: map,
        parentSingular: cat === "sma" ? "Sidereal Martial Art" : "Martial Art",
        parentPlural: cat === "sma" ? "Sidereal Martial Arts" : "Martial Arts",
        childSingular: "Charm",
        childPlural: "Charms",
      };
    }
    if (cat === "spellPack") {
      const map = new Map();
      const sys = packData.magicSystem || "Sorcery";
      for (const tierObj of packData.tiers || []) {
        map.set(`Tier ${tierObj.tier}: ${tierObj.name}`, sys);
      }
      return { parents: map, parentSingular: "circle", parentPlural: "circles", childSingular: "Spell", childPlural: "Spells" };
    }
    return null;
  }

  renderPickerGroupedAccordion() {
    const resultsEl = this.root.querySelector("#picker-results");
    const countEl = this.root.querySelector("#picker-count");
    const info = this.getPickerAccordionMeta(this.pickerPackData);
    if (!info) return;

    const q = (this.root.querySelector("#picker-search")?.value || "").trim().toLowerCase();
    const grp = this.root.querySelector("#picker-group-select")?.value || "ALL";

    const grouped = new Map();
    for (const item of this.pickerFiltered) {
      if (!grouped.has(item.group)) grouped.set(item.group, []);
      grouped.get(item.group).push(item);
    }

    const parentNames = Array.from(grouped.keys());
    countEl.textContent = `Showing ${parentNames.length} ${info.parentPlural} (${this.pickerFiltered.length} ${info.childPlural.toLowerCase()}) — click a ${info.parentSingular} to expand its ${info.childPlural}`;

    if (!parentNames.length) {
      resultsEl.innerHTML = `<div class="empty-state">No matching ${info.parentPlural} or ${info.childPlural.toLowerCase()}.</div>`;
      return;
    }

    const frag = document.createDocumentFragment();
    for (const parentName of parentNames) {
      const items = grouped.get(parentName) || [];
      const subtitle = info.parents.get(parentName) || "";
      const autoExpand = Boolean(q) || grp !== "ALL";
      const isExpanded = autoExpand || this.pickerExpandedArtifacts.has(parentName);
      const ownedCount = this.character.charms.filter((c) => c.group === parentName).length;

      const wrapper = document.createElement("div");
      wrapper.className = `artifact-card ${isExpanded ? "expanded" : ""}`;

      const headerBtn = document.createElement("button");
      headerBtn.type = "button";
      headerBtn.className = "artifact-header";
      headerBtn.innerHTML = `
        <div class="artifact-header-main">
          <span class="artifact-chevron">${isExpanded ? "▾" : "▸"}</span>
          <div>
            <strong class="artifact-name">${escapeHtml(parentName)}</strong>
            ${subtitle ? `<span class="muted small"> · ${escapeHtml(subtitle)}</span>` : ""}
          </div>
        </div>
        <div style="display:flex; gap:0.4rem; align-items:center;">
          ${ownedCount > 0 ? `<span class="keyword-pill">${ownedCount} Owned</span>` : ""}
          <span class="entry-group-pill">${items.length} ${items.length === 1 ? info.childSingular : info.childPlural}</span>
        </div>
      `;

      headerBtn.addEventListener("click", () => {
        if (this.pickerExpandedArtifacts.has(parentName)) {
          this.pickerExpandedArtifacts.delete(parentName);
        } else {
          this.pickerExpandedArtifacts.add(parentName);
        }
        this.renderPickerGroupedAccordion();
      });

      wrapper.appendChild(headerBtn);

      if (isExpanded) {
        const body = document.createElement("div");
        body.className = "artifact-body";
        for (const item of items) {
          body.appendChild(this.buildPickerRow(item));
        }
        wrapper.appendChild(body);
      }

      frag.appendChild(wrapper);
    }

    resultsEl.innerHTML = "";
    resultsEl.appendChild(frag);
  }

  renderPickerResults() {
    const cat = this.pickerPackData?.category;
    if (cat === "artifact" || cat === "martialArt" || cat === "sma" || cat === "spellPack") {
      this.renderPickerGroupedAccordion();
      return;
    }

    const resultsEl = this.root.querySelector("#picker-results");
    const countEl = this.root.querySelector("#picker-count");
    const total = this.pickerFiltered.length;
    countEl.textContent = `Showing ${Math.min(this.pickerVisible, total)} of ${total} entries`;

    if (!total) {
      resultsEl.innerHTML = `<div class="empty-state">No matching entries.</div>`;
      return;
    }

    const slice = this.pickerFiltered.slice(0, this.pickerVisible);
    const frag = document.createDocumentFragment();

    for (const item of slice) {
      frag.appendChild(this.buildPickerRow(item));
    }

    resultsEl.innerHTML = "";
    resultsEl.appendChild(frag);

    if (this.pickerVisible < total) {
      const btn = document.createElement("button");
      btn.className = "btn btn-secondary btn-sm";
      btn.style.margin = "0.5rem auto";
      btn.style.display = "block";
      btn.textContent = `Load More (${total - this.pickerVisible} remaining)`;
      btn.addEventListener("click", () => {
        this.pickerVisible += 50;
        this.renderPickerResults();
      });
      resultsEl.appendChild(btn);
    }
  }
}
