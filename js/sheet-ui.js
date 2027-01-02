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
  computeAbilityTagState,
  inferSubAbilityParent,
  getSubAbilityParent,
  computeDerivedStats,
  checkCharmMinimums,
  computeXpSummary,
  computeFreeExcellencies,
  THEME_FIELDS,
  THEME_PRESETS,
  THEME_PRESET_GROUPS,
  getAutoSplatThemeLabel,
  getResolvedTheme,
  applyCharacterTheme,
  isValidHex,
  SHEET_SECTIONS,
  DEFAULT_SECTION_ORDER,
  normalizeSectionOrder,
  DEFAULT_LIST_PAGE_SIZES,
  normalizeListPageSizes,
  isSectionVisibleForCharacter,
  getVisibleSectionOrder,
  getSplatExclusiveSectionId,
  getAvailableSectionsForCharacter,
  createDefaultPages,
  normalizeNotebookPages,
  hasNonIdentityChanges,
  LUNAR_FORM_CATEGORIES,
  SIDEREAL_CONSTELLATIONS,
  DESTINY_STATUSES,
  DEVIL_BODY_VECTORS,
  getDevilBodyVectorExtraDot,
  DEVIL_BODY_POWERS_CATALOG,
  createBlankDevilBody,
  normalizeDevilBody,
  computeDevilBodySummary,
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

    // Character Notebook Edit/Play Mode, pages & pagination state
    this.editMode = false;
    this.compactReorderMode = false;
    this.msiPage = { merits: 1, specialties: 1, intimacies: 1 };
    this._activeDragCleanup = null;
    this._caParentTouched = new Set();

    // Exalt-specific & NPC collapsible card state
    this.expandedLunarForms = new Set();
    this.expandedHybridForms = new Set();
    this.expandedDestinies = new Set();
    this.expandedNpcs = new Set();
    this.npcFilter = "";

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
        this.root.querySelector("#theme-modal")?.classList.add("hidden");
        this.root.querySelector("#portrait-modal")?.classList.add("hidden");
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
    this.editMode = true;
    this.compactReorderMode = false;
    this.expandedLunarForms.clear();
    this.expandedHybridForms.clear();
    this.expandedDestinies.clear();
    this.expandedNpcs.clear();
    this.npcFilter = "";
    this._caParentTouched.clear();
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
    this.editMode = false;
    this.compactReorderMode = false;
    this.expandedLunarForms.clear();
    this.expandedHybridForms.clear();
    this.expandedDestinies.clear();
    this.expandedNpcs.clear();
    this.npcFilter = "";
    this._caParentTouched.clear();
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

  // ---- Notebook Page Helpers ----
  ensureNotebookPages() {
    const c = this.character;
    if (!c) return { pages: [], activePage: null };
    c.pages = normalizeNotebookPages(c.pages, c.sectionOrder);
    if (!c.pages.some((p) => p.id === c.activePageId)) {
      c.activePageId = c.pages[0].id;
    }
    const activePage = c.pages.find((p) => p.id === c.activePageId) || c.pages[0];
    return { pages: c.pages, activePage };
  }

  getActivePageVisibleSections() {
    const { activePage } = this.ensureNotebookPages();
    if (!activePage) return [];
    return activePage.sections.filter((id) => isSectionVisibleForCharacter(id, this.character));
  }

  getSectionPageCount(secId) {
    const { pages } = this.ensureNotebookPages();
    return pages.filter((p) => p.sections.includes(secId)).length;
  }

  hasCustomNotebookLayout() {
    const { pages } = this.ensureNotebookPages();
    if (pages.length !== 1 || pages[0].name !== "Main") return true;
    const vis = this.getActivePageVisibleSections();
    const defVis = DEFAULT_SECTION_ORDER.filter((id) => isSectionVisibleForCharacter(id, this.character));
    return vis.length !== defVis.length || !vis.every((id, idx) => id === defVis[idx]);
  }

  applyLockState(scope = this.root) {
    if (!this.root || !this.character) return;
    const isEditing = Boolean(this.editMode);
    const splatLocked = !isEditing && hasNonIdentityChanges(this.character);

    this.root.classList.toggle("notebook-locked", !isEditing);
    this.root.classList.toggle("notebook-editing", isEditing);

    const sectionsRoot = scope.querySelector("#sheet-sections-container") || scope;
    if (!sectionsRoot) return;

    sectionsRoot
      .querySelectorAll("input, select, textarea, button.dot-btn, button.cf-btn, button.merit-free-btn, button.charm-free-btn, button[data-step]")
      .forEach((el) => {
        if (el.closest('[data-play-interactive="1"]') || el.dataset.playInteractive === "1") {
          return;
        }
        if (el.id === "sheet-splat-select") {
          if (splatLocked) {
            el.disabled = true;
            el.dataset.lockDisabled = "1";
            el.title = "Locked — enter Edit Mode to change Exalt Type";
          } else {
            if (el.dataset.lockDisabled === "1") {
              el.disabled = false;
              delete el.dataset.lockDisabled;
            }
            el.title = "";
          }
          return;
        }

        if (!isEditing) {
          if (el.tagName === "TEXTAREA") {
            el.readOnly = true;
            el.dataset.lockReadonly = "1";
            el.classList.add("is-locked-field");
          } else if (!el.disabled) {
            el.disabled = true;
            el.dataset.lockDisabled = "1";
          }
        } else {
          if (el.dataset.lockReadonly === "1") {
            el.readOnly = false;
            delete el.dataset.lockReadonly;
            el.classList.remove("is-locked-field");
          }
          if (el.dataset.lockDisabled === "1") {
            el.disabled = false;
            delete el.dataset.lockDisabled;
          }
        }
      });

    const lockBadge = this.root.querySelector("#sheet-splat-lock-badge");
    if (lockBadge) {
      lockBadge.classList.toggle("hidden", !splatLocked);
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
    const { pages, activePage } = this.ensureNotebookPages();
    const activePageIdx = pages.findIndex((p) => p.id === activePage.id);

    const info = this.splatData?.exaltTypeInfo || {};
    const presets = this.splatData?.chargenPresets || [];
    const castes = info.castes || {};
    const exaltSources = this.getAllExaltSources();
    const resolvedTheme = getResolvedTheme(c);

    const budget = computeChargenBudget(c, this.splatData);
    const abilityTagState = computeAbilityTagState(c, this.splatData);
    const derived = computeDerivedStats(c, this.splatData);
    const availableSections = getAvailableSectionsForCharacter(c);
    const visibleOrder = this.getActivePageVisibleSections();
    const hasCustomLayout = this.hasCustomNotebookLayout();
    const sectionLabels = Object.fromEntries(SHEET_SECTIONS.map((s) => [s.id, s.label]));
    const splatLocked = !this.editMode && hasNonIdentityChanges(c);

    const sectionHtmlMap = {
      identity: `
        <div class="card sheet-section">
          <div class="identity-layout ${c.portrait ? "has-portrait" : "no-portrait"}">
            <div class="portrait-column ${c.portrait ? "" : "edit-only"}">
              <div class="portrait-frame ${c.portrait ? "has-image" : "is-empty"}" ${
                c.portrait
                  ? `id="btn-portrait-preview" role="button" tabindex="0" title="Click to view full portrait"`
                  : `id="btn-portrait-placeholder" role="button" tabindex="0" title="Upload character portrait"`
              }>
                ${
                  c.portrait
                    ? `<img src="${escapeHtml(c.portrait)}" alt="${escapeHtml(c.name || "Character")} portrait" class="portrait-img" style="object-position: center ${escapeHtml(c.portraitPosition || "center")};" />`
                    : `<div class="portrait-empty-inner">
                        <span class="portrait-empty-icon" aria-hidden="true">🖼</span>
                        <span class="muted small">Upload Portrait</span>
                      </div>`
                }
              </div>
              <input type="file" id="sheet-portrait-input" accept="image/*" hidden />
              <div class="portrait-controls edit-only">
                <div class="portrait-btn-row">
                  <button type="button" id="btn-portrait-upload" class="btn btn-secondary btn-sm">${c.portrait ? "Replace" : "Upload"}</button>
                  ${
                    c.portrait
                      ? `<button type="button" id="btn-portrait-remove" class="btn btn-danger btn-sm" title="Remove portrait" aria-label="Remove portrait">✕</button>`
                      : ""
                  }
                </div>
                ${
                  c.portrait
                    ? `<div class="portrait-pos-row" role="group" aria-label="Portrait crop alignment">
                        ${[
                          ["top", "Top"],
                          ["center", "Mid"],
                          ["bottom", "Bot"],
                        ]
                          .map(
                            ([pos, lbl]) =>
                              `<button type="button" class="btn btn-sm portrait-pos-btn ${(c.portraitPosition || "center") === pos ? "btn-primary" : "btn-secondary"}" data-portrait-pos="${pos}" title="Align portrait crop to ${lbl.toLowerCase()}">${lbl}</button>`
                          )
                          .join("")}
                      </div>`
                    : ""
                }
              </div>
            </div>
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
              <label>
                Exalt Type
                <span id="sheet-splat-lock-badge" class="splat-lock-badge ${splatLocked ? "" : "hidden"}" title="Enter Edit Mode to change Exalt Type">🔒</span>
              </label>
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
                    const casteOpts = c.caste && Array.isArray(castes[c.caste]) ? castes[c.caste] : [];
                    const hasBrawlCaste = casteOpts.includes("Brawl");
                    const supList = hasBrawlCaste && !casteOpts.includes("Martial Arts")
                      ? [...casteOpts, "Martial Arts"]
                      : casteOpts;
                    const supHint = hasBrawlCaste && !casteOpts.includes("Martial Arts")
                      ? `${c.caste} Caste Abilities (+ Martial Arts)`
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
            <div class="identity-stepper-pair">
              <div class="field field-compact">
                <label title="Essence">Ess</label>
                <div class="stepper">
                  <button type="button" class="btn btn-sm" data-step="essence" data-delta="-1" aria-label="Decrease Essence">−</button>
                  <span class="stepper-val" id="val-essence">${c.essence}</span>
                  <button type="button" class="btn btn-sm" data-step="essence" data-delta="1" aria-label="Increase Essence">+</button>
                </div>
              </div>
              <div class="field field-compact">
                <label title="Willpower">WP</label>
                <div class="stepper">
                  <button type="button" class="btn btn-sm" data-step="willpower" data-delta="-1" aria-label="Decrease Willpower">−</button>
                  <span class="stepper-val" id="val-willpower">${c.willpower}</span>
                  <button type="button" class="btn btn-sm" data-step="willpower" data-delta="1" aria-label="Increase Willpower">+</button>
                </div>
              </div>
            </div>
          </div>

          </div>

          <!-- Quick Derived Readout -->
          <div id="derived-strip" class="derived-strip">
            ${this.renderDerivedStripInner(derived)}
          </div>
        </div>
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
          <div class="abilities-grid" style="--abil-rows-3:${Math.ceil(STANDARD_ABILITIES.length / 3)}; --abil-rows-2:${Math.ceil(STANDARD_ABILITIES.length / 2)};">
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
                isSupernal,
                abilityTagState.standardEffective[ab] || null
              );
            }).join("")}
          </div>

          <!-- Custom / Sub-Abilities (Crafts, Martial Arts Styles, etc.) -->
          <div class="sub-section">
            <div class="card-title-row">
              <h3>Sub-Abilities (Craft Specialties, Martial Arts Styles, etc.)</h3>
              <button id="btn-add-custom-ability" class="btn btn-secondary btn-sm edit-only">+ Add Sub-Ability</button>
            </div>
            <div id="custom-abilities-list" class="mini-list">
              ${this.renderCustomAbilitiesList(abilityTagState)}
            </div>
          </div>
        </div>
      `,

      merits: `
        <div class="card sheet-section msi-card" data-msi-card="merits">
          <div class="card-title-row">
            <h2>Merits (<span data-msi-count="merits">${c.merits.length}</span>)</h2>
            <button id="btn-add-merit" class="btn btn-secondary btn-sm edit-only">+ Add Merit</button>
          </div>
          <div data-msi-toolbar="merits">${this.renderMsiToolbar("merits")}</div>
          <div id="merits-list" class="msi-grid msi-grid-3">
            ${this.renderMeritsList()}
          </div>
          <div data-msi-pager="merits">${this.renderMsiPager("merits")}</div>
        </div>
      `,

      specialties: `
        <div class="card sheet-section msi-card" data-msi-card="specialties">
          <div class="card-title-row">
            <h2>Specialties (<span data-msi-count="specialties">${c.specialties.length}</span>)</h2>
            <button id="btn-add-specialty" class="btn btn-secondary btn-sm edit-only">+ Add Specialty</button>
          </div>
          <div data-msi-toolbar="specialties">${this.renderMsiToolbar("specialties")}</div>
          <div id="specialties-list" class="msi-grid msi-grid-3">
            ${this.renderSpecialtiesList()}
          </div>
          <div data-msi-pager="specialties">${this.renderMsiPager("specialties")}</div>
        </div>
      `,

      intimacies: `
        <div class="card sheet-section msi-card" data-msi-card="intimacies" data-play-interactive="1">
          <div class="card-title-row">
            <h2>Intimacies (<span data-msi-count="intimacies">${c.intimacies.length}</span>)</h2>
            <button id="btn-add-intimacy" class="btn btn-secondary btn-sm">+ Add Intimacy</button>
          </div>
          <div data-msi-toolbar="intimacies">${this.renderMsiToolbar("intimacies")}</div>
          <div id="intimacies-list" class="msi-grid msi-grid-2">
            ${this.renderIntimaciesList()}
          </div>
          <div data-msi-pager="intimacies">${this.renderMsiPager("intimacies")}</div>
        </div>
      `,

      npcIntimacies: `
        <div class="card sheet-section" id="sheet-npc-intimacies-section" data-play-interactive="1">
          ${this.renderNpcIntimaciesSectionInner()}
        </div>
      `,

      lunarForms: `
        <div class="card sheet-section" id="sheet-lunar-forms-section">
          ${this.renderLunarFormsSectionInner()}
        </div>
      `,

      resplendentDestinies: `
        <div class="card sheet-section" id="sheet-destinies-section">
          ${this.renderDestiniesSectionInner()}
        </div>
      `,

      devilBody: `
        <div class="card sheet-section" id="sheet-devil-body-section">
          ${this.renderDevilBodySectionInner()}
        </div>
      `,

      charms: `
        <div class="card sheet-section" id="sheet-charms-section">
          <div class="card-title-row">
            <h2>Charms, Spells &amp; Evocations (<span id="sheet-charm-count">${c.charms.length}</span>)</h2>
            <div style="display:flex; gap:0.45rem; flex-wrap:wrap;" class="edit-only">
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
            <div style="display:flex; gap:0.4rem; flex-wrap:wrap;" class="edit-only">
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

          <div class="equip-grid" data-play-interactive="1">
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
              <label for="sheet-notes">General Notes <span class="muted small">(always editable)</span></label>
              <textarea id="sheet-notes" class="input notes-area" data-field="notes" data-play-interactive="1" rows="3" placeholder="Campaign notes, allies, goals, session reminders...">${escapeHtml(c.notes || "")}</textarea>
            </div>
          </div>

          <div class="field" style="margin-top:0.9rem;">
            <label for="sheet-backstory">Backstory</label>
            <textarea id="sheet-backstory" class="input notes-area backstory-area" data-field="backstory" rows="9" placeholder="Full character history, Exaltation story, relationships, and arc...">${escapeHtml(c.backstory || "")}</textarea>
          </div>
        </div>
      `,
    };

    const orderedSectionsHtml = visibleOrder.length
      ? visibleOrder
          .map((secId, idx) => {
            const bodyHtml = sectionHtmlMap[secId] || "";
            const label = sectionLabels[secId] || secId;
            return `
              <div class="sheet-section-shell" data-section-id="${escapeHtml(secId)}">
                <div class="section-move-bar edit-only">
                  <button
                    type="button"
                    class="section-drag-handle"
                    data-section-drag="${escapeHtml(secId)}"
                    title="Drag to reorder section on this page"
                    aria-label="Drag ${escapeHtml(label)} to reorder"
                  >
                    <span class="drag-grip" aria-hidden="true">⋮⋮</span>
                    <span class="section-move-label">${escapeHtml(label)}</span>
                  </button>
                  <div class="section-move-btns">
                    <button type="button" class="btn btn-secondary btn-sm section-move-btn" data-section-move="${escapeHtml(secId)}" data-dir="-1" ${idx === 0 ? "disabled" : ""} title="Move section up" aria-label="Move ${escapeHtml(label)} up">↑</button>
                    <button type="button" class="btn btn-secondary btn-sm section-move-btn" data-section-move="${escapeHtml(secId)}" data-dir="1" ${idx === visibleOrder.length - 1 ? "disabled" : ""} title="Move section down" aria-label="Move ${escapeHtml(label)} down">↓</button>
                    <button type="button" class="btn btn-danger btn-sm section-move-btn" data-section-remove="${escapeHtml(secId)}" title="Remove section from this page (keeps character data)" aria-label="Remove ${escapeHtml(label)} from this page">✕</button>
                  </div>
                </div>
                <div class="section-shell-body">
                  ${bodyHtml}
                </div>
              </div>
            `;
          })
          .join("")
      : `<div class="card empty-state notebook-empty-page">
          <strong>"${escapeHtml(activePage.name)}" has no sections yet.</strong>
          <div class="muted small" style="margin-top:0.35rem;">
            ${this.editMode ? "Click any section chip above to add it to this page." : 'Switch to <strong>✏️ Edit Mode</strong> to add sections to this page.'}
          </div>
        </div>`;

    const sidebarPagesHtml = pages
      .map((p, idx) => {
        const isActive = p.id === activePage.id;
        const visCount = p.sections.filter((id) => isSectionVisibleForCharacter(id, c)).length;
        return `
          <div class="notebook-page-item ${isActive ? "is-active" : ""}">
            <button
              type="button"
              class="notebook-page-btn ${isActive ? "is-active" : ""}"
              data-nb-select-page="${escapeHtml(p.id)}"
              aria-current="${isActive ? "page" : "false"}"
            >
              <span class="nb-page-name">${escapeHtml(p.name)}</span>
              <span class="nb-page-count">${visCount}</span>
            </button>
            <div class="nb-page-actions edit-only">
              <button type="button" class="btn btn-secondary btn-sm nb-icon-btn" data-nb-rename-page="${escapeHtml(p.id)}" title="Rename page" aria-label="Rename ${escapeHtml(p.name)}">✎</button>
              <button type="button" class="btn btn-secondary btn-sm nb-icon-btn" data-nb-move-page="${escapeHtml(p.id)}" data-dir="-1" ${idx === 0 ? "disabled" : ""} title="Move page up" aria-label="Move ${escapeHtml(p.name)} earlier">↑</button>
              <button type="button" class="btn btn-secondary btn-sm nb-icon-btn" data-nb-move-page="${escapeHtml(p.id)}" data-dir="1" ${idx === pages.length - 1 ? "disabled" : ""} title="Move page down" aria-label="Move ${escapeHtml(p.name)} later">↓</button>
              <button type="button" class="btn btn-danger btn-sm nb-icon-btn" data-nb-del-page="${escapeHtml(p.id)}" ${pages.length <= 1 ? "disabled" : ""} title="Delete page (keeps character data)" aria-label="Delete ${escapeHtml(p.name)}">✕</button>
            </div>
          </div>
        `;
      })
      .join("");

    const sectionChipsHtml = availableSections
      .map((sec) => {
        const onPage = activePage.sections.includes(sec.id);
        const pageCount = this.getSectionPageCount(sec.id);
        const countBadge =
          pageCount === 0
            ? `<span class="chip-meta chip-unused">hidden</span>`
            : pageCount > 1
            ? `<span class="chip-meta">${pageCount} pgs</span>`
            : "";
        return `
          <button
            type="button"
            class="section-toggle-chip ${onPage ? "is-included" : ""}"
            data-page-toggle-section="${escapeHtml(sec.id)}"
            aria-pressed="${onPage ? "true" : "false"}"
            title="${onPage ? "Remove from this page" : "Add to this page"}"
          >
            <span class="chip-mark">${onPage ? "✓" : "+"}</span>
            <span>${escapeHtml(sec.shortLabel || sec.label)}</span>
            ${countBadge}
          </button>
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
          <button
            id="btn-toggle-edit-mode"
            type="button"
            class="btn ${this.editMode ? "btn-primary" : "btn-secondary"} btn-sm edit-mode-toggle-btn"
            aria-pressed="${this.editMode ? "true" : "false"}"
            title="${this.editMode ? "Lock sheet for Play Mode" : "Unlock sheet to edit stats, pages & sections"}"
          >
            ${this.editMode ? "🔒 Lock Sheet (Play)" : "✏️ Edit Mode"}
          </button>
          <button id="btn-print-char" class="btn btn-secondary btn-sm" title="Print current notebook page">🖨 Print / PDF</button>
          <button id="btn-export-char" class="btn btn-secondary btn-sm">Export JSON</button>
          <button id="btn-import-char" class="btn btn-secondary btn-sm">Import JSON</button>
          <input type="file" id="char-import-input" accept=".json,application/json" hidden />
          <button id="btn-delete-char" class="btn btn-danger btn-sm edit-only">Delete</button>
        </div>
        <div class="topbar-status-cluster">
          <span class="mode-status-pill ${this.editMode ? "is-editing" : "is-locked"}">
            ${this.editMode ? "✏️ Edit Mode" : "🔒 Play Mode"}
          </span>
          <span id="sheet-save-status" class="muted small">Saved locally</span>
        </div>
      </div>

      <!-- Sticky Freeform Chargen Budget Bar (Edit Mode Only) -->
      ${
        this.editMode
          ? `<div id="chargen-budget-bar" class="budget-bar">
              ${this.renderBudgetBarInner(budget)}
            </div>`
          : ""
      }

      <!-- Character Notebook Layout (Left Sidebar on Desktop / Compact Top Bar on Mobile) -->
      <div class="notebook-layout">
        <aside class="notebook-sidebar card" aria-label="Notebook Pages & Theme">
          <div class="notebook-sidebar-head">
            <div class="nb-head-title">
              <strong>📓 Pages</strong>
              <span class="muted small">(${pages.length})</span>
            </div>
            <button type="button" id="btn-nb-add-page" class="btn btn-primary btn-sm edit-only" title="Create a new notebook page">+ Page</button>
          </div>

          <nav class="notebook-page-list" aria-label="Character notebook pages">
            ${sidebarPagesHtml}
          </nav>

          <div class="notebook-sidebar-footer">
            <button type="button" id="btn-open-theme-modal" class="btn btn-secondary btn-sm nb-theme-btn" title="Customize character theme colors">
              <span class="nb-theme-dot" style="background:${escapeHtml(resolvedTheme.theme.gold || "#e0b354")};"></span>
              <span>🎨 Theme &amp; Colors</span>
              ${resolvedTheme.hasOverrides || resolvedTheme.isCustomPreset ? `<span class="nb-theme-badge">Custom</span>` : ""}
            </button>
            <div class="nb-edit-footer-btns edit-only">
              <button id="btn-toggle-reorder-mode" type="button" class="btn ${this.compactReorderMode ? "btn-primary" : "btn-secondary"} btn-sm" title="Collapse sections to compact bars for quick drag-and-drop rearranging">
                ${this.compactReorderMode ? "✓ Done Rearranging" : "↕ Compact Reorder"}
              </button>
              <button id="btn-reset-layout" type="button" class="btn btn-secondary btn-sm ${hasCustomLayout ? "" : "hidden"}" title="Reset notebook back to default single Main page">
                Reset Notebook
              </button>
            </div>
          </div>
        </aside>

        <div class="notebook-content">
          <!-- Page Section Editor Bar (Edit Mode Only) -->
          ${
            this.editMode
              ? `<div class="page-sections-editor card">
                  <div class="page-editor-top">
                    <div class="page-editor-title">
                      <strong>Editing Page:</strong>
                      <span class="gold-text">${escapeHtml(activePage.name)}</span>
                      <span class="muted small">(${visibleOrder.length} section${visibleOrder.length === 1 ? "" : "s"})</span>
                    </div>
                    <div class="page-editor-mobile-actions">
                      <button type="button" class="btn btn-secondary btn-sm" data-nb-rename-page="${escapeHtml(activePage.id)}">✎ Rename</button>
                      <button type="button" class="btn btn-secondary btn-sm" data-nb-move-page="${escapeHtml(activePage.id)}" data-dir="-1" ${activePageIdx === 0 ? "disabled" : ""} title="Move page earlier">←</button>
                      <button type="button" class="btn btn-secondary btn-sm" data-nb-move-page="${escapeHtml(activePage.id)}" data-dir="1" ${activePageIdx === pages.length - 1 ? "disabled" : ""} title="Move page later">→</button>
                      <button type="button" class="btn btn-danger btn-sm" data-nb-del-page="${escapeHtml(activePage.id)}" ${pages.length <= 1 ? "disabled" : ""}>Delete Page</button>
                    </div>
                  </div>
                  <div class="section-chips-row" role="group" aria-label="Toggle sections on this page">
                    ${sectionChipsHtml}
                  </div>
                </div>`
              : ""
          }

          <!-- Compact Rearrange Mode Hint Banner -->
          <div id="rearrange-banner" class="rearrange-banner ${this.editMode && this.compactReorderMode ? "" : "hidden"}">
            <span><strong>Rearrange Mode:</strong> Drag any block by <code>⋮⋮</code> or tap <strong>↑ / ↓</strong> to reorder sections on <strong>${escapeHtml(activePage.name)}</strong>.</span>
            <button type="button" id="btn-rearrange-done" class="btn btn-primary btn-sm">Done</button>
          </div>

          <!-- Active Page Sections -->
          <div id="sheet-sections-container" class="sheet-sections-container ${this.editMode && this.compactReorderMode ? "is-rearrange-mode" : ""}">
            ${orderedSectionsHtml}
          </div>
        </div>
      </div>

      <!-- Theme & Colors Modal -->
      <div id="theme-modal" class="modal hidden" role="dialog" aria-modal="true" aria-labelledby="theme-modal-title">
        <div class="modal-backdrop" data-close-theme-modal></div>
        <div class="modal-dialog theme-modal-dialog card">
          <div class="card-title-row">
            <div style="display:flex; align-items:center; gap:0.5rem; flex-wrap:wrap;">
              <h2 id="theme-modal-title">🎨 Theme &amp; Colors</h2>
              <span class="entry-group-pill">${escapeHtml(resolvedTheme.themeLabel)}</span>
              ${resolvedTheme.hasOverrides ? `<span class="keyword-pill">Custom Colors</span>` : ""}
            </div>
            <button type="button" class="btn btn-secondary btn-sm" data-close-theme-modal>Close ✕</button>
          </div>
          <div class="field theme-preset-row">
            <label for="sheet-theme-preset">Theme Preset</label>
            <select id="sheet-theme-preset" class="select">
              <option value="" ${!resolvedTheme.presetKey ? "selected" : ""}>Auto — Match Character Splat (${escapeHtml(getAutoSplatThemeLabel(c))})</option>
              ${THEME_PRESET_GROUPS.map(
                (grp) => `
                <optgroup label="${escapeHtml(grp.label)}">
                  ${grp.keys
                    .filter((k) => Boolean(THEME_PRESETS[k]))
                    .map(
                      (k) =>
                        `<option value="${escapeHtml(k)}" ${resolvedTheme.presetKey === k ? "selected" : ""}>${escapeHtml(THEME_PRESETS[k].label)}</option>`
                    )
                    .join("")}
                </optgroup>`
              ).join("")}
            </select>
          </div>
          <div class="theme-grid" style="margin-top:0.65rem;">
            ${THEME_FIELDS.map(({ key, label }) => {
              const val = resolvedTheme.theme[key] || "#000000";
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
          <div style="margin-top:0.95rem; display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:0.5rem;">
            <span class="muted small">Overrides are saved per character and included in JSON exports.</span>
            <button type="button" id="btn-reset-theme" class="btn btn-secondary btn-sm">Reset to Splat Theme</button>
          </div>
        </div>
      </div>

      <!-- Portrait Preview Lightbox Modal -->
      ${
        c.portrait
          ? `<div id="portrait-modal" class="modal hidden" role="dialog" aria-modal="true" aria-labelledby="portrait-modal-title">
              <div class="modal-backdrop" data-close-portrait-modal></div>
              <div class="modal-dialog portrait-modal-dialog card">
                <div class="card-title-row">
                  <div>
                    <h2 id="portrait-modal-title">${escapeHtml(c.name || "Character Portrait")}</h2>
                    <div class="muted small">${escapeHtml(c.splatName || c.splatId)}${c.caste ? ` · ${escapeHtml(c.caste)}` : ""}${c.concept ? ` · ${escapeHtml(c.concept)}` : ""}</div>
                  </div>
                  <button type="button" class="btn btn-secondary btn-sm" data-close-portrait-modal>Close ✕</button>
                </div>
                <div class="portrait-lightbox-wrap">
                  <img src="${escapeHtml(c.portrait)}" alt="${escapeHtml(c.name || "Character")} portrait" class="portrait-lightbox-img" />
                </div>
              </div>
            </div>`
          : ""
      }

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
    this.applyLockState();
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
        ${pill(
          "Abilities",
          b.abilities.spent,
          b.abilities.target,
          b.abilities.aboveThreeDots > 0 ? ` (+${b.abilities.aboveThreeDots} >3)` : ""
        )}
        ${pill(b.isAttrSplat ? "Caste Attr" : "Caste", b.caste.spent, b.caste.target)}
        ${pill(b.isAttrSplat ? "Fav Attr" : "Favored", b.favored.spent, b.favored.target)}
        ${pill(
          "Merits",
          b.merits.spent,
          b.merits.target,
          b.merits.freeCount > 0 ? ` (+${b.merits.freeCount} free)` : ""
        )}
        ${pill("Specialties", b.specialties.spent, b.specialties.target)}
        ${pill(
          "Charms",
          b.charms.spent,
          b.charms.target,
          b.charms.freeCount > 0 ? ` (+${b.charms.freeCount} free)` : ""
        )}
        ${b.excellencies.target > 0 ? pill("Excellencies", b.excellencies.spent, b.excellencies.target) : ""}
        ${pill("Est. BP", b.bonusPoints.spent, b.bonusPoints.target)}
      </div>
    `;
  }

  renderDerivedStripInner(d) {
    return `
      <div class="derived-item"><span>Personal Motes</span><strong>${d.personalMax}</strong></div>
      <div class="derived-item"><span title="Peripheral Motes">Periph. Motes</span><strong>${d.peripheralMax}</strong></div>
      <div class="derived-item"><span>Parry</span><strong>${d.parry}</strong></div>
      <div class="derived-item"><span>Evasion</span><strong>${d.evasion}</strong></div>
      <div class="derived-item"><span>Resolve</span><strong>${d.resolve}</strong></div>
      <div class="derived-item"><span>Guile</span><strong>${d.guile}</strong></div>
      <div class="derived-item"><span>Nat. Soak</span><strong>${d.naturalSoak}</strong></div>
      <div class="derived-item"><span>Health Levels</span><strong>${d.healthLevels.length}</strong></div>
    `;
  }

  renderTraitRow(
    kind,
    name,
    rating,
    tag,
    showCF,
    minDots,
    maxDots,
    isCasteHint = false,
    isSupernal = false,
    effectiveTagInfo = null
  ) {
    const dotsHtml = [];
    for (let i = 1; i <= maxDots; i++) {
      const filled = i <= rating;
      dotsHtml.push(
        `<button type="button" class="dot-btn ${filled ? "filled" : ""}" data-dot-kind="${kind}" data-dot-name="${escapeHtml(name)}" data-dot-val="${i}" title="Set ${escapeHtml(name)} to ${i}" aria-label="${escapeHtml(name)} ${i}"></button>`
      );
    }

    const isAutoSupernalCaste = Boolean(effectiveTagInfo?.isSupernalCaste);
    const supernalLabel =
      effectiveTagInfo?.supernalLabel ||
      this.splatData?.exaltTypeInfo?.supernalLabel ||
      "Supernal Ability";
    const effTag = effectiveTagInfo?.tag || tag;
    const inheritedFrom = effectiveTagInfo?.inheritedFrom || "";
    const isCasteActive = tag === "caste" || isAutoSupernalCaste;
    const isFavoredActive = !isAutoSupernalCaste && tag === "favored";
    const inheritedCaste = Boolean(!isCasteActive && inheritedFrom && effTag === "caste");
    const inheritedFavored = Boolean(!isCasteActive && !isFavoredActive && inheritedFrom && effTag === "favored");

    const casteTitle = isAutoSupernalCaste
      ? `Automatic Caste (${supernalLabel})`
      : inheritedCaste
      ? `Inherited Caste from ${inheritedFrom} (shared slot — click to mark explicitly)`
      : "Toggle Caste";
    const favoredTitle = isAutoSupernalCaste
      ? `Automatically a Caste Ability while selected as ${supernalLabel}`
      : inheritedFavored
      ? `Inherited Favored from ${inheritedFrom} (shared slot — click to mark explicitly)`
      : "Toggle Favored";

    const cfHtml = showCF
      ? `<div class="cf-group">
          <button type="button" class="cf-btn ${isCasteActive ? "active-caste" : ""} ${isAutoSupernalCaste ? "auto-supernal-caste" : ""} ${inheritedCaste ? "inherited-caste" : ""} ${isCasteHint && !isCasteActive && !inheritedCaste ? "hint-caste" : ""}" data-tag-kind="${kind}" data-tag-name="${escapeHtml(name)}" data-tag-val="caste" title="${escapeHtml(casteTitle)}">C</button>
          <button type="button" class="cf-btn ${isFavoredActive ? "active-favored" : ""} ${inheritedFavored ? "inherited-favored" : ""}" data-tag-kind="${kind}" data-tag-name="${escapeHtml(name)}" data-tag-val="favored" title="${escapeHtml(favoredTitle)}">F</button>
        </div>`
      : "";

    return `
      <div class="trait-row ${isSupernal ? "is-supernal" : ""}">
        <div class="trait-label">
          ${cfHtml}
          <span class="trait-name">${escapeHtml(name)}${isSupernal ? ` <span class="supernal-star" title="${escapeHtml(this.splatData?.exaltTypeInfo?.supernalLabel || "Supernal Ability")}">★</span>` : ""}</span>
        </div>
        <div class="dot-track" data-min="${minDots}">
          ${dotsHtml.join("")}
        </div>
      </div>
    `;
  }

  renderCustomAbilitiesList(abilityTagState = null) {
    const list = this.character.customAbilities || [];
    if (!list.length) {
      return `<div class="muted small">None added (use for Craft disciplines, specific Martial Arts styles, etc.).</div>`;
    }
    const tagState = abilityTagState || computeAbilityTagState(this.character, this.splatData);
    const showCF = !tagState.isAttrSplat;
    const otherParents = STANDARD_ABILITIES.filter((ab) => ab !== "Martial Arts" && ab !== "Craft");

    return list
      .map((ca) => {
        const parent = getSubAbilityParent(ca);
        const eff = tagState.customEffective[ca.id] || { tag: ca.tag || "", ownTag: ca.tag || "", inheritedFrom: "" };
        const inheritedCaste = Boolean(eff.inheritedFrom && eff.tag === "caste" && ca.tag !== "caste");
        const inheritedFavored = Boolean(eff.inheritedFrom && eff.tag === "favored" && ca.tag !== "favored");
        const casteTitle = inheritedCaste
          ? `Inherited Caste from ${eff.inheritedFrom} (shared slot — click to mark explicitly)`
          : parent
          ? `Toggle Caste (shares slot with ${parent}${parent === "Martial Arts" ? " / Brawl" : ""})`
          : "Toggle Caste";
        const favoredTitle = inheritedFavored
          ? `Inherited Favored from ${eff.inheritedFrom} (shared slot — click to mark explicitly)`
          : parent
          ? `Toggle Favored (shares slot with ${parent}${parent === "Martial Arts" ? " / Brawl" : ""})`
          : "Toggle Favored";

        const dots = [1, 2, 3, 4, 5]
          .map(
            (i) =>
              `<button type="button" class="dot-btn ${i <= ca.rating ? "filled" : ""}" data-ca-dot="${escapeHtml(ca.id)}" data-val="${i}"></button>`
          )
          .join("");

        const cfHtml = showCF
          ? `<div class="cf-group">
              <button type="button" class="cf-btn ${ca.tag === "caste" ? "active-caste" : ""} ${inheritedCaste ? "inherited-caste" : ""}" data-ca-tag="${escapeHtml(ca.id)}" data-val="caste" title="${escapeHtml(casteTitle)}">C</button>
              <button type="button" class="cf-btn ${ca.tag === "favored" ? "active-favored" : ""} ${inheritedFavored ? "inherited-favored" : ""}" data-ca-tag="${escapeHtml(ca.id)}" data-val="favored" title="${escapeHtml(favoredTitle)}">F</button>
            </div>`
          : "";

        return `
          <div class="mini-row sub-ability-row" data-ca-row="${escapeHtml(ca.id)}">
            ${cfHtml}
            <select class="select input-sm ca-parent-select" data-ca-parent="${escapeHtml(ca.id)}" aria-label="Parent Ability" title="Linked Parent Ability (shares Caste/Favored slot; Martial Arts inherits from Brawl)">
              <option value="" ${parent === "" ? "selected" : ""}>Standalone</option>
              <option value="Martial Arts" ${parent === "Martial Arts" ? "selected" : ""}>Martial Arts</option>
              <option value="Craft" ${parent === "Craft" ? "selected" : ""}>Craft</option>
              <optgroup label="Other Abilities">
                ${otherParents
                  .map(
                    (ab) => `<option value="${escapeHtml(ab)}" ${parent === ab ? "selected" : ""}>${escapeHtml(ab)}</option>`
                  )
                  .join("")}
              </optgroup>
            </select>
            <input type="text" class="input input-sm ca-name-input" data-ca-name="${escapeHtml(ca.id)}" value="${escapeHtml(ca.name)}" placeholder="e.g., Single Point Style, Weaponsmithing" />
            <div class="dot-track">${dots}</div>
            <button type="button" class="btn btn-danger btn-sm edit-only" data-ca-del="${escapeHtml(ca.id)}">✕</button>
          </div>
        `;
      })
      .join("");
  }

  getSubAbilityOptions() {
    const raw = this.character?.customAbilities;
    if (!Array.isArray(raw)) return [];
    return raw.map((ca, idx) => ({
      value: `sub:${ca.id || idx}`,
      id: ca.id || String(idx),
      name: (ca.name || "").trim() || "Unnamed Sub-Ability",
    }));
  }

  resolveSpecialtyAbilityLabel(sp) {
    const raw = String(sp?.ability || "Melee");
    if (raw.startsWith("sub:")) {
      const sub = this.getSubAbilityOptions().find((x) => x.value === raw);
      if (sub) return sub.name;
      return (sp?.subAbilityLabel || "").trim() || "Sub-Ability";
    }
    return raw;
  }

  getSortedMsiItems(kind) {
    const rawList = this.character?.[kind] || [];
    if (kind === "specialties") {
      return rawList
        .map((item, idx) => ({
          item,
          idx,
          fav: item.isFavorite ? 0 : 1,
          abilityLabel: this.resolveSpecialtyAbilityLabel(item),
        }))
        .sort((a, b) => {
          if (a.fav !== b.fav) return a.fav - b.fav;
          const cmp = a.abilityLabel.localeCompare(b.abilityLabel, undefined, { sensitivity: "base" });
          if (cmp !== 0) return cmp;
          return a.idx - b.idx;
        })
        .map((x) => x.item);
    }
    return [
      ...rawList.filter((x) => Boolean(x.isFavorite)),
      ...rawList.filter((x) => !x.isFavorite),
    ];
  }

  getMsiState(kind) {
    const sorted = this.getSortedMsiItems(kind);
    const total = sorted.length;
    const defaultSize = DEFAULT_LIST_PAGE_SIZES[kind] || 10;
    const rawSize = Number(this.character?.listPageSizes?.[kind]);
    const pageSize = Number.isFinite(rawSize) && rawSize >= 1 ? Math.min(100, Math.floor(rawSize)) : defaultSize;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.max(1, Math.min(totalPages, Number(this.msiPage?.[kind]) || 1));
    this.msiPage[kind] = page;
    const startIdx = (page - 1) * pageSize;
    const endIdx = Math.min(total, startIdx + pageSize);
    return {
      sorted,
      total,
      pageSize,
      totalPages,
      page,
      startIdx,
      endIdx,
      pageItems: sorted.slice(startIdx, endIdx),
    };
  }

  jumpMsiToItem(kind, itemId) {
    const st = this.getMsiState(kind);
    const idx = st.sorted.findIndex((x) => x.id === itemId);
    if (idx >= 0) {
      this.msiPage[kind] = Math.floor(idx / st.pageSize) + 1;
    }
  }

  renderMsiToolbar(kind) {
    const st = this.getMsiState(kind);
    const labelMap = { merits: "Merits", specialties: "Specialties", intimacies: "Intimacies" };
    const rangeBase = st.total > 0 ? `${st.startIdx + 1}–${st.endIdx} of ${st.total}` : "0 items";
    const rangeText =
      kind === "specialties"
        ? `${rangeBase} · Grouped by Ability · ★ Pinned first`
        : `${rangeBase} · ★ Pinned first`;
    return `
      <div class="msi-toolbar" data-play-interactive="1">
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
      <div class="msi-bottom-pager" data-play-interactive="1">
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
      if (rangeEl) {
        const rangeBase = st.total > 0 ? `${st.startIdx + 1}–${st.endIdx} of ${st.total}` : "0 items";
        rangeEl.textContent =
          kind === "specialties"
            ? `${rangeBase} · Grouped by Ability · ★ Pinned first`
            : `${rangeBase} · ★ Pinned first`;
      }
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
    this.applyLockState(this.root.querySelector(`[data-msi-card="${kind}"]`) || this.root);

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
    if (!st.total) return `<div class="muted small msi-empty">No Merits added yet.</div>`;
    return st.pageItems
      .map((m) => {
        const isFree = Boolean(m.isFree);
        const rating = isFree
          ? Math.max(0, Math.floor(Number(m.rating) || 0))
          : Math.max(1, Math.min(5, Math.floor(Number(m.rating) || 1)));
        const dots = [1, 2, 3, 4, 5]
          .map(
            (i) =>
              `<button type="button" class="dot-btn ${i <= rating ? "filled" : ""}" data-merit-dot="${escapeHtml(m.id)}" data-val="${i}" title="${isFree ? `Set ${escapeHtml(m.name || "merit")} to ${i} (click active dot 1 to set 0)` : `Set ${escapeHtml(m.name || "merit")} to ${i}`}" aria-label="${escapeHtml(m.name || "Merit")} ${i} dots"></button>`
          )
          .join("");
        return `
          <div class="mini-row mini-row-stack msi-item-card merit-card ${m.isFavorite ? "is-favorited" : ""} ${isFree ? "is-free-merit" : ""}">
            <div class="mini-row-top">
              <button type="button" class="btn btn-sm fav-btn mini-icon-btn ${m.isFavorite ? "is-fav" : ""}" data-play-interactive="1" data-msi-fav="merits" data-item-id="${escapeHtml(m.id)}" title="${m.isFavorite ? "Unstar (remove from top)" : "Star to show first"}" aria-pressed="${m.isFavorite ? "true" : "false"}">${m.isFavorite ? "★" : "☆"}</button>
              <input type="text" class="input input-sm" data-merit-name="${escapeHtml(m.id)}" value="${escapeHtml(m.name)}" placeholder="Merit name (e.g., Artifact, Hideous)" />
              <button type="button" class="btn btn-danger btn-sm mini-icon-btn edit-only" data-merit-del="${escapeHtml(m.id)}" aria-label="Remove merit">✕</button>
            </div>
            <div class="merit-rating-row">
              <div class="merit-dots-wrap">
                <div class="dot-track" data-min="${isFree ? 0 : 1}">${dots}</div>
                ${
                  isFree
                    ? `<label class="merit-free-rating-wrap" title="Exact dot rating for free merit (0 or any number)">
                        <input type="number" min="0" step="1" inputmode="numeric" class="input input-sm merit-rating-num" data-merit-rating-num="${escapeHtml(m.id)}" value="${rating}" aria-label="Free merit dot rating" />
                        <span class="muted small">•</span>
                      </label>`
                    : ""
                }
              </div>
              <button type="button" class="btn btn-sm merit-free-btn ${isFree ? "is-free" : ""}" data-merit-free="${escapeHtml(m.id)}" aria-pressed="${isFree ? "true" : "false"}" title="${isFree ? "Free Merit (0 chargen/BP cost; click to make paid)" : "Mark as Free Merit (0 chargen/BP cost; allows 0 or any number of dots)"}">Free</button>
            </div>
            <input type="text" class="input input-sm" data-merit-notes="${escapeHtml(m.id)}" value="${escapeHtml(m.notes || "")}" placeholder="Details / notes (optional)" />
          </div>
        `;
      })
      .join("");
  }

  renderSpecialtiesList() {
    const st = this.getMsiState("specialties");
    if (!st.total) return `<div class="muted small msi-empty">No Specialties added yet.</div>`;
    const subAbilities = this.getSubAbilityOptions();
    const subValues = new Set(subAbilities.map((x) => x.value));
    const stdSet = new Set(STANDARD_ABILITIES);

    const buildAbilityOptions = (sp) => {
      const curVal = String(sp.ability || "Melee");
      const missingCustom =
        !stdSet.has(curVal) && !subValues.has(curVal)
          ? `<option value="${escapeHtml(curVal)}" selected>${escapeHtml(this.resolveSpecialtyAbilityLabel(sp))}</option>`
          : "";

      if (subAbilities.length) {
        return `
          ${missingCustom}
          <optgroup label="Standard Abilities">
            ${STANDARD_ABILITIES.map(
              (ab) => `<option value="${escapeHtml(ab)}" ${ab === curVal ? "selected" : ""}>${escapeHtml(ab)}</option>`
            ).join("")}
          </optgroup>
          <optgroup label="Sub-Abilities">
            ${subAbilities
              .map(
                (sub) =>
                  `<option value="${escapeHtml(sub.value)}" ${sub.value === curVal ? "selected" : ""}>${escapeHtml(sub.name)}</option>`
              )
              .join("")}
          </optgroup>
        `;
      }

      return `
        ${missingCustom}
        ${STANDARD_ABILITIES.map(
          (ab) => `<option value="${escapeHtml(ab)}" ${ab === curVal ? "selected" : ""}>${escapeHtml(ab)}</option>`
        ).join("")}
      `;
    };

    return st.pageItems
      .map(
        (sp) => `
        <div class="mini-row mini-row-stack msi-item-card specialty-card ${sp.isFavorite ? "is-favorited" : ""}">
          <div class="mini-row-top">
            <button type="button" class="btn btn-sm fav-btn mini-icon-btn ${sp.isFavorite ? "is-fav" : ""}" data-play-interactive="1" data-msi-fav="specialties" data-item-id="${escapeHtml(sp.id)}" title="${sp.isFavorite ? "Unstar (remove from top)" : "Star to show first"}" aria-pressed="${sp.isFavorite ? "true" : "false"}">${sp.isFavorite ? "★" : "☆"}</button>
            <select class="select input-sm specialty-ability-sel" data-spec-ability="${escapeHtml(sp.id)}" aria-label="Specialty Ability or Sub-Ability">
              ${buildAbilityOptions(sp)}
            </select>
            <button type="button" class="btn btn-danger btn-sm mini-icon-btn edit-only" data-spec-del="${escapeHtml(sp.id)}" aria-label="Remove specialty">✕</button>
          </div>
          <input type="text" class="input input-sm" data-spec-name="${escapeHtml(sp.id)}" value="${escapeHtml(sp.name)}" placeholder="Specialty (e.g., Daiklaves, Weaponsmithing)" />
        </div>
      `
      )
      .join("");
  }

  renderIntimaciesList() {
    const st = this.getMsiState("intimacies");
    if (!st.total) return `<div class="muted small msi-empty">No Intimacies added yet.</div>`;
    return st.pageItems
      .map(
        (it) => `
        <div class="mini-row mini-row-stack msi-item-card intimacy-card ${it.isFavorite ? "is-favorited" : ""}">
          <div class="mini-row-top">
            <button type="button" class="btn btn-sm fav-btn mini-icon-btn ${it.isFavorite ? "is-fav" : ""}" data-play-interactive="1" data-msi-fav="intimacies" data-item-id="${escapeHtml(it.id)}" title="${it.isFavorite ? "Unstar (remove from top)" : "Star to show first"}" aria-pressed="${it.isFavorite ? "true" : "false"}">${it.isFavorite ? "★" : "☆"}</button>
            <select class="select input-sm" data-int-intensity="${escapeHtml(it.id)}" aria-label="Intimacy intensity">
              ${["Defining", "Major", "Minor"]
                .map((lvl) => `<option value="${lvl}" ${lvl === it.intensity ? "selected" : ""}>${lvl}</option>`)
                .join("")}
            </select>
            <select class="select input-sm" data-int-type="${escapeHtml(it.id)}" aria-label="Intimacy type">
              ${["Tie", "Principle"]
                .map((t) => `<option value="${t}" ${t === it.type ? "selected" : ""}>${t}</option>`)
                .join("")}
            </select>
            <button type="button" class="btn btn-danger btn-sm mini-icon-btn" data-int-del="${escapeHtml(it.id)}" aria-label="Remove intimacy">✕</button>
          </div>
          <textarea class="input input-sm intimacy-textarea" rows="2" data-int-text="${escapeHtml(it.id)}" placeholder="e.g., My Circle (Fierce Loyalty) — full phrasing or context...">${escapeHtml(it.text)}</textarea>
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
            <button type="button" class="btn btn-sm fav-btn equip-primary-btn ${w.isPrimary ? "is-fav" : ""}" data-play-interactive="1" data-wpn-primary="${escapeHtml(w.id)}" title="Set as Primary Weapon (syncs with Combat)">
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
            <button type="button" class="btn btn-sm fav-btn equip-primary-btn ${a.isPrimary ? "is-fav" : ""}" data-play-interactive="1" data-arm-primary="${escapeHtml(a.id)}" title="Set as Primary Armor (syncs with Combat)">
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
                <button type="button" class="btn btn-danger btn-sm edit-only" data-xp-del="${escapeHtml(e.id)}">✕</button>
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
      <div class="charm-list-toolbar" data-play-interactive="1">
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
      <div class="charm-pagination" data-play-interactive="1" role="navigation" aria-label="Charms pagination">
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
    this.applyLockState(this.root.querySelector("#sheet-charms-section") || this.root);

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
                      ? `<button type="button" class="btn btn-sm charm-free-btn ${owned.isFree ? "is-free" : ""}" data-free-alt-charm="${escapeHtml(ch.uid)}" data-free-alt-uid="${escapeHtml(owned.uid)}" aria-pressed="${owned.isFree ? "true" : "false"}" title="${owned.isFree ? `Free ${escapeHtml(alt.label || altLabel)} (0 chargen/BP cost; click to make paid)` : `Mark ${escapeHtml(alt.label || altLabel)} as Free (0 chargen/BP cost)`}">Free</button>
                         <button type="button" class="btn btn-danger btn-sm edit-only" data-alt-remove-charm="${escapeHtml(ch.uid)}" data-alt-remove-uid="${escapeHtml(owned.uid)}" data-alt-reset-key="${escapeHtml(altKey)}">Remove</button>`
                      : `<button type="button" class="btn btn-secondary btn-sm edit-only" data-alt-buy-charm="${escapeHtml(ch.uid)}" data-alt-buy-idx="${idx}" data-alt-reset-key="${escapeHtml(altKey)}">+ Buy ${escapeHtml(alt.label || altLabel)}</button>`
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
                  <button type="button" class="btn btn-sm charm-free-btn ${p.isFree ? "is-free" : ""}" data-free-alt-charm="${escapeHtml(ch.uid)}" data-free-alt-uid="${escapeHtml(p.uid)}" aria-pressed="${p.isFree ? "true" : "false"}" title="${p.isFree ? `Free ${escapeHtml(p.label || altLabel)} (0 chargen/BP cost; click to make paid)` : `Mark ${escapeHtml(p.label || altLabel)} as Free (0 chargen/BP cost)`}">Free</button>
                  <button type="button" class="btn btn-danger btn-sm edit-only" data-alt-remove-charm="${escapeHtml(ch.uid)}" data-alt-remove-uid="${escapeHtml(p.uid)}" data-alt-reset-key="${escapeHtml(altKey)}">Remove</button>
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
                  <button type="button" class="btn btn-sm charm-free-btn ${ch.isFree ? "is-free" : ""}" data-free-charm="${escapeHtml(ch.uid)}" aria-pressed="${ch.isFree ? "true" : "false"}" title="${ch.isFree ? "Free Charm (0 chargen/BP cost; click to make paid)" : "Mark Charm as Free (0 chargen/BP cost)"}">Free</button>
                  <button type="button" class="btn btn-sm fav-btn ${ch.isFavorite ? "is-fav" : ""}" data-play-interactive="1" data-fav-charm="${escapeHtml(ch.uid)}" title="${ch.isFavorite ? "Remove from Combat Quick-Ref" : "Favorite for Combat Quick-Ref"}" aria-pressed="${ch.isFavorite ? "true" : "false"}">${ch.isFavorite ? "★ Favorited" : "☆ Favorite"}</button>
                  <button type="button" class="btn btn-secondary btn-sm edit-only" data-add-custom-alt="${escapeHtml(ch.uid)}">+ Custom ${escapeHtml(altLabel)}</button>
                  <button type="button" class="btn btn-danger btn-sm edit-only" data-remove-charm="${escapeHtml(ch.uid)}">Remove</button>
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

  /**
   * Resizes & compresses an uploaded image file to a lightweight Data URL (WebP with JPEG fallback)
   * so it stores cleanly in IndexedDB and exports inside self-contained character JSONs.
   */
  compressPortraitImage(file, maxDim = 512) {
    return new Promise((resolve, reject) => {
      if (!file || (!file.type.startsWith("image/") && !/\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(file.name || ""))) {
        reject(new Error("Please choose a valid image file (PNG, JPG, WebP, or GIF)."));
        return;
      }
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("Could not read image file."));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error("Could not decode image file."));
        img.onload = () => {
          const srcW = img.naturalWidth || img.width;
          const srcH = img.naturalHeight || img.height;
          if (!srcW || !srcH) {
            reject(new Error("Image has invalid dimensions."));
            return;
          }
          const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
          const targetW = Math.max(1, Math.round(srcW * scale));
          const targetH = Math.max(1, Math.round(srcH * scale));

          const canvas = document.createElement("canvas");
          canvas.width = targetW;
          canvas.height = targetH;
          const ctx = canvas.getContext("2d");
          if (!ctx) {
            reject(new Error("Canvas not supported in this browser."));
            return;
          }

          // Try WebP first (keeps transparency & best compression)
          ctx.clearRect(0, 0, targetW, targetH);
          ctx.drawImage(img, 0, 0, targetW, targetH);
          let dataUrl = "";
          try {
            dataUrl = canvas.toDataURL("image/webp", 0.84);
          } catch {
            dataUrl = "";
          }

          if (!dataUrl || !dataUrl.startsWith("data:image/webp")) {
            // JPEG fallback: fill dark surface behind any transparent regions
            ctx.fillStyle = "#14171f";
            ctx.fillRect(0, 0, targetW, targetH);
            ctx.drawImage(img, 0, 0, targetW, targetH);
            dataUrl = canvas.toDataURL("image/jpeg", 0.85);
          }
          resolve(dataUrl);
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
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

    // Character Portrait (Upload, Compress, Crop Alignment, Remove & Lightbox)
    const portraitInput = this.root.querySelector("#sheet-portrait-input");
    const triggerPortraitUpload = () => {
      if (!this.editMode) return;
      portraitInput?.click();
    };
    this.root.querySelector("#btn-portrait-upload")?.addEventListener("click", triggerPortraitUpload);
    const portraitPlaceholder = this.root.querySelector("#btn-portrait-placeholder");
    portraitPlaceholder?.addEventListener("click", triggerPortraitUpload);
    portraitPlaceholder?.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        triggerPortraitUpload();
      }
    });
    portraitInput?.addEventListener("change", async () => {
      const file = portraitInput.files?.[0];
      portraitInput.value = "";
      if (!file) return;
      try {
        const dataUrl = await this.compressPortraitImage(file, 512);
        this.character.portrait = dataUrl;
        if (!["top", "center", "bottom"].includes(this.character.portraitPosition)) {
          this.character.portraitPosition = "center";
        }
        this.scheduleSave();
        this.render();
        const kb = Math.max(1, Math.round((dataUrl.length * 3) / 4 / 1024));
        this.showToast(`Portrait updated (~${kb} KB).`);
      } catch (err) {
        this.showToast(`Portrait upload failed: ${err.message}`, true);
      }
    });
    this.root.querySelector("#btn-portrait-remove")?.addEventListener("click", () => {
      if (!this.editMode) return;
      this.character.portrait = "";
      this.character.portraitPosition = "center";
      this.scheduleSave();
      this.render();
      this.showToast("Portrait removed.");
    });
    this.root.querySelectorAll("[data-portrait-pos]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!this.editMode) return;
        const pos = btn.dataset.portraitPos;
        if (!["top", "center", "bottom"].includes(pos)) return;
        this.character.portraitPosition = pos;
        const img = this.root.querySelector(".portrait-frame .portrait-img");
        if (img) img.style.objectPosition = `center ${pos}`;
        this.root.querySelectorAll("[data-portrait-pos]").forEach((b) => {
          const active = b.dataset.portraitPos === pos;
          b.classList.toggle("btn-primary", active);
          b.classList.toggle("btn-secondary", !active);
        });
        this.scheduleSave();
      });
    });
    const portraitPreview = this.root.querySelector("#btn-portrait-preview");
    const openPortraitModal = () => {
      this.root.querySelector("#portrait-modal")?.classList.remove("hidden");
    };
    portraitPreview?.addEventListener("click", openPortraitModal);
    portraitPreview?.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        openPortraitModal();
      }
    });
    this.root.querySelectorAll("[data-close-portrait-modal]").forEach((el) => {
      el.addEventListener("click", () => {
        this.root.querySelector("#portrait-modal")?.classList.add("hidden");
      });
    });

    // Identity fields
    this.root.querySelectorAll("[data-field]").forEach((input) => {
      input.addEventListener("input", () => {
        this.character[input.dataset.field] = input.value;
        if (input.dataset.field === "name") {
          const opt = this.root.querySelector(`#char-select option[value="${this.character.id}"]`);
          if (opt) opt.textContent = `${input.value || "Unnamed"} (${this.character.splatName || this.character.splatId})`;
        }
        if (input.dataset.field === "notes" && !this.editMode) {
          this.applyLockState();
        }
        this.scheduleSave();
      });
    });

    // Splat change (locked outside Edit Mode once any non-Identity change exists)
    this.root.querySelector("#sheet-splat-select")?.addEventListener("change", async (e) => {
      if (!this.editMode && hasNonIdentityChanges(this.character)) {
        e.target.value = this.character.splatKey;
        this.showToast("Enter Edit Mode to change Exalt Type.", true);
        return;
      }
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
      if (!data?.exaltTypeInfo?.supernalType) {
        this.character.supernalAbility = "";
      }
      if (data?.exaltTypeInfo?.startingEssence && this.character.essence < data.exaltTypeInfo.startingEssence) {
        this.character.essence = data.exaltTypeInfo.startingEssence;
      }
      // If the new Exalt Type has an exclusive section not yet on any page, add it to the active page
      const splatSec = getSplatExclusiveSectionId(this.character);
      if (splatSec) {
        const { pages, activePage } = this.ensureNotebookPages();
        if (!pages.some((p) => p.sections.includes(splatSec)) && activePage) {
          const charmsIdx = activePage.sections.indexOf("charms");
          if (charmsIdx >= 0) activePage.sections.splice(charmsIdx, 0, splatSec);
          else activePage.sections.push(splatSec);
        }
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

    // Supernal / Apocalyptic / Primordial Ability change (automatically Caste)
    this.root.querySelector("#sheet-supernal-select")?.addEventListener("change", (e) => {
      const nextSupernal = e.target.value;
      this.character.supernalAbility = nextSupernal;
      if (nextSupernal && this.character.abilityTags?.[nextSupernal] === "favored") {
        this.character.abilityTags[nextSupernal] = "";
      }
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
        const info = this.splatData?.exaltTypeInfo || {};
        if (
          kind === "ability" &&
          info.charmType !== "attribute" &&
          info.supernalType &&
          this.character.supernalAbility === name
        ) {
          const supLabel = info.supernalLabel || "Supernal Ability";
          if (this.character.abilityTags[name] === "favored") {
            this.character.abilityTags[name] = "";
            this.scheduleSave();
            this.render();
          }
          this.showToast(`${name} is automatically a Caste Ability while selected as your ${supLabel}.`);
          return;
        }
        const tagMap = kind === "attribute" ? this.character.attributeTags : this.character.abilityTags;
        tagMap[name] = tagMap[name] === val ? "" : val;
        this.scheduleSave();
        this.render();
      });
    });

    // Sub-abilities
    this.root.querySelector("#btn-add-custom-ability")?.addEventListener("click", () => {
      this.character.customAbilities.push({ id: makeId("ca"), name: "", rating: 1, tag: "", parent: "" });
      this.scheduleSave();
      this.render();
    });
    this.root.querySelectorAll("[data-ca-parent]").forEach((el) => {
      el.addEventListener("change", () => {
        const item = this.character.customAbilities.find((x) => x.id === el.dataset.caParent);
        if (!item) return;
        item.parent = el.value;
        this._caParentTouched.add(item.id);
        this.scheduleSave();
        this.render();
      });
    });
    this.root.querySelectorAll("[data-ca-name]").forEach((el) => {
      el.addEventListener("input", () => {
        const item = this.character.customAbilities.find((x) => x.id === el.dataset.caName);
        if (item) {
          item.name = el.value;
          if (!this._caParentTouched.has(item.id) && !item.parent) {
            const inferred = inferSubAbilityParent(el.value);
            if (inferred) {
              item.parent = inferred;
              const parentSel = this.root.querySelector(`[data-ca-parent="${item.id}"]`);
              if (parentSel) parentSel.value = inferred;
              const tagState = computeAbilityTagState(this.character, this.splatData);
              const eff = tagState.customEffective[item.id];
              const row = el.closest("[data-ca-row]");
              if (row && eff) {
                const cBtn = row.querySelector('[data-ca-tag][data-val="caste"]');
                const fBtn = row.querySelector('[data-ca-tag][data-val="favored"]');
                if (cBtn) {
                  const inhC = Boolean(eff.inheritedFrom && eff.tag === "caste" && item.tag !== "caste");
                  cBtn.classList.toggle("inherited-caste", inhC);
                  if (inhC) cBtn.title = `Inherited Caste from ${eff.inheritedFrom} (shared slot — click to mark explicitly)`;
                }
                if (fBtn) {
                  const inhF = Boolean(eff.inheritedFrom && eff.tag === "favored" && item.tag !== "favored");
                  fBtn.classList.toggle("inherited-favored", inhF);
                  if (inhF) fBtn.title = `Inherited Favored from ${eff.inheritedFrom} (shared slot — click to mark explicitly)`;
                }
              }
            }
          }
          const subKey = `sub:${item.id}`;
          for (const sp of this.character.specialties || []) {
            if (sp.ability === subKey) {
              sp.subAbilityLabel = (el.value || "").trim();
            }
          }
          this.updateLiveCounters();
          this.scheduleSave();
        }
      });
      el.addEventListener("change", () => {
        this.refreshMsiCard("specialties");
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

    // Edit / Play Mode Toggle
    this.root.querySelector("#btn-toggle-edit-mode")?.addEventListener("click", () => {
      this.editMode = !this.editMode;
      if (!this.editMode) this.compactReorderMode = false;
      this.render();
    });

    // Theme & Colors Modal Open / Close
    this.root.querySelector("#btn-open-theme-modal")?.addEventListener("click", () => {
      this.root.querySelector("#theme-modal")?.classList.remove("hidden");
    });
    this.root.querySelectorAll("[data-close-theme-modal]").forEach((el) => {
      el.addEventListener("click", () => {
        this.root.querySelector("#theme-modal")?.classList.add("hidden");
      });
    });

    // Notebook Page Management & Section Reordering
    this.bindNotebookPageEvents();
    // Section Reordering (Drag & Drop + Up/Down buttons + Compact Rearrange Mode)
    this.bindSectionReorderEvents();

    // Merits, Specialties & Intimacies (Add buttons + Pagination + Star pinning + Field edits)
    this.root.querySelector("#btn-add-merit")?.addEventListener("click", () => {
      const m = { id: makeId("merit"), name: "", rating: 1, notes: "", isFavorite: false, isFree: false };
      this.character.merits.push(m);
      this.jumpMsiToItem("merits", m.id);
      this.scheduleSave();
      this.refreshMsiCard("merits", { focusItemId: m.id });
      this.updateLiveCounters();
    });
    this.root.querySelector("#btn-add-specialty")?.addEventListener("click", () => {
      const s = { id: makeId("spec"), ability: "Melee", subAbilityLabel: "", name: "", isFavorite: false };
      this.character.specialties.push(s);
      this.jumpMsiToItem("specialties", s.id);
      this.scheduleSave();
      this.refreshMsiCard("specialties", { focusItemId: s.id });
      this.updateLiveCounters();
    });
    this.root.querySelector("#btn-add-intimacy")?.addEventListener("click", () => {
      const it = { id: makeId("int"), intensity: "Major", type: "Tie", text: "", isFavorite: false };
      this.character.intimacies.push(it);
      this.jumpMsiToItem("intimacies", it.id);
      this.scheduleSave();
      this.refreshMsiCard("intimacies", { focusItemId: it.id });
      if (!this.editMode) this.applyLockState();
    });

    this.bindMsiCardEvents("merits");
    this.bindMsiCardEvents("specialties");
    this.bindMsiCardEvents("intimacies");

    // NPC / Other Character Intimacies Section (always editable in Play Mode)
    this.bindNpcIntimaciesEvents();

    // Exalt-Type-Specific Sections (Lunars, Sidereals, Infernals)
    this.bindLunarFormsEvents();
    this.bindDestiniesEvents();
    this.bindDevilBodyEvents();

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
        isFree: false,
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

    // Theme Preset & Color Overrides
    this.root.querySelector("#sheet-theme-preset")?.addEventListener("change", (e) => {
      this.character.themePreset = e.target.value || "";
      this.character.themeOverrides = {};
      applyCharacterTheme(this.character);
      this.scheduleSave();
      this.render();
      this.root.querySelector("#theme-modal")?.classList.remove("hidden");
      const { themeLabel } = getResolvedTheme(this.character);
      this.showToast(`Theme set to ${themeLabel}.`);
    });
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
        if (key === "gold") {
          const dot = this.root.querySelector(".nb-theme-dot");
          if (dot) dot.style.background = val;
        }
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
        if (key === "gold") {
          const dot = this.root.querySelector(".nb-theme-dot");
          if (dot) dot.style.background = val;
        }
        this.scheduleSave();
      });
    });
    this.root.querySelector("#btn-reset-theme")?.addEventListener("click", () => {
      this.character.themePreset = "";
      this.character.themeOverrides = {};
      applyCharacterTheme(this.character);
      this.scheduleSave();
      this.render();
      this.root.querySelector("#theme-modal")?.classList.remove("hidden");
      this.showToast("Reset theme to character splat default.");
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
          const fallback = DEFAULT_LIST_PAGE_SIZES[kind] || 10;
          const parsed = Math.floor(Number(sizeInput.value));
          const clamped = !Number.isFinite(parsed) || parsed < 1 ? fallback : Math.min(100, parsed);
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
          const min = m.isFree ? 0 : 1;
          m.rating = m.rating === val ? Math.max(min, val - 1) : val;
          const track = btn.closest(".dot-track");
          track?.querySelectorAll(".dot-btn").forEach((d) => {
            d.classList.toggle("filled", Number(d.dataset.val) <= m.rating);
          });
          const numInput = card.querySelector(`[data-merit-rating-num="${m.id}"]`);
          if (numInput) numInput.value = String(m.rating);
          this.updateLiveCounters();
          this.scheduleSave();
        });
      });
      card.querySelectorAll("[data-merit-rating-num]").forEach((el) => {
        const syncNum = (finalize) => {
          const m = this.character.merits.find((x) => x.id === el.dataset.meritRatingNum);
          if (!m) return;
          const raw = el.value.trim();
          if (raw === "" && !finalize) return;
          const parsed = Number(raw);
          const next = Number.isFinite(parsed) ? Math.max(0, Math.floor(parsed)) : 0;
          m.rating = next;
          if (finalize) el.value = String(next);
          const row = el.closest(".merit-rating-row");
          row?.querySelectorAll(".dot-btn").forEach((d) => {
            d.classList.toggle("filled", Number(d.dataset.val) <= m.rating);
          });
          this.updateLiveCounters();
          this.scheduleSave();
        };
        el.addEventListener("input", () => syncNum(false));
        el.addEventListener("change", () => syncNum(true));
      });
      card.querySelectorAll("[data-merit-free]").forEach((btn) => {
        btn.addEventListener("click", () => {
          if (!this.editMode) return;
          const m = this.character.merits.find((x) => x.id === btn.dataset.meritFree);
          if (!m) return;
          m.isFree = !m.isFree;
          if (!m.isFree) {
            m.rating = Math.max(1, Math.min(5, Math.floor(Number(m.rating) || 1)));
          }
          this.scheduleSave();
          this.refreshMsiCard("merits");
          this.updateLiveCounters();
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
          if (!s) return;
          s.ability = el.value;
          if (el.value.startsWith("sub:")) {
            const sub = this.getSubAbilityOptions().find((x) => x.value === el.value);
            s.subAbilityLabel = sub ? sub.name : "";
          } else {
            s.subAbilityLabel = "";
          }
          this.jumpMsiToItem("specialties", s.id);
          this.scheduleSave();
          this.refreshMsiCard("specialties");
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
          if (!this.editMode) this.applyLockState();
        });
      });
    }
  }

  bindNotebookPageEvents() {
    const c = this.character;
    if (!c) return;

    // Select page
    this.root.querySelectorAll("[data-nb-select-page]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const targetId = btn.dataset.nbSelectPage;
        if (!targetId || c.activePageId === targetId) return;
        c.activePageId = targetId;
        this.scheduleSave();
        this.render();
      });
    });

    // Add new page (Edit Mode)
    this.root.querySelector("#btn-nb-add-page")?.addEventListener("click", () => {
      if (!this.editMode) return;
      const { pages } = this.ensureNotebookPages();
      const suggested = `Page ${pages.length + 1}`;
      const rawName = prompt("Name for the new notebook page (e.g., Combat, Backstory, Social):", suggested);
      if (rawName === null) return;
      const name = rawName.trim() || suggested;
      const newPage = { id: makeId("page"), name, sections: [] };
      pages.push(newPage);
      c.activePageId = newPage.id;
      this.compactReorderMode = false;
      this.scheduleSave();
      this.render();
      this.showToast(`Created page "${name}". Toggle sections above to populate it.`);
    });

    // Rename page (Edit Mode)
    this.root.querySelectorAll("[data-nb-rename-page]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!this.editMode) return;
        const { pages } = this.ensureNotebookPages();
        const page = pages.find((p) => p.id === btn.dataset.nbRenamePage);
        if (!page) return;
        const rawName = prompt("Rename notebook page:", page.name);
        if (rawName === null || !rawName.trim()) return;
        page.name = rawName.trim();
        this.scheduleSave();
        this.render();
      });
    });

    // Move page earlier / later (Edit Mode)
    this.root.querySelectorAll("[data-nb-move-page]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!this.editMode || btn.disabled) return;
        const { pages } = this.ensureNotebookPages();
        const idx = pages.findIndex((p) => p.id === btn.dataset.nbMovePage);
        const nextIdx = idx + Number(btn.dataset.dir);
        if (idx < 0 || nextIdx < 0 || nextIdx >= pages.length) return;
        [pages[idx], pages[nextIdx]] = [pages[nextIdx], pages[idx]];
        this.scheduleSave();
        this.render();
      });
    });

    // Delete page (Edit Mode; never deletes character data)
    this.root.querySelectorAll("[data-nb-del-page]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!this.editMode || btn.disabled) return;
        const { pages } = this.ensureNotebookPages();
        if (pages.length <= 1) return;
        const page = pages.find((p) => p.id === btn.dataset.nbDelPage);
        if (!page) return;
        if (!confirm(`Delete page "${page.name}"? (Your character stats and data are kept safely.)`)) return;
        c.pages = pages.filter((p) => p.id !== page.id);
        if (c.activePageId === page.id) {
          c.activePageId = c.pages[0].id;
        }
        this.scheduleSave();
        this.render();
        this.showToast(`Deleted page "${page.name}".`);
      });
    });

    // Toggle section on active page via chips (Edit Mode; allows same section on multiple pages)
    this.root.querySelectorAll("[data-page-toggle-section]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!this.editMode) return;
        const secId = btn.dataset.pageToggleSection;
        const { activePage } = this.ensureNotebookPages();
        if (!activePage || !secId) return;
        const idx = activePage.sections.indexOf(secId);
        if (idx >= 0) {
          activePage.sections.splice(idx, 1);
        } else {
          activePage.sections.push(secId);
        }
        this.scheduleSave();
        this.render();
      });
    });

    // Remove section from active page via move bar X button (Edit Mode)
    this.root.querySelectorAll("[data-section-remove]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!this.editMode) return;
        const secId = btn.dataset.sectionRemove;
        const { activePage } = this.ensureNotebookPages();
        if (!activePage || !secId) return;
        activePage.sections = activePage.sections.filter((id) => id !== secId);
        this.scheduleSave();
        this.render();
      });
    });
  }

  updateActivePageVisibleOrder(nextVisibleOrder) {
    const { activePage } = this.ensureNotebookPages();
    if (!activePage) return;
    const visSet = new Set(nextVisibleOrder);
    let vIdx = 0;
    activePage.sections = activePage.sections.map((id) => (visSet.has(id) ? nextVisibleOrder[vIdx++] : id));
  }

  applySectionOrderToDom({ highlightId = null, scrollToId = null } = {}) {
    const container = this.root.querySelector("#sheet-sections-container");
    if (!container || !this.character) return;
    const visibleOrder = this.getActivePageVisibleSections();

    const shellsById = new Map();
    container.querySelectorAll(":scope > .sheet-section-shell").forEach((el) => {
      shellsById.set(el.dataset.sectionId, el);
    });

    visibleOrder.forEach((secId, idx) => {
      const shell = shellsById.get(secId);
      if (!shell) return;
      container.appendChild(shell);
      const upBtn = shell.querySelector('[data-section-move][data-dir="-1"]');
      const downBtn = shell.querySelector('[data-section-move][data-dir="1"]');
      if (upBtn) upBtn.disabled = idx === 0;
      if (downBtn) downBtn.disabled = idx === visibleOrder.length - 1;
    });

    const resetBtn = this.root.querySelector("#btn-reset-layout");
    if (resetBtn) {
      resetBtn.classList.toggle("hidden", !this.hasCustomNotebookLayout());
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
    if (!this.editMode) return;
    const visibleOrder = this.getActivePageVisibleSections();
    const idx = visibleOrder.indexOf(secId);
    const nextIdx = idx + delta;
    if (idx < 0 || nextIdx < 0 || nextIdx >= visibleOrder.length) return;
    [visibleOrder[idx], visibleOrder[nextIdx]] = [visibleOrder[nextIdx], visibleOrder[idx]];
    this.updateActivePageVisibleOrder(visibleOrder);
    this.applySectionOrderToDom({ highlightId: secId, scrollToId: secId });
    this.scheduleSave();
  }

  setCompactReorderMode(enabled) {
    this.compactReorderMode = Boolean(enabled) && this.editMode;
    const container = this.root.querySelector("#sheet-sections-container");
    const banner = this.root.querySelector("#rearrange-banner");
    const toggleBtn = this.root.querySelector("#btn-toggle-reorder-mode");
    if (container) container.classList.toggle("is-rearrange-mode", this.compactReorderMode);
    if (banner) banner.classList.toggle("hidden", !this.compactReorderMode);
    if (toggleBtn) {
      toggleBtn.classList.toggle("btn-primary", this.compactReorderMode);
      toggleBtn.classList.toggle("btn-secondary", !this.compactReorderMode);
      toggleBtn.textContent = this.compactReorderMode ? "✓ Done Rearranging" : "↕ Compact Reorder";
    }
  }

  bindSectionReorderEvents() {
    this.root.querySelector("#btn-toggle-reorder-mode")?.addEventListener("click", () => {
      if (!this.editMode) return;
      this.setCompactReorderMode(!this.compactReorderMode);
    });
    this.root.querySelector("#btn-rearrange-done")?.addEventListener("click", () => {
      this.setCompactReorderMode(false);
    });
    this.root.querySelector("#btn-reset-layout")?.addEventListener("click", () => {
      if (!this.editMode) return;
      if (!confirm("Reset notebook back to a single default Main page? (Your character data will not be deleted.)")) {
        return;
      }
      this.character.pages = createDefaultPages();
      this.character.activePageId = this.character.pages[0].id;
      this.character.sectionOrder = [...DEFAULT_SECTION_ORDER];
      this.compactReorderMode = false;
      this.scheduleSave();
      this.render();
      this.showToast("Reset notebook to default Main page.");
    });

    // Up / Down buttons
    this.root.querySelectorAll("[data-section-move]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!this.editMode || btn.disabled) return;
        this.moveSection(btn.dataset.sectionMove, Number(btn.dataset.dir));
      });
    });

    // Pointer-based Drag-and-Drop (Desktop Mouse + Mobile Touch, Edit Mode Only)
    const container = this.root.querySelector("#sheet-sections-container");
    if (!container || !this.editMode) return;

    container.querySelectorAll("[data-section-drag]").forEach((handle) => {
      handle.addEventListener("pointerdown", (e) => {
        if (!this.editMode) return;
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

        const ghost = document.createElement("div");
        ghost.className = "section-drag-ghost";
        ghost.innerHTML = `<span class="drag-grip" aria-hidden="true">⋮⋮</span> <strong>${escapeHtml(label)}</strong>`;
        const ghostWidth = Math.min(shellRect.width, window.innerWidth - 24);
        ghost.style.width = `${ghostWidth}px`;
        ghost.style.left = `${Math.max(12, Math.min(shellRect.left, window.innerWidth - ghostWidth - 12))}px`;
        ghost.style.top = `${e.clientY - 22}px`;
        document.body.appendChild(ghost);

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

          const visibleOrder = this.getActivePageVisibleSections();
          const fromIdx = visibleOrder.indexOf(secId);
          if (fromIdx < 0) return;

          const adjustedTarget = fromIdx < targetIdx ? targetIdx - 1 : targetIdx;
          if (adjustedTarget === fromIdx) return;

          visibleOrder.splice(fromIdx, 1);
          visibleOrder.splice(adjustedTarget, 0, secId);
          this.updateActivePageVisibleOrder(visibleOrder);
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

  /* =========================================================
     NPC / Other Character Intimacies Tracker (Always Play-Mode Editable)
     ========================================================= */

  getFilteredNpcList() {
    const raw = Array.isArray(this.character?.npcIntimacies) ? this.character.npcIntimacies : [];
    const sorted = [
      ...raw.filter((x) => Boolean(x.isFavorite)),
      ...raw.filter((x) => !x.isFavorite),
    ];
    const q = (this.npcFilter || "").trim().toLowerCase();
    if (!q) return sorted;
    return sorted.filter((npc) => {
      const hay = [
        npc.name,
        npc.relationship,
        npc.occupation,
        npc.location,
        npc.notes,
        ...(npc.intimacies || []).map((it) => `${it.intensity} ${it.type} ${it.text}`),
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }

  renderNpcSummaryMetaHtml(npc) {
    const bits = [];
    if (npc.occupation && npc.occupation.trim()) {
      bits.push(`<span><strong>Occupation:</strong> ${escapeHtml(npc.occupation)}</span>`);
    }
    if (npc.location && npc.location.trim()) {
      bits.push(`<span><strong>Location:</strong> ${escapeHtml(npc.location)}</span>`);
    }
    return bits.join("");
  }

  renderNpcIntimacyCardsHtml(npc) {
    const raw = Array.isArray(npc.intimacies) ? npc.intimacies : [];
    if (!raw.length) {
      return `<div class="muted small msi-empty">No Intimacies recorded for this character yet. Click <strong>+ Add Intimacy</strong> to add one.</div>`;
    }
    const sorted = [
      ...raw.filter((x) => Boolean(x.isFavorite)),
      ...raw.filter((x) => !x.isFavorite),
    ];
    return sorted
      .map(
        (it) => `
        <div class="mini-row mini-row-stack msi-item-card intimacy-card ${it.isFavorite ? "is-favorited" : ""}">
          <div class="mini-row-top">
            <button type="button" class="btn btn-sm fav-btn mini-icon-btn ${it.isFavorite ? "is-fav" : ""}" data-npc-int-fav="${escapeHtml(npc.id)}" data-int-id="${escapeHtml(it.id)}" title="${it.isFavorite ? "Unstar (remove from top)" : "Star to show first"}" aria-pressed="${it.isFavorite ? "true" : "false"}">${it.isFavorite ? "★" : "☆"}</button>
            <select class="select input-sm" data-npc-int-intensity="${escapeHtml(npc.id)}" data-int-id="${escapeHtml(it.id)}" aria-label="Intimacy intensity">
              ${["Defining", "Major", "Minor"]
                .map((lvl) => `<option value="${lvl}" ${lvl === it.intensity ? "selected" : ""}>${lvl}</option>`)
                .join("")}
            </select>
            <select class="select input-sm" data-npc-int-type="${escapeHtml(npc.id)}" data-int-id="${escapeHtml(it.id)}" aria-label="Intimacy type">
              ${["Tie", "Principle"]
                .map((t) => `<option value="${t}" ${t === it.type ? "selected" : ""}>${t}</option>`)
                .join("")}
            </select>
            <button type="button" class="btn btn-danger btn-sm mini-icon-btn" data-npc-int-del="${escapeHtml(npc.id)}" data-int-id="${escapeHtml(it.id)}" aria-label="Remove intimacy">✕</button>
          </div>
          <textarea class="input input-sm intimacy-textarea" rows="2" data-npc-int-text="${escapeHtml(npc.id)}" data-int-id="${escapeHtml(it.id)}" placeholder="e.g., Family (Fierce Devotion) — extra context, leverage, or scene notes...">${escapeHtml(it.text || "")}</textarea>
        </div>
      `
      )
      .join("");
  }

  renderNpcCardsListHtml() {
    const allNpcs = Array.isArray(this.character?.npcIntimacies) ? this.character.npcIntimacies : [];
    if (!allNpcs.length) {
      return `<div class="empty-state">No NPCs or other characters tracked yet. Click <strong>+ Add Character</strong> to start tracking their details and Intimacies.</div>`;
    }
    const visible = this.getFilteredNpcList();
    if (!visible.length) {
      return `<div class="empty-state">No tracked characters match "${escapeHtml(this.npcFilter)}".</div>`;
    }

    return visible
      .map((npc) => {
        const isExpanded = this.expandedNpcs.has(npc.id);
        const intCount = (npc.intimacies || []).length;
        const metaHtml = this.renderNpcSummaryMetaHtml(npc);

        return `
          <article class="entry-card exalt-card npc-card ${npc.isFavorite ? "is-primary-highlight" : ""} ${isExpanded ? "is-expanded" : "is-collapsed"}" data-npc-card="${escapeHtml(npc.id)}">
            <div class="exalt-card-summary" data-npc-summary="${escapeHtml(npc.id)}">
              <div class="entry-head">
                <div class="charm-head-left">
                  <button type="button" class="charm-toggle-btn" data-npc-toggle="${escapeHtml(npc.id)}" aria-expanded="${isExpanded ? "true" : "false"}">
                    <span class="charm-chevron" aria-hidden="true">${isExpanded ? "▾" : "▸"}</span>
                    <h3 class="entry-title">${escapeHtml(npc.name || "Unnamed Character")}</h3>
                  </button>
                  <span class="entry-group-pill ${npc.relationship && npc.relationship.trim() ? "" : "hidden"}" data-npc-rel-pill="${escapeHtml(npc.id)}">${escapeHtml(npc.relationship || "")}</span>
                  <span class="keyword-pill" data-npc-int-pill="${escapeHtml(npc.id)}">${intCount} Intimac${intCount === 1 ? "y" : "ies"}</span>
                </div>
                <div class="charm-head-actions">
                  <button type="button" class="btn btn-sm fav-btn ${npc.isFavorite ? "is-fav" : ""}" data-npc-fav="${escapeHtml(npc.id)}" title="${npc.isFavorite ? "Unstar character" : "Star to pin character to top"}" aria-pressed="${npc.isFavorite ? "true" : "false"}">${npc.isFavorite ? "★" : "☆"}</button>
                  <button type="button" class="btn btn-danger btn-sm" data-npc-del="${escapeHtml(npc.id)}" title="Remove character">Remove</button>
                </div>
              </div>
              <div class="entry-meta ${metaHtml ? "" : "hidden"}" data-npc-meta="${escapeHtml(npc.id)}">${metaHtml}</div>
            </div>

            <div class="exalt-card-body">
              <div class="exalt-grid-2">
                <div class="field">
                  <label>Name</label>
                  <input type="text" class="input input-sm" data-npc-str="${escapeHtml(npc.id)}" data-prop="name" value="${escapeHtml(npc.name || "")}" placeholder="Character / NPC name" />
                </div>
                <div class="field">
                  <label>Relationship to PC</label>
                  <input type="text" class="input input-sm" data-npc-str="${escapeHtml(npc.id)}" data-prop="relationship" value="${escapeHtml(npc.relationship || "")}" placeholder="e.g., Ally, Rival, Mentor, Circle Mate..." />
                </div>
                <div class="field">
                  <label>Occupation</label>
                  <input type="text" class="input input-sm" data-npc-str="${escapeHtml(npc.id)}" data-prop="occupation" value="${escapeHtml(npc.occupation || "")}" placeholder="e.g., Guild Factor, Magistrate, Mercenary..." />
                </div>
                <div class="field">
                  <label>Location</label>
                  <input type="text" class="input input-sm" data-npc-str="${escapeHtml(npc.id)}" data-prop="location" value="${escapeHtml(npc.location || "")}" placeholder="e.g., Nexus, Imperial City, Lookshy..." />
                </div>
              </div>

              <div class="field">
                <label>Notes</label>
                <textarea class="input notes-area npc-notes-area" rows="5" data-npc-str="${escapeHtml(npc.id)}" data-prop="notes" placeholder="Appearance, demeanor, Resolve/Guile, secrets, schemes, and session notes...">${escapeHtml(npc.notes || "")}</textarea>
              </div>

              <div class="exalt-subbox">
                <div class="card-title-row">
                  <h4>Intimacies (<span data-npc-int-count="${escapeHtml(npc.id)}">${intCount}</span>)</h4>
                  <button type="button" class="btn btn-secondary btn-sm" data-npc-add-int="${escapeHtml(npc.id)}">+ Add Intimacy</button>
                </div>
                <div class="msi-grid msi-grid-2" style="margin-top:0.45rem;" data-npc-int-list="${escapeHtml(npc.id)}">
                  ${this.renderNpcIntimacyCardsHtml(npc)}
                </div>
              </div>
            </div>
          </article>
        `;
      })
      .join("");
  }

  renderNpcIntimaciesSectionInner() {
    const npcs = Array.isArray(this.character?.npcIntimacies) ? this.character.npcIntimacies : [];
    const allExpanded = npcs.length > 0 && npcs.every((n) => this.expandedNpcs.has(n.id));

    return `
      <div class="card-title-row">
        <div style="display:flex; align-items:center; gap:0.5rem; flex-wrap:wrap;">
          <h2>NPC / Other Character Intimacies (<span id="npc-intimacies-count">${npcs.length}</span>)</h2>
          <span class="muted small">(always editable)</span>
        </div>
        <div style="display:flex; gap:0.4rem; flex-wrap:wrap; align-items:center;">
          ${
            npcs.length > 0
              ? `<input type="search" id="npc-intimacies-search" class="input input-sm npc-search-input" value="${escapeHtml(this.npcFilter)}" placeholder="Filter characters or intimacies..." aria-label="Filter tracked NPCs" />
                 <button type="button" id="btn-npc-toggle-all" class="btn btn-secondary btn-sm">${allExpanded ? "Collapse All" : "Expand All"}</button>`
              : ""
          }
          <button type="button" id="btn-add-npc" class="btn btn-primary btn-sm">+ Add Character</button>
        </div>
      </div>
      <div class="muted small" style="margin-bottom:0.65rem;">
        Track NPCs and other characters' details, notes, and known Intimacies. Tap any character header to expand or collapse.
      </div>
      <div id="npc-intimacies-list" class="entry-list">
        ${this.renderNpcCardsListHtml()}
      </div>
    `;
  }

  refreshNpcIntimaciesSection({ scrollToNpcId = null, focusIntimacyKey = null } = {}) {
    const sec = this.root.querySelector("#sheet-npc-intimacies-section");
    if (!sec) return;
    sec.innerHTML = this.renderNpcIntimaciesSectionInner();
    this.bindNpcIntimaciesEvents();
    if (!this.editMode) this.applyLockState();

    if (focusIntimacyKey) {
      const [npcId, intId] = focusIntimacyKey;
      const ta = sec.querySelector(`[data-npc-int-text="${npcId}"][data-int-id="${intId}"]`);
      if (ta) {
        ta.focus();
        ta.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
    } else if (scrollToNpcId) {
      const card = sec.querySelector(`[data-npc-card="${scrollToNpcId}"]`);
      card?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }

  refreshNpcIntimaciesListOnly() {
    const sec = this.root.querySelector("#sheet-npc-intimacies-section");
    if (!sec) return;
    const listEl = sec.querySelector("#npc-intimacies-list");
    if (!listEl) return;
    listEl.innerHTML = this.renderNpcCardsListHtml();
    this.bindNpcCardEvents(sec);
  }

  refreshSingleNpcIntimacies(npcId, { focusIntId = null } = {}) {
    const sec = this.root.querySelector("#sheet-npc-intimacies-section");
    if (!sec) return;
    const npc = (this.character?.npcIntimacies || []).find((x) => x.id === npcId);
    if (!npc) return;

    const listEl = sec.querySelector(`[data-npc-int-list="${npcId}"]`);
    if (listEl) {
      listEl.innerHTML = this.renderNpcIntimacyCardsHtml(npc);
      this.bindNpcIntimacyItemEvents(listEl, npc);
    }

    const intCount = (npc.intimacies || []).length;
    const pillEl = sec.querySelector(`[data-npc-int-pill="${npcId}"]`);
    if (pillEl) pillEl.textContent = `${intCount} Intimac${intCount === 1 ? "y" : "ies"}`;
    const countEl = sec.querySelector(`[data-npc-int-count="${npcId}"]`);
    if (countEl) countEl.textContent = String(intCount);

    if (focusIntId) {
      const ta = sec.querySelector(`[data-npc-int-text="${npcId}"][data-int-id="${focusIntId}"]`);
      if (ta) {
        ta.focus();
        ta.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
    }
  }

  bindNpcIntimacyItemEvents(container, npc) {
    if (!container || !npc) return;

    container.querySelectorAll(`[data-npc-int-fav="${npc.id}"]`).forEach((btn) => {
      btn.addEventListener("click", () => {
        const it = (npc.intimacies || []).find((x) => x.id === btn.dataset.intId);
        if (!it) return;
        it.isFavorite = !it.isFavorite;
        this.scheduleSave();
        this.refreshSingleNpcIntimacies(npc.id);
      });
    });

    container.querySelectorAll(`[data-npc-int-intensity="${npc.id}"]`).forEach((el) => {
      el.addEventListener("change", () => {
        const it = (npc.intimacies || []).find((x) => x.id === el.dataset.intId);
        if (it) {
          it.intensity = el.value;
          this.scheduleSave();
        }
      });
    });

    container.querySelectorAll(`[data-npc-int-type="${npc.id}"]`).forEach((el) => {
      el.addEventListener("change", () => {
        const it = (npc.intimacies || []).find((x) => x.id === el.dataset.intId);
        if (it) {
          it.type = el.value;
          this.scheduleSave();
        }
      });
    });

    container.querySelectorAll(`[data-npc-int-text="${npc.id}"]`).forEach((el) => {
      el.addEventListener("input", () => {
        const it = (npc.intimacies || []).find((x) => x.id === el.dataset.intId);
        if (it) {
          it.text = el.value;
          this.scheduleSave();
        }
      });
    });

    container.querySelectorAll(`[data-npc-int-del="${npc.id}"]`).forEach((btn) => {
      btn.addEventListener("click", () => {
        npc.intimacies = (npc.intimacies || []).filter((x) => x.id !== btn.dataset.intId);
        this.scheduleSave();
        this.refreshSingleNpcIntimacies(npc.id);
      });
    });
  }

  bindNpcCardEvents(sec) {
    if (!sec || !this.character) return;
    if (!Array.isArray(this.character.npcIntimacies)) this.character.npcIntimacies = [];

    // Expand / collapse individual character
    sec.querySelectorAll("[data-npc-summary]").forEach((summaryEl) => {
      summaryEl.addEventListener("click", (e) => {
        if (e.target.closest(".charm-head-actions")) return;
        const id = summaryEl.dataset.npcSummary;
        if (this.expandedNpcs.has(id)) this.expandedNpcs.delete(id);
        else this.expandedNpcs.add(id);
        const card = summaryEl.closest("[data-npc-card]");
        const expanded = this.expandedNpcs.has(id);
        if (card) {
          card.classList.toggle("is-expanded", expanded);
          card.classList.toggle("is-collapsed", !expanded);
          const btn = card.querySelector(`[data-npc-toggle="${id}"]`);
          if (btn) {
            btn.setAttribute("aria-expanded", String(expanded));
            const chev = btn.querySelector(".charm-chevron");
            if (chev) chev.textContent = expanded ? "▾" : "▸";
          }
        }
        const toggleAllBtn = sec.querySelector("#btn-npc-toggle-all");
        if (toggleAllBtn) {
          const allExp =
            this.character.npcIntimacies.length > 0 &&
            this.character.npcIntimacies.every((n) => this.expandedNpcs.has(n.id));
          toggleAllBtn.textContent = allExp ? "Collapse All" : "Expand All";
        }
      });
    });

    // Star / Pin character
    sec.querySelectorAll("[data-npc-fav]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const npc = this.character.npcIntimacies.find((x) => x.id === btn.dataset.npcFav);
        if (!npc) return;
        npc.isFavorite = !npc.isFavorite;
        this.scheduleSave();
        this.refreshNpcIntimaciesListOnly();
      });
    });

    // Remove character
    sec.querySelectorAll("[data-npc-del]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.npcDel;
        const npc = this.character.npcIntimacies.find((x) => x.id === id);
        if (!npc) return;
        const label = (npc.name || "").trim() || "this character";
        if (!confirm(`Remove "${label}" and all of their tracked Intimacies?`)) return;
        this.character.npcIntimacies = this.character.npcIntimacies.filter((x) => x.id !== id);
        this.expandedNpcs.delete(id);
        this.scheduleSave();
        this.refreshNpcIntimaciesSection();
      });
    });

    // Live-sync character profile fields + summary header
    const syncNpcSummary = (npc) => {
      const card = sec.querySelector(`[data-npc-card="${npc.id}"]`);
      if (!card) return;
      const titleEl = card.querySelector(".entry-title");
      if (titleEl) titleEl.textContent = (npc.name || "").trim() || "Unnamed Character";
      const relPill = card.querySelector(`[data-npc-rel-pill="${npc.id}"]`);
      if (relPill) {
        const rel = (npc.relationship || "").trim();
        relPill.textContent = rel;
        relPill.classList.toggle("hidden", !rel);
      }
      const metaEl = card.querySelector(`[data-npc-meta="${npc.id}"]`);
      if (metaEl) {
        const html = this.renderNpcSummaryMetaHtml(npc);
        metaEl.innerHTML = html;
        metaEl.classList.toggle("hidden", !html);
      }
    };

    sec.querySelectorAll("[data-npc-str]").forEach((el) => {
      el.addEventListener("input", () => {
        const npc = this.character.npcIntimacies.find((x) => x.id === el.dataset.npcStr);
        if (!npc) return;
        npc[el.dataset.prop] = el.value;
        syncNpcSummary(npc);
        this.scheduleSave();
      });
    });

    // Add intimacy to character
    sec.querySelectorAll("[data-npc-add-int]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const npc = this.character.npcIntimacies.find((x) => x.id === btn.dataset.npcAddInt);
        if (!npc) return;
        if (!Array.isArray(npc.intimacies)) npc.intimacies = [];
        const it = {
          id: makeId("npcint"),
          intensity: "Major",
          type: "Tie",
          text: "",
          isFavorite: false,
        };
        npc.intimacies.push(it);
        this.expandedNpcs.add(npc.id);
        this.scheduleSave();
        this.refreshSingleNpcIntimacies(npc.id, { focusIntId: it.id });
      });
    });

    // Bind intimacy item controls inside each rendered character card
    for (const npc of this.character.npcIntimacies) {
      const listEl = sec.querySelector(`[data-npc-int-list="${npc.id}"]`);
      if (listEl) this.bindNpcIntimacyItemEvents(listEl, npc);
    }
  }

  bindNpcIntimaciesEvents() {
    const sec = this.root.querySelector("#sheet-npc-intimacies-section");
    if (!sec || !this.character) return;
    if (!Array.isArray(this.character.npcIntimacies)) this.character.npcIntimacies = [];

    // Add Character (prompt for name ONLY; all other fields optional)
    sec.querySelector("#btn-add-npc")?.addEventListener("click", () => {
      const rawName = prompt("Character / NPC name:");
      if (rawName === null) return;
      const name = rawName.trim() || "Unnamed Character";
      const npc = {
        id: makeId("npc"),
        name,
        relationship: "",
        occupation: "",
        location: "",
        notes: "",
        isFavorite: false,
        intimacies: [],
      };
      this.character.npcIntimacies.push(npc);
      this.expandedNpcs.add(npc.id);
      if (this.npcFilter && !name.toLowerCase().includes(this.npcFilter.trim().toLowerCase())) {
        this.npcFilter = "";
      }
      this.scheduleSave();
      this.refreshNpcIntimaciesSection({ scrollToNpcId: npc.id });
      this.showToast(`Added "${name}".`);
    });

    // Expand / Collapse All
    sec.querySelector("#btn-npc-toggle-all")?.addEventListener("click", () => {
      const npcs = this.character.npcIntimacies;
      const allExpanded = npcs.length > 0 && npcs.every((n) => this.expandedNpcs.has(n.id));
      if (allExpanded) this.expandedNpcs.clear();
      else npcs.forEach((n) => this.expandedNpcs.add(n.id));
      this.refreshNpcIntimaciesSection();
    });

    // Live filter (updates list container only so input retains focus)
    sec.querySelector("#npc-intimacies-search")?.addEventListener("input", (e) => {
      this.npcFilter = e.target.value;
      this.refreshNpcIntimaciesListOnly();
    });

    this.bindNpcCardEvents(sec);
  }

  /* =========================================================
     Lunars — Shapeshifting Forms & Hybrid Form Tracker
     ========================================================= */

  computeHybridMutationStats(hf) {
    const list = Array.isArray(hf?.mutations) ? hf.mutations : [];
    let paidDots = 0;
    let freeCount = 0;
    for (const m of list) {
      if (m.isFree) freeCount++;
      else paidDots += Math.max(0, Math.floor(Number(m.rating) || 0));
    }
    return { paidDots, freeCount, count: list.length };
  }

  formatHybridDotsSummary(stats) {
    const base = `${stats.paidDots} Mutation Dot${stats.paidDots === 1 ? "" : "s"}`;
    return stats.freeCount > 0 ? `${base} (+${stats.freeCount} free)` : base;
  }

  createBlankHybridForm(existingCount = 0) {
    return {
      id: makeId("hform"),
      name: existingCount === 0 ? "Hybrid Form" : `Hybrid Form #${existingCount + 1}`,
      baseConcept: "",
      isActive: false,
      notes: "",
      mutations: [],
    };
  }

  renderHybridMutationsHtml(hf) {
    const list = Array.isArray(hf?.mutations) ? hf.mutations : [];
    if (!list.length) {
      return `<div class="muted small msi-empty">No mutations or merits added to this Hybrid Form yet. Click <strong>+ Add Mutation / Merit</strong> to add one.</div>`;
    }
    return list
      .map((m) => {
        const isFree = Boolean(m.isFree);
        const rating = isFree
          ? Math.max(0, Math.floor(Number(m.rating) || 0))
          : Math.max(1, Math.min(5, Math.floor(Number(m.rating) || 1)));
        const dots = [1, 2, 3, 4, 5]
          .map(
            (i) =>
              `<button type="button" class="dot-btn ${i <= rating ? "filled" : ""}" data-hf-mut-dot="${escapeHtml(hf.id)}" data-mut-id="${escapeHtml(m.id)}" data-val="${i}" title="${isFree ? `Set ${escapeHtml(m.name || "mutation")} to ${i} (click active dot 1 to set 0)` : `Set ${escapeHtml(m.name || "mutation")} to ${i}`}" aria-label="${escapeHtml(m.name || "Mutation")} ${i} dots"></button>`
          )
          .join("");
        return `
          <div class="mini-row mini-row-stack msi-item-card merit-card ${isFree ? "is-free-merit" : ""}">
            <div class="mini-row-top">
              <input type="text" class="input input-sm" data-hf-mut-name="${escapeHtml(hf.id)}" data-mut-id="${escapeHtml(m.id)}" value="${escapeHtml(m.name || "")}" placeholder="Mutation / Merit (e.g., Claws, Unusual Hide, Legendary Size)" />
              <button type="button" class="btn btn-danger btn-sm mini-icon-btn edit-only" data-hf-mut-del="${escapeHtml(hf.id)}" data-mut-id="${escapeHtml(m.id)}" aria-label="Remove mutation">✕</button>
            </div>
            <div class="merit-rating-row">
              <div class="merit-dots-wrap">
                <div class="dot-track" data-min="${isFree ? 0 : 1}">${dots}</div>
                ${
                  isFree
                    ? `<label class="merit-free-rating-wrap" title="Exact dot rating for free mutation (0 or any number)">
                        <input type="number" min="0" step="1" inputmode="numeric" class="input input-sm merit-rating-num" data-hf-mut-rating-num="${escapeHtml(hf.id)}" data-mut-id="${escapeHtml(m.id)}" value="${rating}" aria-label="Free mutation dot rating" />
                        <span class="muted small">•</span>
                      </label>`
                    : ""
                }
              </div>
              <button type="button" class="btn btn-sm merit-free-btn ${isFree ? "is-free" : ""}" data-hf-mut-free="${escapeHtml(hf.id)}" data-mut-id="${escapeHtml(m.id)}" aria-pressed="${isFree ? "true" : "false"}" title="${isFree ? "Free Mutation (0 dot cost; click to make paid)" : "Mark as Free Mutation (0 dot cost; allows 0 or any number of dots)"}">Free</button>
            </div>
            <input type="text" class="input input-sm" data-hf-mut-notes="${escapeHtml(hf.id)}" data-mut-id="${escapeHtml(m.id)}" value="${escapeHtml(m.notes || "")}" placeholder="Details / mechanical effects (optional)" />
          </div>
        `;
      })
      .join("");
  }

  renderHybridFormsBlockHtml() {
    const hybridEnabled = Boolean(this.character?.lunarHybridEnabled);
    if (!hybridEnabled) return "";
    const hybridForms = Array.isArray(this.character?.lunarHybridForms) ? this.character.lunarHybridForms : [];

    const cardsHtml = !hybridForms.length
      ? `<div class="empty-state">No Hybrid Forms added yet. Use the counter above or click <strong>+ Add Hybrid Form</strong> to create one.</div>`
      : hybridForms
          .map((hf) => {
            const isExpanded = this.expandedHybridForms.has(hf.id);
            const stats = this.computeHybridMutationStats(hf);
            const dotsSummary = this.formatHybridDotsSummary(stats);

            return `
              <article class="entry-card exalt-card hybrid-form-card ${hf.isActive ? "is-primary-highlight" : ""} ${isExpanded ? "is-expanded" : "is-collapsed"}" data-hf-card="${escapeHtml(hf.id)}">
                <div class="exalt-card-summary" data-hf-summary="${escapeHtml(hf.id)}">
                  <div class="entry-head">
                    <div class="charm-head-left">
                      <button type="button" class="charm-toggle-btn" data-hf-toggle="${escapeHtml(hf.id)}" aria-expanded="${isExpanded ? "true" : "false"}">
                        <span class="charm-chevron" aria-hidden="true">${isExpanded ? "▾" : "▸"}</span>
                        <h3 class="entry-title">${escapeHtml(hf.name || "Hybrid Form")}</h3>
                      </button>
                      <span class="keyword-pill">Hybrid Form</span>
                      <span class="min-badge met" data-hf-dots-pill="${escapeHtml(hf.id)}">${escapeHtml(dotsSummary)}</span>
                      ${hf.isActive ? `<span class="keyword-pill">★ Active Form</span>` : ""}
                    </div>
                    <div class="charm-head-actions">
                      <button type="button" class="btn btn-sm fav-btn ${hf.isActive ? "is-fav" : ""}" data-play-interactive="1" data-hf-active="${escapeHtml(hf.id)}" title="${hf.isActive ? "Revert to True Form" : "Mark as Active Shape"}">${hf.isActive ? "★ Active" : "☆ Assume"}</button>
                      <button type="button" class="btn btn-danger btn-sm edit-only" data-hf-del="${escapeHtml(hf.id)}">Remove</button>
                    </div>
                  </div>
                  ${
                    hf.baseConcept && hf.baseConcept.trim()
                      ? `<div class="entry-meta" data-hf-meta="${escapeHtml(hf.id)}"><span><strong>Aspect / Concept:</strong> ${escapeHtml(hf.baseConcept)}</span></div>`
                      : `<div class="entry-meta hidden" data-hf-meta="${escapeHtml(hf.id)}"></div>`
                  }
                </div>

                <div class="exalt-card-body">
                  <div class="exalt-grid-2">
                    <div class="field">
                      <label>Hybrid Form Name</label>
                      <input type="text" class="input input-sm" data-hf-str="${escapeHtml(hf.id)}" data-prop="name" value="${escapeHtml(hf.name || "")}" placeholder="e.g., Hybrid Warform, Silver-Fanged Leviathan" />
                    </div>
                    <div class="field">
                      <label>Base Animal / Concept (optional)</label>
                      <input type="text" class="input input-sm" data-hf-str="${escapeHtml(hf.id)}" data-prop="baseConcept" value="${escapeHtml(hf.baseConcept || "")}" placeholder="e.g., Dire Wolf / Tyrant Lizard hybrid" />
                    </div>
                  </div>

                  <div class="exalt-subbox">
                    <div class="card-title-row">
                      <div style="display:flex; align-items:center; gap:0.45rem; flex-wrap:wrap;">
                        <h4>Mutations &amp; Merits (<span data-hf-mut-count="${escapeHtml(hf.id)}">${stats.count}</span>)</h4>
                        <span class="min-badge met" data-hf-dots-sub="${escapeHtml(hf.id)}">Total: ${escapeHtml(dotsSummary)}</span>
                      </div>
                      <button type="button" class="btn btn-secondary btn-sm edit-only" data-hf-add-mut="${escapeHtml(hf.id)}">+ Add Mutation / Merit</button>
                    </div>
                    <div class="muted small" style="margin-top:0.2rem;">
                      Tracked only within this Hybrid Form (does not affect main character Merits budget).
                    </div>
                    <div class="msi-grid msi-grid-2" style="margin-top:0.55rem;" data-hf-mut-list="${escapeHtml(hf.id)}">
                      ${this.renderHybridMutationsHtml(hf)}
                    </div>
                  </div>

                  <div class="field">
                    <label>Hybrid Form Notes &amp; Appearance</label>
                    <textarea class="input notes-area" rows="3" data-hf-str="${escapeHtml(hf.id)}" data-prop="notes" placeholder="Appearance, Deadly Beastman Transformation gifts, natural weapon details, or triggers...">${escapeHtml(hf.notes || "")}</textarea>
                  </div>
                </div>
              </article>
            `;
          })
          .join("");

    return `
      <div class="hybrid-forms-subsection">
        <div class="card-title-row" style="margin-bottom:0.55rem;">
          <div style="display:flex; align-items:center; gap:0.45rem; flex-wrap:wrap;">
            <h3>Hybrid Forms (<span id="hf-total-count">${hybridForms.length}</span>)</h3>
          </div>
          <button type="button" id="btn-add-hybrid-form" class="btn btn-primary btn-sm edit-only">+ Add Hybrid Form</button>
        </div>
        <div class="entry-list">
          ${cardsHtml}
        </div>
      </div>
    `;
  }

  renderLunarFormsSectionInner() {
    const forms = this.character?.lunarForms || [];
    const hybridEnabled = Boolean(this.character?.lunarHybridEnabled);
    const hybridForms = hybridEnabled && Array.isArray(this.character?.lunarHybridForms)
      ? this.character.lunarHybridForms
      : [];
    const totalCount = forms.length + hybridForms.length;
    const allExpanded =
      totalCount > 0 &&
      forms.every((f) => this.expandedLunarForms.has(f.id)) &&
      hybridForms.every((hf) => this.expandedHybridForms.has(hf.id));
    const activeForm = forms.find((f) => f.isActive);
    const activeHybrid = hybridForms.find((hf) => hf.isActive);

    const cardsHtml = !forms.length
      ? `<div class="empty-state">No shapeshifting forms recorded yet. Click <strong>+ Add Form</strong> to record your Spirit Shape or Heart's Blood animal/human forms using corebook stat blocks.</div>`
      : forms
          .map((f) => {
            const isExpanded = this.expandedLunarForms.has(f.id);
            const actions = f.actions || [];
            const attacks = f.attacks || [];

            const actionsHtml = !actions.length
              ? `<div class="muted small">No actions added yet (e.g., Senses, Stealth, Swim, Feats of Strength).</div>`
              : actions
                  .map(
                    (ac) => `
                  <div class="exalt-sub-row exalt-action-row">
                    <input type="text" class="input input-sm" data-lf-act-name="${escapeHtml(f.id)}" data-act-id="${escapeHtml(ac.id)}" value="${escapeHtml(ac.name)}" placeholder="Action (e.g., Senses, Stealth)" aria-label="Action name" />
                    <input type="text" class="input input-sm" data-lf-act-pool="${escapeHtml(f.id)}" data-act-id="${escapeHtml(ac.id)}" value="${escapeHtml(ac.pool)}" placeholder="Pool / note (e.g., 6 dice)" aria-label="Action pool" />
                    <button type="button" class="btn btn-danger btn-sm mini-icon-btn edit-only" data-lf-act-del="${escapeHtml(f.id)}" data-act-id="${escapeHtml(ac.id)}" aria-label="Remove action">✕</button>
                  </div>
                `
                  )
                  .join("");

            const attacksHtml = !attacks.length
              ? `<div class="muted small">No combat attacks added yet (e.g., Bite, Claw, Grapple).</div>`
              : attacks
                  .map(
                    (at) => `
                  <div class="exalt-sub-row exalt-attack-row">
                    <input type="text" class="input input-sm" data-lf-atk-name="${escapeHtml(f.id)}" data-atk-id="${escapeHtml(at.id)}" value="${escapeHtml(at.name)}" placeholder="Attack (e.g., Bite, Grapple)" aria-label="Attack name" />
                    <input type="text" class="input input-sm" data-lf-atk-pool="${escapeHtml(f.id)}" data-atk-id="${escapeHtml(at.id)}" value="${escapeHtml(at.pool)}" placeholder="Pool (e.g., 6 dice)" aria-label="Attack dice pool" />
                    <input type="text" class="input input-sm" data-lf-atk-details="${escapeHtml(f.id)}" data-atk-id="${escapeHtml(at.id)}" value="${escapeHtml(at.details)}" placeholder="Damage / Control (e.g., Damage 14, 5d control)" aria-label="Attack damage or control details" />
                    <button type="button" class="btn btn-danger btn-sm mini-icon-btn edit-only" data-lf-atk-del="${escapeHtml(f.id)}" data-atk-id="${escapeHtml(at.id)}" aria-label="Remove attack">✕</button>
                  </div>
                `
                  )
                  .join("");

            return `
              <article class="entry-card exalt-card ${f.isActive ? "is-primary-highlight" : ""} ${isExpanded ? "is-expanded" : "is-collapsed"}" data-lf-card="${escapeHtml(f.id)}">
                <div class="exalt-card-summary" data-lf-summary="${escapeHtml(f.id)}">
                  <div class="entry-head">
                    <div class="charm-head-left">
                      <button type="button" class="charm-toggle-btn" data-lf-toggle="${escapeHtml(f.id)}" aria-expanded="${isExpanded ? "true" : "false"}">
                        <span class="charm-chevron" aria-hidden="true">${isExpanded ? "▾" : "▸"}</span>
                        <h3 class="entry-title">${escapeHtml(f.name || "Unnamed Form")}</h3>
                      </button>
                      <span class="entry-group-pill">${escapeHtml(f.category || "Animal")}</span>
                      ${f.isActive ? `<span class="keyword-pill">★ Active Form</span>` : ""}
                    </div>
                    <div class="charm-head-actions">
                      <button type="button" class="btn btn-sm fav-btn ${f.isActive ? "is-fav" : ""}" data-play-interactive="1" data-lf-active="${escapeHtml(f.id)}" title="${f.isActive ? "Revert to True Form" : "Mark as Active Shape"}">${f.isActive ? "★ Active" : "☆ Assume"}</button>
                      <button type="button" class="btn btn-danger btn-sm edit-only" data-lf-del="${escapeHtml(f.id)}">Remove</button>
                    </div>
                  </div>
                  <div class="entry-meta">
                    <span><strong>WP:</strong> ${f.willpower}</span>
                    <span><strong>JB:</strong> ${f.joinBattle}d</span>
                    <span><strong>E/P:</strong> ${f.evasion}/${f.parry}</span>
                    <span><strong>Soak/Hard:</strong> ${f.soak}/${f.hardness}</span>
                    ${f.combatMovement ? `<span><strong>Move:</strong> ${escapeHtml(f.combatMovement)}</span>` : ""}
                    ${f.healthLevels ? `<span><strong>HL:</strong> ${escapeHtml(f.healthLevels)}</span>` : ""}
                  </div>
                </div>

                <div class="exalt-card-body">
                  <div class="exalt-grid-2">
                    <div class="field">
                      <label>Form Name</label>
                      <input type="text" class="input input-sm" data-lf-str="${escapeHtml(f.id)}" data-prop="name" value="${escapeHtml(f.name)}" placeholder="e.g., Angler-Lizard, Armored Terror, Tyrant Lizard" />
                    </div>
                    <div class="field">
                      <label>Form Category</label>
                      <select class="select input-sm" data-lf-str="${escapeHtml(f.id)}" data-prop="category">
                        ${LUNAR_FORM_CATEGORIES.map(
                          (cat) => `<option value="${escapeHtml(cat)}" ${cat === f.category ? "selected" : ""}>${escapeHtml(cat)}</option>`
                        ).join("")}
                      </select>
                    </div>
                  </div>

                  <div class="exalt-stat-grid-5">
                    <label class="equip-stat-field"><span>Willpower</span><input type="number" inputmode="numeric" min="0" class="input input-sm" data-lf-num="${escapeHtml(f.id)}" data-prop="willpower" value="${f.willpower}" /></label>
                    <label class="equip-stat-field"><span>Join Battle</span><input type="number" inputmode="numeric" min="0" class="input input-sm" data-lf-num="${escapeHtml(f.id)}" data-prop="joinBattle" value="${f.joinBattle}" /></label>
                    <label class="equip-stat-field"><span>Essence</span><input type="number" inputmode="numeric" min="1" class="input input-sm" data-lf-num="${escapeHtml(f.id)}" data-prop="essence" value="${f.essence}" /></label>
                    <label class="equip-stat-field"><span>Resolve</span><input type="number" inputmode="numeric" min="0" class="input input-sm" data-lf-num="${escapeHtml(f.id)}" data-prop="resolve" value="${f.resolve}" /></label>
                    <label class="equip-stat-field"><span>Guile</span><input type="number" inputmode="numeric" min="0" class="input input-sm" data-lf-num="${escapeHtml(f.id)}" data-prop="guile" value="${f.guile}" /></label>
                  </div>

                  <div class="field">
                    <label>Health Levels</label>
                    <input type="text" class="input input-sm" data-lf-str="${escapeHtml(f.id)}" data-prop="healthLevels" value="${escapeHtml(f.healthLevels || "")}" placeholder="e.g., -0/-1x2/-2x2/-4/Incap." />
                  </div>

                  <!-- Actions -->
                  <div class="exalt-subbox">
                    <div class="card-title-row">
                      <h4>Actions</h4>
                      <button type="button" class="btn btn-secondary btn-sm edit-only" data-lf-add-act="${escapeHtml(f.id)}">+ Add Action</button>
                    </div>
                    <div class="exalt-sub-list">${actionsHtml}</div>
                  </div>

                  <!-- Combat -->
                  <div class="exalt-subbox">
                    <div class="card-title-row">
                      <h4>Combat</h4>
                      <button type="button" class="btn btn-secondary btn-sm edit-only" data-lf-add-atk="${escapeHtml(f.id)}">+ Add Attack</button>
                    </div>
                    <div class="exalt-sub-list" style="margin-bottom:0.55rem;">${attacksHtml}</div>
                    <div class="exalt-stat-grid-5">
                      <label class="equip-stat-field"><span>Combat Move</span><input type="text" class="input input-sm" data-lf-str="${escapeHtml(f.id)}" data-prop="combatMovement" value="${escapeHtml(f.combatMovement || "")}" placeholder="e.g., 4 dice" /></label>
                      <label class="equip-stat-field"><span>Evasion</span><input type="number" inputmode="numeric" class="input input-sm" data-lf-num="${escapeHtml(f.id)}" data-prop="evasion" value="${f.evasion}" /></label>
                      <label class="equip-stat-field"><span>Parry</span><input type="number" inputmode="numeric" class="input input-sm" data-lf-num="${escapeHtml(f.id)}" data-prop="parry" value="${f.parry}" /></label>
                      <label class="equip-stat-field"><span>Soak</span><input type="number" inputmode="numeric" class="input input-sm" data-lf-num="${escapeHtml(f.id)}" data-prop="soak" value="${f.soak}" /></label>
                      <label class="equip-stat-field"><span>Hardness</span><input type="number" inputmode="numeric" min="0" class="input input-sm" data-lf-num="${escapeHtml(f.id)}" data-prop="hardness" value="${f.hardness}" /></label>
                    </div>
                  </div>

                  <!-- Special Attacks & Merits/Notes -->
                  <div class="exalt-grid-2">
                    <div class="field">
                      <label>Special Attacks</label>
                      <textarea class="input notes-area" rows="3" data-lf-str="${escapeHtml(f.id)}" data-prop="specialAttacks" placeholder="e.g., Lunging Bite (short range bite/grapple), Tail Decoy...">${escapeHtml(f.specialAttacks || "")}</textarea>
                    </div>
                    <div class="field">
                      <label>Merits &amp; Special Notes</label>
                      <textarea class="input notes-area" rows="3" data-lf-str="${escapeHtml(f.id)}" data-prop="meritsAndNotes" placeholder="e.g., Aquatic Vision (+3 dice underwater), Legendary Size, instincts, tells...">${escapeHtml(f.meritsAndNotes || "")}</textarea>
                    </div>
                  </div>
                </div>
              </article>
            `;
          })
          .join("");

    const activePillHtml = activeHybrid
      ? `<span class="keyword-pill">Active: ${escapeHtml(activeHybrid.name || "Hybrid Form")} (Hybrid)</span>`
      : activeForm
      ? `<span class="keyword-pill">Active: ${escapeHtml(activeForm.name || "Unnamed Form")}</span>`
      : `<span class="entry-group-pill">True Form</span>`;

    return `
      <div class="card-title-row">
        <div style="display:flex; align-items:center; gap:0.5rem; flex-wrap:wrap;">
          <h2>Shapeshifting — Forms (${totalCount})</h2>
          ${activePillHtml}
        </div>
        <div style="display:flex; gap:0.4rem; flex-wrap:wrap; align-items:center;">
          ${
            totalCount > 0
              ? `<button type="button" id="btn-lf-toggle-all" class="btn btn-secondary btn-sm">${allExpanded ? "Collapse All" : "Expand All"}</button>`
              : ""
          }
          <button type="button" id="btn-add-lunar-form" class="btn btn-primary btn-sm edit-only">+ Add Form</button>
        </div>
      </div>

      <div class="hybrid-toggle-bar edit-only">
        <label class="toggle-switch-label" for="lf-hybrid-toggle">
          <input type="checkbox" id="lf-hybrid-toggle" class="toggle-switch-input" ${hybridEnabled ? "checked" : ""} />
          <span class="toggle-switch-track" aria-hidden="true"></span>
          <span><strong>Hybrid Form</strong></span>
        </label>
        ${
          hybridEnabled
            ? `<div class="hybrid-count-control">
                <span class="muted small">Hybrid Forms:</span>
                <div class="stepper hybrid-stepper">
                  <button type="button" class="btn btn-sm" id="btn-hf-dec" ${hybridForms.length === 0 ? "disabled" : ""} title="Remove last Hybrid Form" aria-label="Remove last Hybrid Form">−</button>
                  <span class="stepper-val" id="val-hf-count">${hybridForms.length}</span>
                  <button type="button" class="btn btn-sm" id="btn-hf-inc" title="Add another Hybrid Form" aria-label="Add another Hybrid Form">+</button>
                </div>
              </div>`
            : `<span class="muted small">Toggle on to track Hybrid Form mutations &amp; merits separately from regular shapes.</span>`
        }
      </div>

      ${this.renderHybridFormsBlockHtml()}

      <div class="muted small" style="margin-bottom:0.65rem;">
        Track Spirit Shape and Heart's Blood forms using corebook antagonist stat blocks. Tap any form header to expand or collapse.
      </div>
      <div class="entry-list">
        ${cardsHtml}
      </div>
    `;
  }

  refreshLunarFormsSection({ focusFormId = null, focusHybridId = null, focusMutKey = null } = {}) {
    const sec = this.root.querySelector("#sheet-lunar-forms-section");
    if (!sec) return;
    sec.innerHTML = this.renderLunarFormsSectionInner();
    this.bindLunarFormsEvents();
    this.applyLockState(sec);
    if (focusMutKey) {
      const [hfId, mutId] = focusMutKey;
      const inp = sec.querySelector(`[data-hf-mut-name="${hfId}"][data-mut-id="${mutId}"]`);
      if (inp) {
        inp.focus();
        inp.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
    } else if (focusHybridId) {
      const inp = sec.querySelector(`[data-hf-str="${focusHybridId}"][data-prop="name"]`);
      if (inp) {
        inp.focus();
        inp.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
    } else if (focusFormId) {
      const inp = sec.querySelector(`[data-lf-str="${focusFormId}"][data-prop="name"]`);
      if (inp) {
        inp.focus();
        inp.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
    }
  }

  bindLunarFormsEvents() {
    const sec = this.root.querySelector("#sheet-lunar-forms-section");
    if (!sec || !this.character) return;
    if (!Array.isArray(this.character.lunarForms)) this.character.lunarForms = [];
    if (!Array.isArray(this.character.lunarHybridForms)) this.character.lunarHybridForms = [];

    const syncToggleAllButton = () => {
      const toggleAllBtn = sec.querySelector("#btn-lf-toggle-all");
      if (!toggleAllBtn) return;
      const forms = this.character.lunarForms || [];
      const hForms = this.character.lunarHybridEnabled ? (this.character.lunarHybridForms || []) : [];
      const allExp =
        forms.every((f) => this.expandedLunarForms.has(f.id)) &&
        hForms.every((hf) => this.expandedHybridForms.has(hf.id));
      toggleAllBtn.textContent = allExp ? "Collapse All" : "Expand All";
    };

    const syncHybridDotsBadges = (hf) => {
      const stats = this.computeHybridMutationStats(hf);
      const summary = this.formatHybridDotsSummary(stats);
      const pillEl = sec.querySelector(`[data-hf-dots-pill="${hf.id}"]`);
      if (pillEl) pillEl.textContent = summary;
      const subEl = sec.querySelector(`[data-hf-dots-sub="${hf.id}"]`);
      if (subEl) subEl.textContent = `Total: ${summary}`;
      const countEl = sec.querySelector(`[data-hf-mut-count="${hf.id}"]`);
      if (countEl) countEl.textContent = String(stats.count);
    };

    // Hybrid Form toggle switch
    sec.querySelector("#lf-hybrid-toggle")?.addEventListener("change", (e) => {
      if (!this.editMode) return;
      const enabled = e.target.checked;
      this.character.lunarHybridEnabled = enabled;
      if (enabled && this.character.lunarHybridForms.length === 0) {
        const hf = this.createBlankHybridForm(0);
        this.character.lunarHybridForms.push(hf);
        this.expandedHybridForms.add(hf.id);
        this.scheduleSave();
        this.refreshLunarFormsSection({ focusHybridId: hf.id });
        return;
      }
      if (!enabled) {
        this.character.lunarHybridForms.forEach((hf) => {
          hf.isActive = false;
        });
      }
      this.scheduleSave();
      this.refreshLunarFormsSection();
    });

    // Hybrid Form count stepper + / Add button
    const addHybridForm = () => {
      if (!this.editMode) return;
      this.character.lunarHybridEnabled = true;
      const hf = this.createBlankHybridForm(this.character.lunarHybridForms.length);
      this.character.lunarHybridForms.push(hf);
      this.expandedHybridForms.add(hf.id);
      this.scheduleSave();
      this.refreshLunarFormsSection({ focusHybridId: hf.id });
    };
    sec.querySelector("#btn-hf-inc")?.addEventListener("click", addHybridForm);
    sec.querySelector("#btn-add-hybrid-form")?.addEventListener("click", addHybridForm);

    // Hybrid Form count stepper −
    sec.querySelector("#btn-hf-dec")?.addEventListener("click", () => {
      if (!this.editMode) return;
      const list = this.character.lunarHybridForms;
      if (!list.length) return;
      const last = list[list.length - 1];
      const hasData = (last.mutations || []).length > 0 || (last.notes || "").trim().length > 0;
      if (hasData && !confirm(`Remove "${(last.name || "").trim() || "Hybrid Form"}" and its mutations?`)) {
        return;
      }
      list.pop();
      this.expandedHybridForms.delete(last.id);
      this.scheduleSave();
      this.refreshLunarFormsSection();
    });

    // Collapse / Expand individual Hybrid Form
    sec.querySelectorAll("[data-hf-summary]").forEach((summaryEl) => {
      summaryEl.addEventListener("click", (e) => {
        if (e.target.closest(".charm-head-actions")) return;
        const id = summaryEl.dataset.hfSummary;
        if (this.expandedHybridForms.has(id)) this.expandedHybridForms.delete(id);
        else this.expandedHybridForms.add(id);
        const card = summaryEl.closest("[data-hf-card]");
        const expanded = this.expandedHybridForms.has(id);
        if (card) {
          card.classList.toggle("is-expanded", expanded);
          card.classList.toggle("is-collapsed", !expanded);
          const btn = card.querySelector(`[data-hf-toggle="${id}"]`);
          if (btn) {
            btn.setAttribute("aria-expanded", String(expanded));
            const chev = btn.querySelector(".charm-chevron");
            if (chev) chev.textContent = expanded ? "▾" : "▸";
          }
        }
        syncToggleAllButton();
      });
    });

    // Mark Active Hybrid Form (exclusive across all regular & hybrid forms)
    sec.querySelectorAll("[data-hf-active]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.hfActive;
        const target = this.character.lunarHybridForms.find((hf) => hf.id === id);
        if (!target) return;
        const next = !target.isActive;
        this.character.lunarForms.forEach((f) => {
          f.isActive = false;
        });
        this.character.lunarHybridForms.forEach((hf) => {
          hf.isActive = hf.id === id ? next : false;
        });
        this.scheduleSave();
        this.refreshLunarFormsSection();
      });
    });

    // Delete individual Hybrid Form
    sec.querySelectorAll("[data-hf-del]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.hfDel;
        const hf = this.character.lunarHybridForms.find((x) => x.id === id);
        if (!hf) return;
        const hasData = (hf.mutations || []).length > 0 || (hf.notes || "").trim().length > 0;
        if (hasData && !confirm(`Remove "${(hf.name || "").trim() || "Hybrid Form"}" and its mutations?`)) {
          return;
        }
        this.character.lunarHybridForms = this.character.lunarHybridForms.filter((x) => x.id !== id);
        this.expandedHybridForms.delete(id);
        this.scheduleSave();
        this.refreshLunarFormsSection();
      });
    });

    // Hybrid Form string fields (name, baseConcept, notes)
    sec.querySelectorAll("[data-hf-str]").forEach((el) => {
      el.addEventListener("input", () => {
        const hf = this.character.lunarHybridForms.find((x) => x.id === el.dataset.hfStr);
        if (!hf) return;
        hf[el.dataset.prop] = el.value;
        const card = sec.querySelector(`[data-hf-card="${hf.id}"]`);
        if (card) {
          if (el.dataset.prop === "name") {
            const titleEl = card.querySelector(".entry-title");
            if (titleEl) titleEl.textContent = (hf.name || "").trim() || "Hybrid Form";
          } else if (el.dataset.prop === "baseConcept") {
            const metaEl = card.querySelector(`[data-hf-meta="${hf.id}"]`);
            if (metaEl) {
              const val = (hf.baseConcept || "").trim();
              metaEl.innerHTML = val ? `<span><strong>Aspect / Concept:</strong> ${escapeHtml(val)}</span>` : "";
              metaEl.classList.toggle("hidden", !val);
            }
          }
        }
        this.scheduleSave();
      });
    });

    // Add Mutation / Merit inside a Hybrid Form
    sec.querySelectorAll("[data-hf-add-mut]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!this.editMode) return;
        const hf = this.character.lunarHybridForms.find((x) => x.id === btn.dataset.hfAddMut);
        if (!hf) return;
        if (!Array.isArray(hf.mutations)) hf.mutations = [];
        const mut = { id: makeId("hmut"), name: "", rating: 1, notes: "", isFree: false };
        hf.mutations.push(mut);
        this.expandedHybridForms.add(hf.id);
        this.scheduleSave();
        this.refreshLunarFormsSection({ focusMutKey: [hf.id, mut.id] });
      });
    });

    // Edit Mutation / Merit name & notes
    sec.querySelectorAll("[data-hf-mut-name]").forEach((el) => {
      el.addEventListener("input", () => {
        const hf = this.character.lunarHybridForms.find((x) => x.id === el.dataset.hfMutName);
        const m = hf?.mutations?.find((x) => x.id === el.dataset.mutId);
        if (m) {
          m.name = el.value;
          this.scheduleSave();
        }
      });
    });
    sec.querySelectorAll("[data-hf-mut-notes]").forEach((el) => {
      el.addEventListener("input", () => {
        const hf = this.character.lunarHybridForms.find((x) => x.id === el.dataset.hfMutNotes);
        const m = hf?.mutations?.find((x) => x.id === el.dataset.mutId);
        if (m) {
          m.notes = el.value;
          this.scheduleSave();
        }
      });
    });

    // Edit Mutation / Merit dots
    sec.querySelectorAll("[data-hf-mut-dot]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const hf = this.character.lunarHybridForms.find((x) => x.id === btn.dataset.hfMutDot);
        const m = hf?.mutations?.find((x) => x.id === btn.dataset.mutId);
        if (!m) return;
        const val = Number(btn.dataset.val);
        const min = m.isFree ? 0 : 1;
        m.rating = m.rating === val ? Math.max(min, val - 1) : val;
        const track = btn.closest(".dot-track");
        track?.querySelectorAll(".dot-btn").forEach((d) => {
          d.classList.toggle("filled", Number(d.dataset.val) <= m.rating);
        });
        const numInput = sec.querySelector(`[data-hf-mut-rating-num="${hf.id}"][data-mut-id="${m.id}"]`);
        if (numInput) numInput.value = String(m.rating);
        syncHybridDotsBadges(hf);
        this.scheduleSave();
      });
    });

    // Edit Free Mutation / Merit exact dot number input
    sec.querySelectorAll("[data-hf-mut-rating-num]").forEach((el) => {
      const syncNum = (finalize) => {
        const hf = this.character.lunarHybridForms.find((x) => x.id === el.dataset.hfMutRatingNum);
        const m = hf?.mutations?.find((x) => x.id === el.dataset.mutId);
        if (!m) return;
        const raw = el.value.trim();
        if (raw === "" && !finalize) return;
        const parsed = Number(raw);
        const next = Number.isFinite(parsed) ? Math.max(0, Math.floor(parsed)) : 0;
        m.rating = next;
        if (finalize) el.value = String(next);
        const row = el.closest(".merit-rating-row");
        row?.querySelectorAll(".dot-btn").forEach((d) => {
          d.classList.toggle("filled", Number(d.dataset.val) <= m.rating);
        });
        syncHybridDotsBadges(hf);
        this.scheduleSave();
      };
      el.addEventListener("input", () => syncNum(false));
      el.addEventListener("change", () => syncNum(true));
    });

    // Toggle Free on Mutation / Merit
    sec.querySelectorAll("[data-hf-mut-free]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!this.editMode) return;
        const hf = this.character.lunarHybridForms.find((x) => x.id === btn.dataset.hfMutFree);
        const m = hf?.mutations?.find((x) => x.id === btn.dataset.mutId);
        if (!m) return;
        m.isFree = !m.isFree;
        if (!m.isFree) {
          m.rating = Math.max(1, Math.min(5, Math.floor(Number(m.rating) || 1)));
        }
        this.scheduleSave();
        this.refreshLunarFormsSection();
      });
    });

    // Delete Mutation / Merit
    sec.querySelectorAll("[data-hf-mut-del]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const hf = this.character.lunarHybridForms.find((x) => x.id === btn.dataset.hfMutDel);
        if (!hf) return;
        hf.mutations = (hf.mutations || []).filter((x) => x.id !== btn.dataset.mutId);
        this.scheduleSave();
        this.refreshLunarFormsSection();
      });
    });

    // Regular Lunar Form events
    sec.querySelector("#btn-add-lunar-form")?.addEventListener("click", () => {
      const isFirst = this.character.lunarForms.length === 0;
      const form = {
        id: makeId("form"),
        name: "",
        category: isFirst ? "Spirit Shape" : "Animal",
        isActive: false,
        essence: 1,
        willpower: 3,
        joinBattle: 3,
        resolve: 1,
        guile: 1,
        healthLevels: "-0/-1x2/-2x2/-4/Incap.",
        actions: [{ id: makeId("act"), name: "Senses", pool: "4 dice" }],
        attacks: [{ id: makeId("atk"), name: "Bite", pool: "6 dice", details: "Damage 14" }],
        combatMovement: "4 dice",
        evasion: 3,
        parry: 2,
        soak: 3,
        hardness: 0,
        specialAttacks: "",
        meritsAndNotes: "",
      };
      this.character.lunarForms.push(form);
      this.expandedLunarForms.add(form.id);
      this.scheduleSave();
      this.refreshLunarFormsSection({ focusFormId: form.id });
    });

    sec.querySelector("#btn-lf-toggle-all")?.addEventListener("click", () => {
      const forms = this.character.lunarForms || [];
      const hForms = this.character.lunarHybridEnabled ? (this.character.lunarHybridForms || []) : [];
      const allExpanded =
        forms.every((f) => this.expandedLunarForms.has(f.id)) &&
        hForms.every((hf) => this.expandedHybridForms.has(hf.id));
      if (allExpanded) {
        this.expandedLunarForms.clear();
        this.expandedHybridForms.clear();
      } else {
        forms.forEach((f) => this.expandedLunarForms.add(f.id));
        hForms.forEach((hf) => this.expandedHybridForms.add(hf.id));
      }
      this.refreshLunarFormsSection();
    });

    // Collapse / Expand individual form
    sec.querySelectorAll("[data-lf-summary]").forEach((summaryEl) => {
      summaryEl.addEventListener("click", (e) => {
        if (e.target.closest(".charm-head-actions")) return;
        const id = summaryEl.dataset.lfSummary;
        if (this.expandedLunarForms.has(id)) this.expandedLunarForms.delete(id);
        else this.expandedLunarForms.add(id);
        const card = summaryEl.closest("[data-lf-card]");
        const expanded = this.expandedLunarForms.has(id);
        if (card) {
          card.classList.toggle("is-expanded", expanded);
          card.classList.toggle("is-collapsed", !expanded);
          const btn = card.querySelector(`[data-lf-toggle="${id}"]`);
          if (btn) {
            btn.setAttribute("aria-expanded", String(expanded));
            const chev = btn.querySelector(".charm-chevron");
            if (chev) chev.textContent = expanded ? "▾" : "▸";
          }
        }
        syncToggleAllButton();
      });
    });

    // Mark Active Shape (only one active at a time across regular & hybrid forms)
    sec.querySelectorAll("[data-lf-active]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.lfActive;
        const target = this.character.lunarForms.find((f) => f.id === id);
        if (!target) return;
        const next = !target.isActive;
        this.character.lunarForms.forEach((f) => {
          f.isActive = f.id === id ? next : false;
        });
        this.character.lunarHybridForms.forEach((hf) => {
          hf.isActive = false;
        });
        this.scheduleSave();
        this.refreshLunarFormsSection();
      });
    });

    // Delete form
    sec.querySelectorAll("[data-lf-del]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.lfDel;
        this.character.lunarForms = this.character.lunarForms.filter((f) => f.id !== id);
        this.expandedLunarForms.delete(id);
        this.scheduleSave();
        this.refreshLunarFormsSection();
      });
    });

    // Helper to live-update collapsed summary bar without re-rendering
    const syncFormSummary = (f) => {
      const card = sec.querySelector(`[data-lf-card="${f.id}"]`);
      if (!card) return;
      const titleEl = card.querySelector(".entry-title");
      if (titleEl) titleEl.textContent = f.name || "Unnamed Form";
      const pillEl = card.querySelector(".entry-group-pill");
      if (pillEl) pillEl.textContent = f.category || "Animal";
      const metaEl = card.querySelector(".entry-meta");
      if (metaEl) {
        metaEl.innerHTML = `
          <span><strong>WP:</strong> ${f.willpower}</span>
          <span><strong>JB:</strong> ${f.joinBattle}d</span>
          <span><strong>E/P:</strong> ${f.evasion}/${f.parry}</span>
          <span><strong>Soak/Hard:</strong> ${f.soak}/${f.hardness}</span>
          ${f.combatMovement ? `<span><strong>Move:</strong> ${escapeHtml(f.combatMovement)}</span>` : ""}
          ${f.healthLevels ? `<span><strong>HL:</strong> ${escapeHtml(f.healthLevels)}</span>` : ""}
        `;
      }
    };

    // String/select fields
    sec.querySelectorAll("[data-lf-str]").forEach((el) => {
      const evt = el.tagName === "SELECT" ? "change" : "input";
      el.addEventListener(evt, () => {
        const f = this.character.lunarForms.find((x) => x.id === el.dataset.lfStr);
        if (!f) return;
        f[el.dataset.prop] = el.value;
        syncFormSummary(f);
        this.scheduleSave();
      });
    });

    // Numeric fields
    sec.querySelectorAll("[data-lf-num]").forEach((el) => {
      el.addEventListener("input", () => {
        const f = this.character.lunarForms.find((x) => x.id === el.dataset.lfNum);
        if (!f) return;
        f[el.dataset.prop] = Number(el.value) || 0;
        syncFormSummary(f);
        this.scheduleSave();
      });
    });

    // Actions add / edit / remove
    sec.querySelectorAll("[data-lf-add-act]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const f = this.character.lunarForms.find((x) => x.id === btn.dataset.lfAddAct);
        if (!f) return;
        if (!Array.isArray(f.actions)) f.actions = [];
        f.actions.push({ id: makeId("act"), name: "", pool: "" });
        this.expandedLunarForms.add(f.id);
        this.scheduleSave();
        this.refreshLunarFormsSection();
      });
    });
    sec.querySelectorAll("[data-lf-act-name]").forEach((el) => {
      el.addEventListener("input", () => {
        const f = this.character.lunarForms.find((x) => x.id === el.dataset.lfActName);
        const ac = f?.actions?.find((a) => a.id === el.dataset.actId);
        if (ac) { ac.name = el.value; this.scheduleSave(); }
      });
    });
    sec.querySelectorAll("[data-lf-act-pool]").forEach((el) => {
      el.addEventListener("input", () => {
        const f = this.character.lunarForms.find((x) => x.id === el.dataset.lfActPool);
        const ac = f?.actions?.find((a) => a.id === el.dataset.actId);
        if (ac) { ac.pool = el.value; this.scheduleSave(); }
      });
    });
    sec.querySelectorAll("[data-lf-act-del]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const f = this.character.lunarForms.find((x) => x.id === btn.dataset.lfActDel);
        if (!f) return;
        f.actions = (f.actions || []).filter((a) => a.id !== btn.dataset.actId);
        this.scheduleSave();
        this.refreshLunarFormsSection();
      });
    });

    // Attacks add / edit / remove
    sec.querySelectorAll("[data-lf-add-atk]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const f = this.character.lunarForms.find((x) => x.id === btn.dataset.lfAddAtk);
        if (!f) return;
        if (!Array.isArray(f.attacks)) f.attacks = [];
        f.attacks.push({ id: makeId("atk"), name: "", pool: "", details: "" });
        this.expandedLunarForms.add(f.id);
        this.scheduleSave();
        this.refreshLunarFormsSection();
      });
    });
    sec.querySelectorAll("[data-lf-atk-name]").forEach((el) => {
      el.addEventListener("input", () => {
        const f = this.character.lunarForms.find((x) => x.id === el.dataset.lfAtkName);
        const at = f?.attacks?.find((a) => a.id === el.dataset.atkId);
        if (at) { at.name = el.value; this.scheduleSave(); }
      });
    });
    sec.querySelectorAll("[data-lf-atk-pool]").forEach((el) => {
      el.addEventListener("input", () => {
        const f = this.character.lunarForms.find((x) => x.id === el.dataset.lfAtkPool);
        const at = f?.attacks?.find((a) => a.id === el.dataset.atkId);
        if (at) { at.pool = el.value; this.scheduleSave(); }
      });
    });
    sec.querySelectorAll("[data-lf-atk-details]").forEach((el) => {
      el.addEventListener("input", () => {
        const f = this.character.lunarForms.find((x) => x.id === el.dataset.lfAtkDetails);
        const at = f?.attacks?.find((a) => a.id === el.dataset.atkId);
        if (at) { at.details = el.value; this.scheduleSave(); }
      });
    });
    sec.querySelectorAll("[data-lf-atk-del]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const f = this.character.lunarForms.find((x) => x.id === btn.dataset.lfAtkDel);
        if (!f) return;
        f.attacks = (f.attacks || []).filter((a) => a.id !== btn.dataset.atkId);
        this.scheduleSave();
        this.refreshLunarFormsSection();
      });
    });
  }

  /* =========================================================
     Sidereals — Resplendent Destinies Tracker
     ========================================================= */

  renderDestiniesSectionInner() {
    const c = this.character;
    const list = c?.resplendentDestinies || [];
    const ess = Math.max(1, Number(c?.essence) || 1);
    const maxDestinies = ess + 3;
    const coverCheckDice = Math.min(7, ess + 2);
    const nonLostCount = list.filter((d) => d.status !== "Lost").length;
    const overCap = nonLostCount > maxDestinies;
    const worn = list.find((d) => d.isActive && d.status !== "Lost");
    const allExpanded = list.length > 0 && list.every((d) => this.expandedDestinies.has(d.id));

    const constellationOptionsHtml = SIDEREAL_CONSTELLATIONS.flatMap((grp) =>
      grp.constellations.map((con) => `<option value="${escapeHtml(con)} (${escapeHtml(grp.maiden)})"></option>`)
    ).join("");

    const cardsHtml = !list.length
      ? `<div class="empty-state">No Resplendent Destinies woven yet. Click <strong>+ Add Destiny</strong> to craft a cover identity (1 scene, 1 WP).</div>`
      : list
          .map((d) => {
            const isExpanded = this.expandedDestinies.has(d.id);
            const statusCls =
              d.status === "Lost" ? "status-lost" : d.status === "Frayed" ? "status-frayed" : "status-intact";
            const isWearing = Boolean(d.isActive && d.status !== "Lost");

            return `
              <article class="entry-card exalt-card ${isWearing ? "is-primary-highlight" : ""} ${d.status === "Lost" ? "is-dimmed-card" : ""} ${isExpanded ? "is-expanded" : "is-collapsed"}" data-dest-card="${escapeHtml(d.id)}">
                <div class="exalt-card-summary" data-dest-summary="${escapeHtml(d.id)}">
                  <div class="entry-head">
                    <div class="charm-head-left">
                      <button type="button" class="charm-toggle-btn" data-dest-toggle="${escapeHtml(d.id)}" aria-expanded="${isExpanded ? "true" : "false"}">
                        <span class="charm-chevron" aria-hidden="true">${isExpanded ? "▾" : "▸"}</span>
                        <h3 class="entry-title">${escapeHtml(d.name || "Unnamed Identity")}</h3>
                      </button>
                      ${d.constellation ? `<span class="entry-group-pill">${escapeHtml(d.constellation)}</span>` : ""}
                      <span class="destiny-status-pill ${statusCls}" data-dest-status-badge="${escapeHtml(d.id)}">${escapeHtml(d.status)}</span>
                      ${isWearing ? `<span class="keyword-pill">★ Wearing</span>` : ""}
                    </div>
                    <div class="charm-head-actions">
                      <button type="button" class="btn btn-sm fav-btn ${isWearing ? "is-fav" : ""}" data-play-interactive="1" data-dest-wear="${escapeHtml(d.id)}" ${d.status === "Lost" ? "disabled" : ""} title="${isWearing ? "Slough off destiny reflexively" : "Don this destiny (misc. action, 1/scene)"}">
                        ${isWearing ? "★ Wearing" : "☆ Wear"}
                      </button>
                      <button type="button" class="btn btn-danger btn-sm edit-only" data-dest-del="${escapeHtml(d.id)}">Discard</button>
                    </div>
                  </div>
                  ${
                    d.trappings
                      ? `<div class="entry-meta"><span><strong>Trappings / Disguise:</strong> ${escapeHtml(d.trappings)}</span></div>`
                      : ""
                  }
                </div>

                <div class="exalt-card-body">
                  <div class="exalt-grid-3">
                    <div class="field">
                      <label>Role / Identity</label>
                      <input type="text" class="input input-sm" data-dest-str="${escapeHtml(d.id)}" data-prop="name" value="${escapeHtml(d.name)}" placeholder="e.g., Wandering Fisherman, Imperial Tax Collector" />
                    </div>
                    <div class="field">
                      <label>Constellation (optional)</label>
                      <input type="text" list="sidereal-constellation-list" class="input input-sm" data-dest-str="${escapeHtml(d.id)}" data-prop="constellation" value="${escapeHtml(d.constellation)}" placeholder="Unspecified or choose constellation..." />
                    </div>
                    <div class="field">
                      <label>Cover Status</label>
                      <select class="select input-sm" data-play-interactive="1" data-dest-status="${escapeHtml(d.id)}">
                        ${DESTINY_STATUSES.map(
                          (st) => `<option value="${st}" ${st === d.status ? "selected" : ""}>${st}</option>`
                        ).join("")}
                      </select>
                    </div>
                  </div>

                  <div class="field">
                    <label>Trappings &amp; Concealment Details</label>
                    <input type="text" class="input input-sm" data-dest-str="${escapeHtml(d.id)}" data-prop="trappings" value="${escapeHtml(d.trappings || "")}" placeholder="e.g., Scarf, eyepatch, haircut, guild seal (-3 opposing disguises matching role)" />
                  </div>

                  <div class="field">
                    <label>Established Details, Contacts &amp; Protected Merits</label>
                    <textarea class="input notes-area" rows="3" data-dest-str="${escapeHtml(d.id)}" data-prop="notes" placeholder="Allies/Mentors/Retainers tied to this cover, quirks, cover check history, places visited...">${escapeHtml(d.notes || "")}</textarea>
                  </div>
                </div>
              </article>
            `;
          })
          .join("");

    return `
      <div class="card-title-row">
        <div style="display:flex; align-items:center; gap:0.5rem; flex-wrap:wrap;">
          <h2>Resplendent Destinies</h2>
          <span class="min-badge ${overCap ? "unmet" : "met"}">${nonLostCount} / ${maxDestinies} Active Slots (Ess + 3)</span>
          <span class="entry-group-pill">Cover Check: ${coverCheckDice}d (unmodifiable)</span>
          ${worn ? `<span class="keyword-pill">Wearing: ${escapeHtml(worn.name || "Unnamed")}</span>` : `<span class="entry-group-pill">Unmasked (Arcane Fate Active)</span>`}
        </div>
        <div style="display:flex; gap:0.4rem; flex-wrap:wrap;">
          ${
            list.length > 0
              ? `<button type="button" id="btn-dest-toggle-all" class="btn btn-secondary btn-sm">${allExpanded ? "Collapse All" : "Expand All"}</button>`
              : ""
          }
          <button type="button" id="btn-add-destiny" class="btn btn-primary btn-sm edit-only">+ Add Destiny</button>
        </div>
      </div>

      <details class="exalt-rules-ref">
        <summary>Resplendent Destiny &amp; Cover Check Quick Reference</summary>
        <div class="exalt-rules-grid muted small">
          <div><strong>Weaving &amp; Wearing:</strong> 1 scene + 1 WP to create. Don as misc. action (1/scene); slough off reflexively. Only 1 active at a time. Recedes at Bonfire anima.</div>
          <div><strong>Benefits:</strong> Shields memories &amp; records from Arcane Fate. Rudimentary disguise prevents recognition across covers. Opposing disguise rolls matching role suffer <strong>-3</strong>.</div>
          <div><strong>Cover Checks (${coverCheckDice}d, unmodified):</strong> Fail → <em>Frayed</em> (rest of story). Fail while Frayed → <em>Lost</em> (role blocked rest of story).</div>
          <div><strong>Difficulties:</strong> Out of Character (1 self / 2 observed / 3 expert; +1 major) · Bonfire Anima (1 few / 2 crowd / 3 village / 4 city) · Recognized across covers (2 suspect / 4 believe).</div>
        </div>
      </details>

      <datalist id="sidereal-constellation-list">${constellationOptionsHtml}</datalist>

      <div class="entry-list">
        ${cardsHtml}
      </div>
    `;
  }

  refreshDestiniesSection({ focusDestId = null } = {}) {
    const sec = this.root.querySelector("#sheet-destinies-section");
    if (!sec) return;
    sec.innerHTML = this.renderDestiniesSectionInner();
    this.bindDestiniesEvents();
    this.applyLockState(sec);
    if (focusDestId) {
      const inp = sec.querySelector(`[data-dest-str="${focusDestId}"][data-prop="name"]`);
      if (inp) {
        inp.focus();
        inp.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
    }
  }

  bindDestiniesEvents() {
    const sec = this.root.querySelector("#sheet-destinies-section");
    if (!sec || !this.character) return;
    if (!Array.isArray(this.character.resplendentDestinies)) this.character.resplendentDestinies = [];

    sec.querySelector("#btn-add-destiny")?.addEventListener("click", () => {
      const dest = {
        id: makeId("dest"),
        name: "",
        constellation: "",
        status: "Intact",
        isActive: false,
        trappings: "",
        notes: "",
      };
      this.character.resplendentDestinies.push(dest);
      this.expandedDestinies.add(dest.id);
      this.scheduleSave();
      this.refreshDestiniesSection({ focusDestId: dest.id });
    });

    sec.querySelector("#btn-dest-toggle-all")?.addEventListener("click", () => {
      const list = this.character.resplendentDestinies;
      const allExpanded = list.every((d) => this.expandedDestinies.has(d.id));
      if (allExpanded) this.expandedDestinies.clear();
      else list.forEach((d) => this.expandedDestinies.add(d.id));
      this.refreshDestiniesSection();
    });

    // Collapse / Expand individual destiny
    sec.querySelectorAll("[data-dest-summary]").forEach((summaryEl) => {
      summaryEl.addEventListener("click", (e) => {
        if (e.target.closest(".charm-head-actions")) return;
        const id = summaryEl.dataset.destSummary;
        if (this.expandedDestinies.has(id)) this.expandedDestinies.delete(id);
        else this.expandedDestinies.add(id);
        const card = summaryEl.closest("[data-dest-card]");
        const expanded = this.expandedDestinies.has(id);
        if (card) {
          card.classList.toggle("is-expanded", expanded);
          card.classList.toggle("is-collapsed", !expanded);
          const btn = card.querySelector(`[data-dest-toggle="${id}"]`);
          if (btn) {
            btn.setAttribute("aria-expanded", String(expanded));
            const chev = btn.querySelector(".charm-chevron");
            if (chev) chev.textContent = expanded ? "▾" : "▸";
          }
        }
        const toggleAllBtn = sec.querySelector("#btn-dest-toggle-all");
        if (toggleAllBtn) {
          const allExp = this.character.resplendentDestinies.every((d) => this.expandedDestinies.has(d.id));
          toggleAllBtn.textContent = allExp ? "Collapse All" : "Expand All";
        }
      });
    });

    // Wear / Slough off (only 1 worn at a time)
    sec.querySelectorAll("[data-dest-wear]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (btn.disabled) return;
        const id = btn.dataset.destWear;
        const target = this.character.resplendentDestinies.find((d) => d.id === id);
        if (!target || target.status === "Lost") return;
        const next = !target.isActive;
        this.character.resplendentDestinies.forEach((d) => {
          d.isActive = d.id === id ? next : false;
        });
        this.scheduleSave();
        this.refreshDestiniesSection();
      });
    });

    // Status change
    sec.querySelectorAll("[data-dest-status]").forEach((sel) => {
      sel.addEventListener("change", () => {
        const d = this.character.resplendentDestinies.find((x) => x.id === sel.dataset.destStatus);
        if (!d) return;
        d.status = sel.value;
        if (d.status === "Lost") d.isActive = false;
        this.scheduleSave();
        this.refreshDestiniesSection();
      });
    });

    // Discard destiny
    sec.querySelectorAll("[data-dest-del]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.destDel;
        this.character.resplendentDestinies = this.character.resplendentDestinies.filter((d) => d.id !== id);
        this.expandedDestinies.delete(id);
        this.scheduleSave();
        this.refreshDestiniesSection();
      });
    });

    // String fields
    sec.querySelectorAll("[data-dest-str]").forEach((el) => {
      el.addEventListener("input", () => {
        const d = this.character.resplendentDestinies.find((x) => x.id === el.dataset.destStr);
        if (!d) return;
        d[el.dataset.prop] = el.value;
        const card = sec.querySelector(`[data-dest-card="${d.id}"]`);
        if (card && el.dataset.prop === "name") {
          const titleEl = card.querySelector(".entry-title");
          if (titleEl) titleEl.textContent = d.name || "Unnamed Identity";
        }
        this.scheduleSave();
      });
    });
  }

  /* =========================================================
     Infernals — Devil-Body Apotheosis Builder & Tracker
     ========================================================= */

  renderDevilBodySectionInner() {
    const c = this.character;
    c.devilBody = normalizeDevilBody(c.devilBody);
    const db = c.devilBody;
    const sum = computeDevilBodySummary(c);

    // Ensure healthDamage array matches total boxes
    const totalBoxes = sum.zeroHealthCount + sum.minusTwoHealthCount;
    const dmg = Array.isArray(db.healthDamage) ? db.healthDamage : [];
    const renderHealthCells = (startIdx, count) => {
      const cells = [];
      for (let i = 0; i < count; i++) {
        const idx = startIdx + i;
        const st = dmg[idx] || "";
        const sym = st === "B" ? "/" : st === "L" ? "X" : st === "A" ? "✱" : "";
        cells.push(
          `<button type="button" class="health-cell ${st ? `dmg-${st}` : ""}" data-play-interactive="1" data-db-hl="${idx}" title="Click to cycle: Empty → / (B) → X (L) → ✱ (A)">
            <span class="health-mark">${sym}</span>
          </button>`
        );
      }
      return cells.join("");
    };
    const filledBoxes = dmg.slice(0, totalBoxes).filter(Boolean).length;

    const powersHtml = !db.powers.length
      ? `<div class="muted small">No Devil-Body Powers selected yet. Pick from the catalog above or add a custom power (5 dots total).</div>`
      : db.powers
          .map((p) => {
            const extraDot = p.isTorment ? getDevilBodyVectorExtraDot(p.vector) : 0;
            const totalDots = (Number(p.dots) || 0) + extraDot;
            return `
              <div class="db-item-card">
                <div class="db-item-top">
                  <input type="text" class="input input-sm db-item-name" data-db-pwr-str="${escapeHtml(p.id)}" data-prop="name" value="${escapeHtml(p.name)}" placeholder="Power name" aria-label="Power name" />
                  <label class="db-inline-field muted small">
                    <span>Dots:</span>
                    <input type="number" min="0" max="10" inputmode="numeric" class="input input-sm db-dots-input" data-db-pwr-num="${escapeHtml(p.id)}" data-prop="dots" value="${p.dots}" aria-label="Power base dots" />
                  </label>
                  <label class="db-inline-check small">
                    <input type="checkbox" data-db-pwr-torment="${escapeHtml(p.id)}" ${p.isTorment ? "checked" : ""} />
                    <span>Torment</span>
                  </label>
                  <span class="keyword-pill">${totalDots}•</span>
                  <button type="button" class="btn btn-danger btn-sm mini-icon-btn edit-only" data-db-pwr-del="${escapeHtml(p.id)}" aria-label="Remove power">✕</button>
                </div>
                <div class="exalt-grid-2">
                  ${
                    p.isTorment
                      ? `<div class="field">
                          <label>Torment Vector</label>
                          <select class="select input-sm" data-db-pwr-vector="${escapeHtml(p.id)}">
                            ${DEVIL_BODY_VECTORS.map(
                              (v) => `<option value="${escapeHtml(v.id)}" ${v.id === p.vector ? "selected" : ""}>${escapeHtml(v.label)}</option>`
                            ).join("")}
                          </select>
                        </div>`
                      : ""
                  }
                  <div class="field">
                    <label>Chosen Pool / Weapon / Scope (if applicable)</label>
                    <input type="text" class="input input-sm" data-db-pwr-str="${escapeHtml(p.id)}" data-prop="pool" value="${escapeHtml(p.pool || "")}" placeholder="e.g., Strength + Brawl, Intel + Lore, Artifact Goremaul..." />
                  </div>
                </div>
                <textarea class="input notes-area" rows="2" data-db-pwr-str="${escapeHtml(p.id)}" data-prop="description" placeholder="Mechanics, chosen variants, and special rules...">${escapeHtml(p.description || "")}</textarea>
              </div>
            `;
          })
          .join("");

    const mutationsHtml = !db.mutations.length
      ? `<div class="muted small">No Devil-Body Mutations added yet (5 dots default; 11 with Extreme Transformation).</div>`
      : db.mutations
          .map(
            (m) => `
            <div class="db-item-card">
              <div class="db-item-top">
                <input type="text" class="input input-sm db-item-name" data-db-mut-str="${escapeHtml(m.id)}" data-prop="name" value="${escapeHtml(m.name)}" placeholder="Mutation (e.g., Unusual Hide, Carapace, Inhuman Visage)" aria-label="Mutation name" />
                <label class="db-inline-field muted small">
                  <span>Dots:</span>
                  <input type="number" min="0" max="10" inputmode="numeric" class="input input-sm db-dots-input" data-db-mut-num="${escapeHtml(m.id)}" data-prop="dots" value="${m.dots}" aria-label="Mutation dots" />
                </label>
                <span class="entry-group-pill">${m.dots}•</span>
                <button type="button" class="btn btn-danger btn-sm mini-icon-btn edit-only" data-db-mut-del="${escapeHtml(m.id)}" aria-label="Remove mutation">✕</button>
              </div>
              <input type="text" class="input input-sm" data-db-mut-str="${escapeHtml(m.id)}" data-prop="description" value="${escapeHtml(m.description || "")}" placeholder="Effect / mechanical notes (optional)" />
            </div>
          `
          )
          .join("");

    return `
      <div class="card-title-row">
        <div style="display:flex; align-items:center; gap:0.5rem; flex-wrap:wrap;">
          <h2>Devil-Body Apotheosis</h2>
          <span class="min-badge ${sum.powerDotsSpent > sum.powerDotsMax ? "unmet" : "met"}">Powers: ${sum.powerDotsSpent} / ${sum.powerDotsMax}•</span>
          <span class="min-badge ${sum.mutationDotsSpent > sum.mutationDotsMax ? "unmet" : "met"}">Mutations: ${sum.mutationDotsSpent} / ${sum.mutationDotsMax}•</span>
        </div>
        <div style="display:flex; align-items:center; gap:0.5rem; flex-wrap:wrap;">
          <label class="db-story-toggle small">
            <input type="checkbox" id="db-used-story" data-play-interactive="1" ${db.usedThisStory ? "checked" : ""} />
            <span>Used This Story (1/story)</span>
          </label>
        </div>
      </div>

      <div class="muted small" style="margin-bottom:0.75rem;">
        Reflexive on taking damage to a <strong>-4</strong> health level (or Caste trigger) · Duration: <strong>1 scene</strong> · Incompatible gear vanishes Elsewhere · Zero damage carryover on revert.
      </div>

      <!-- Name, Trigger & Vibe -->
      <div class="exalt-grid-2" style="margin-bottom:0.75rem;">
        <div class="field">
          <label for="db-name">Devil-Body Name</label>
          <input type="text" id="db-name" class="input input-sm" data-db-field="name" value="${escapeHtml(db.name)}" placeholder="e.g., Cloud-Wreathed Colossus, Demon Emperor Apotheosis" />
        </div>
        <div class="field">
          <label for="db-trigger">Caste Activation Trigger</label>
          <input type="text" id="db-trigger" class="input input-sm" data-db-field="casteTrigger" value="${escapeHtml(db.casteTrigger)}" placeholder="e.g., Suffering -4 damage, or Caste-specific condition..." />
        </div>
      </div>

      <div class="exalt-grid-2" style="margin-bottom:0.85rem;">
        <div class="field">
          <label for="db-vibe">Vibe, Imagery &amp; Appearance</label>
          <textarea id="db-vibe" class="input notes-area" rows="3" data-db-field="vibe" placeholder="Describe your monstrous demon form — silhouette, sound, aura, and mythic presence...">${escapeHtml(db.vibe)}</textarea>
        </div>
        <div class="field">
          <label for="db-exemption">Torment Exemption / Weakness &amp; Notes</label>
          <textarea id="db-exemption" class="input notes-area" rows="3" data-db-field="exemption" placeholder="Circumstance exempting foes from Torment vector (grants Role Bonus if exploited), extra mechanics...">${escapeHtml(db.exemption)}</textarea>
        </div>
      </div>

      <!-- Alternative Devil-Body Health Track -->
      <div class="exalt-subbox" style="margin-bottom:0.85rem;">
        <div class="card-title-row">
          <h4>Devil-Body Health Track (${filledBoxes} / ${totalBoxes} filled — replaces normal track)</h4>
          <button type="button" id="btn-db-heal-all" data-play-interactive="1" class="btn btn-secondary btn-sm">Reset Track</button>
        </div>
        <div class="health-tiers">
          <div class="health-tier-row">
            <span class="health-tier-label">-0</span>
            <div class="health-tier-boxes">${renderHealthCells(0, sum.zeroHealthCount)}</div>
          </div>
          ${
            sum.minusTwoHealthCount > 0
              ? `<div class="health-tier-row">
                  <span class="health-tier-label">-2</span>
                  <div class="health-tier-boxes">${renderHealthCells(sum.zeroHealthCount, sum.minusTwoHealthCount)}</div>
                </div>`
              : ""
          }
        </div>
      </div>

      <!-- Devil-Body Powers -->
      <div class="exalt-subbox" style="margin-bottom:0.85rem;">
        <div class="card-title-row">
          <h4>Devil-Body Powers (${sum.powerDotsSpent} / ${sum.powerDotsMax}•)</h4>
          <div class="db-power-adder edit-only">
            <select id="db-power-catalog-select" class="select input-sm" aria-label="Choose Devil-Body Power">
              <option value="">Add Official Power…</option>
              ${DEVIL_BODY_POWERS_CATALOG.map(
                (p) =>
                  `<option value="${escapeHtml(p.key)}">${escapeHtml(p.name)} (${p.dots}•${p.isTorment ? ", Torment" : ""})</option>`
              ).join("")}
            </select>
            <button type="button" id="btn-db-add-custom-power" class="btn btn-secondary btn-sm">+ Custom Power</button>
          </div>
        </div>
        <div class="exalt-sub-list">${powersHtml}</div>
      </div>

      <!-- Devil-Body Mutations -->
      <div class="exalt-subbox">
        <div class="card-title-row">
          <h4>Mutations (${sum.mutationDotsSpent} / ${sum.mutationDotsMax}•${sum.hasExtremeTransformation ? " incl. +6 Extreme" : ""})</h4>
          <button type="button" id="btn-db-add-mutation" class="btn btn-secondary btn-sm edit-only">+ Add Mutation</button>
        </div>
        <div class="exalt-sub-list">${mutationsHtml}</div>
      </div>
    `;
  }

  refreshDevilBodySection() {
    const sec = this.root.querySelector("#sheet-devil-body-section");
    if (!sec) return;
    sec.innerHTML = this.renderDevilBodySectionInner();
    this.bindDevilBodyEvents();
    this.applyLockState(sec);
  }

  bindDevilBodyEvents() {
    const sec = this.root.querySelector("#sheet-devil-body-section");
    if (!sec || !this.character) return;
    this.character.devilBody = normalizeDevilBody(this.character.devilBody);
    const db = this.character.devilBody;

    // Top-level fields (name, trigger, vibe, exemption)
    sec.querySelectorAll("[data-db-field]").forEach((el) => {
      el.addEventListener("input", () => {
        db[el.dataset.dbField] = el.value;
        this.scheduleSave();
      });
    });

    sec.querySelector("#db-used-story")?.addEventListener("change", (e) => {
      db.usedThisStory = e.target.checked;
      this.scheduleSave();
    });

    // Alternative Health Track click-to-cycle
    sec.querySelectorAll("[data-db-hl]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.dataset.dbHl);
        const cycle = ["", "B", "L", "A"];
        const cur = db.healthDamage[idx] || "";
        const next = cycle[(cycle.indexOf(cur) + 1) % cycle.length];
        while (db.healthDamage.length <= idx) db.healthDamage.push("");
        db.healthDamage[idx] = next;
        this.scheduleSave();
        this.refreshDevilBodySection();
      });
    });

    sec.querySelector("#btn-db-heal-all")?.addEventListener("click", () => {
      db.healthDamage = [];
      this.scheduleSave();
      this.refreshDevilBodySection();
    });

    // Quick-add from official powers catalog
    sec.querySelector("#db-power-catalog-select")?.addEventListener("change", (e) => {
      const item = DEVIL_BODY_POWERS_CATALOG.find((p) => p.key === e.target.value);
      if (!item) return;
      db.powers.push({
        id: makeId("dbp"),
        name: item.name,
        dots: item.dots,
        isTorment: Boolean(item.isTorment),
        vector: item.isTorment ? "hellish_touch" : "",
        pool: "",
        description: item.description,
      });
      this.scheduleSave();
      this.refreshDevilBodySection();
    });

    // Custom power
    sec.querySelector("#btn-db-add-custom-power")?.addEventListener("click", () => {
      db.powers.push({
        id: makeId("dbp"),
        name: "",
        dots: 1,
        isTorment: false,
        vector: "",
        pool: "",
        description: "",
      });
      this.scheduleSave();
      this.refreshDevilBodySection();
    });

    // Edit powers
    sec.querySelectorAll("[data-db-pwr-str]").forEach((el) => {
      el.addEventListener("input", () => {
        const p = db.powers.find((x) => x.id === el.dataset.dbPwrStr);
        if (!p) return;
        const prevExtreme = String(p.name || "").toLowerCase().includes("extreme transformation");
        p[el.dataset.prop] = el.value;
        const nowExtreme = String(p.name || "").toLowerCase().includes("extreme transformation");
        this.scheduleSave();
        if (el.dataset.prop === "name" && prevExtreme !== nowExtreme) {
          this.refreshDevilBodySection();
        }
      });
    });
    sec.querySelectorAll("[data-db-pwr-num]").forEach((el) => {
      el.addEventListener("change", () => {
        const p = db.powers.find((x) => x.id === el.dataset.dbPwrNum);
        if (!p) return;
        p[el.dataset.prop] = Math.max(0, Math.min(10, Number(el.value) || 0));
        this.scheduleSave();
        this.refreshDevilBodySection();
      });
    });
    sec.querySelectorAll("[data-db-pwr-torment]").forEach((cb) => {
      cb.addEventListener("change", () => {
        const p = db.powers.find((x) => x.id === cb.dataset.dbPwrTorment);
        if (!p) return;
        p.isTorment = cb.checked;
        if (p.isTorment && !p.vector) p.vector = "hellish_touch";
        if (!p.isTorment) p.vector = "";
        this.scheduleSave();
        this.refreshDevilBodySection();
      });
    });
    sec.querySelectorAll("[data-db-pwr-vector]").forEach((sel) => {
      sel.addEventListener("change", () => {
        const p = db.powers.find((x) => x.id === sel.dataset.dbPwrVector);
        if (!p) return;
        p.vector = sel.value;
        this.scheduleSave();
        this.refreshDevilBodySection();
      });
    });
    sec.querySelectorAll("[data-db-pwr-del]").forEach((btn) => {
      btn.addEventListener("click", () => {
        db.powers = db.powers.filter((p) => p.id !== btn.dataset.dbPwrDel);
        this.scheduleSave();
        this.refreshDevilBodySection();
      });
    });

    // Add / edit / delete mutations
    sec.querySelector("#btn-db-add-mutation")?.addEventListener("click", () => {
      db.mutations.push({
        id: makeId("dbm"),
        name: "",
        dots: 1,
        description: "",
      });
      this.scheduleSave();
      this.refreshDevilBodySection();
    });
    sec.querySelectorAll("[data-db-mut-str]").forEach((el) => {
      el.addEventListener("input", () => {
        const m = db.mutations.find((x) => x.id === el.dataset.dbMutStr);
        if (m) { m[el.dataset.prop] = el.value; this.scheduleSave(); }
      });
    });
    sec.querySelectorAll("[data-db-mut-num]").forEach((el) => {
      el.addEventListener("change", () => {
        const m = db.mutations.find((x) => x.id === el.dataset.dbMutNum);
        if (!m) return;
        m[el.dataset.prop] = Math.max(0, Math.min(10, Number(el.value) || 0));
        this.scheduleSave();
        this.refreshDevilBodySection();
      });
    });
    sec.querySelectorAll("[data-db-mut-del]").forEach((btn) => {
      btn.addEventListener("click", () => {
        db.mutations = db.mutations.filter((m) => m.id !== btn.dataset.dbMutDel);
        this.scheduleSave();
        this.refreshDevilBodySection();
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

    // Toggle Free on Base Charm
    this.root.querySelectorAll("[data-free-charm]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!this.editMode) return;
        const ch = this.character.charms.find((x) => x.uid === btn.dataset.freeCharm);
        if (!ch) return;
        ch.isFree = !ch.isFree;
        this.scheduleSave();
        this.refreshCharmsSection();
      });
    });

    // Toggle Free on Owned Sub-Charm / Key
    this.root.querySelectorAll("[data-free-alt-charm]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!this.editMode) return;
        const ch = this.character.charms.find((x) => x.uid === btn.dataset.freeAltCharm);
        if (!ch) return;
        const alt = (ch.purchasedAlternates || []).find((a) => a.uid === btn.dataset.freeAltUid);
        if (!alt) return;
        alt.isFree = !alt.isFree;
        this.scheduleSave();
        this.refreshCharmsSection();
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
          isFree: false,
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
          isFree: false,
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
      isFree: false,
    }));

    this.character.charms.push({
      ...item,
      uid: makeId("ch"),
      formsOrAlternates: Array.isArray(item.formsOrAlternates) ? item.formsOrAlternates : [],
      purchasedAlternates,
      isFavorite: false,
      isFree: false,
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
