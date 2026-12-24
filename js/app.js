/**
 * app.js — Phase 2 App Shell, Tab Navigation, Database Browser, and Data Manager UI
 */

import { DataManager, CATEGORY_LABELS } from "./data-manager.js";
import { SheetController } from "./sheet-ui.js";
import { CombatController } from "./combat-ui.js";
import { DiceRollerController } from "./dice-roller.js";
import { getAllCharacters, saveCharacter, getAllCustomPacks, saveCustomPack } from "./db.js";
import { normalizeCharacter, applyCharacterTheme } from "./sheet-logic.js";

const dm = new DataManager();
let sheetController = null;
let combatController = null;
let diceRoller = null;

const PAGE_SIZE = 60;
const state = {
  activeTab: "sheet",
  activeSource: null,
  activePackData: null,
  allEntries: [],
  filteredEntries: [],
  visibleCount: PAGE_SIZE,
  expandedArtifacts: new Set(),
};

// DOM References
const navTabs = document.querySelectorAll(".nav-tab[data-tab]");
const tabPanels = document.querySelectorAll(".tab-panel");
const corsWarning = document.getElementById("cors-warning");
const customCountBadge = document.getElementById("custom-count-badge");

const sourceListExalts = document.getElementById("source-list-exalts");
const sourceListPacks = document.getElementById("source-list-packs");
const sourceListCustom = document.getElementById("source-list-custom");
const sourceGroupCustom = document.getElementById("source-group-custom");

const dbActiveTitle = document.getElementById("db-active-title");
const dbActiveMeta = document.getElementById("db-active-meta");
const btnToggleSplatInfo = document.getElementById("btn-toggle-splat-info");
const splatInfoDrawer = document.getElementById("splat-info-drawer");
const dbSearch = document.getElementById("db-search");
const dbGroupFilter = document.getElementById("db-group-filter");
const dbEssenceFilter = document.getElementById("db-essence-filter");
const dbResultCount = document.getElementById("db-result-count");
const dbEntries = document.getElementById("db-entries");

const dropzone = document.getElementById("dropzone");
const fileInput = document.getElementById("json-file-input");
const uploadStatus = document.getElementById("upload-status");
const customPacksList = document.getElementById("custom-packs-list");
const builtinPacksList = document.getElementById("builtin-packs-list");
const storageSummary = document.getElementById("storage-summary");
const btnClearCustom = document.getElementById("btn-clear-custom");
const toastContainer = document.getElementById("toast-container");

function escapeHtml(str) {
  if (str === null || str === undefined) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function showToast(message, isError = false) {
  const el = document.createElement("div");
  el.className = `toast${isError ? " error" : ""}`;
  el.textContent = message;
  toastContainer.appendChild(el);
  setTimeout(() => el.remove(), 3500);
}

// ---- Tab Navigation ----
function switchTab(tabId) {
  if (!tabId) return;
  state.activeTab = tabId;
  navTabs.forEach((btn) => {
    const isActive = btn.dataset.tab === tabId;
    btn.classList.toggle("active", isActive);
    btn.setAttribute("aria-selected", String(isActive));
  });
  tabPanels.forEach((panel) => {
    panel.classList.toggle("active", panel.id === `tab-${tabId}`);
  });
}

navTabs.forEach((btn) => {
  btn.addEventListener("click", () => switchTab(btn.dataset.tab));
});

// ---- Sidebar & Data Manager Lists ----
function renderSourceLists() {
  const exalts = dm.getBuiltInExalts();
  const packs = dm.getBuiltInPacks();
  const custom = dm.getCustomSources();

  const renderGroup = (container, items, emptyText) => {
    container.innerHTML = "";
    if (!items.length) {
      container.innerHTML = `<li class="muted small" style="padding:0.25rem 0.5rem;">${emptyText}</li>`;
      return;
    }
    for (const src of items) {
      const li = document.createElement("li");
      const btn = document.createElement("button");
      btn.className = "source-btn";
      if (state.activeSource && state.activeSource.sourceKey === src.sourceKey) {
        btn.classList.add("active");
      }
      btn.innerHTML = `
        <span>${escapeHtml(src.name)}</span>
        ${src.isCustom ? `<span class="source-tag">${escapeHtml(CATEGORY_LABELS[src.category] || src.category)}</span>` : ""}
      `;
      btn.addEventListener("click", () => selectSource(src));
      li.appendChild(btn);
      container.appendChild(li);
    }
  };

  renderGroup(sourceListExalts, exalts, dm.corsBlocked ? "Unavailable in file:// mode" : "None in manifest");
  renderGroup(sourceListPacks, packs, dm.corsBlocked ? "Unavailable in file:// mode" : "None in manifest");

  sourceGroupCustom.classList.toggle("hidden", custom.length === 0);
  renderGroup(sourceListCustom, custom, "No custom packs");

  // Update badge
  customCountBadge.textContent = String(custom.length);
  customCountBadge.classList.toggle("hidden", custom.length === 0);
}

function renderDataManagerLists() {
  const custom = dm.getCustomSources();
  const builtins = [...dm.getBuiltInExalts(), ...dm.getBuiltInPacks()];

  // Custom packs
  btnClearCustom.classList.toggle("hidden", custom.length === 0);
  const approxKB = custom.reduce((sum, s) => {
    const data = dm.cache.get(s.sourceKey);
    return sum + (data ? new Blob([JSON.stringify(data)]).size / 1024 : 0);
  }, 0);
  storageSummary.textContent =
    custom.length === 0
      ? "IndexedDB ready · 0 custom packs stored."
      : `${custom.length} custom pack(s) stored in IndexedDB (~${approxKB.toFixed(1)} KB).`;

  if (!custom.length) {
    customPacksList.innerHTML = `<div class="empty-state">No custom JSON files uploaded yet.</div>`;
  } else {
    customPacksList.innerHTML = "";
    for (const src of custom) {
      const item = document.createElement("div");
      item.className = "pack-item";
      item.innerHTML = `
        <div class="pack-item-info">
          <strong>${escapeHtml(src.name)}</strong>
          <span class="muted small">
            ${escapeHtml(CATEGORY_LABELS[src.category] || src.category)} · ID: <code>${escapeHtml(src.id)}</code>
          </span>
        </div>
        <div class="pack-item-actions">
          <button class="btn btn-secondary btn-sm" data-action="browse">Browse</button>
          <button class="btn btn-secondary btn-sm" data-action="export">Export</button>
          <button class="btn btn-danger btn-sm" data-action="delete">Delete</button>
        </div>
      `;

      item.querySelector('[data-action="browse"]').addEventListener("click", () => {
        switchTab("database");
        selectSource(src);
      });

      item.querySelector('[data-action="export"]').addEventListener("click", async () => {
        const data = await dm.loadSource(src);
        downloadJson(data, `${src.id}.json`);
      });

      item.querySelector('[data-action="delete"]').addEventListener("click", async () => {
        await dm.removeCustomPack(src.storageKey);
        if (state.activeSource && state.activeSource.sourceKey === src.sourceKey) {
          state.activeSource = null;
          state.activePackData = null;
          state.allEntries = [];
          dbActiveTitle.textContent = "Select a Source";
          dbActiveMeta.textContent = "";
          dbEntries.innerHTML = `<div class="empty-state">Source deleted. Choose another from the left.</div>`;
        }
        renderSourceLists();
        renderDataManagerLists();
        sheetController?.refreshAvailableSources();
        showToast(`Deleted "${src.name}".`);
      });

      customPacksList.appendChild(item);
    }
  }

  // Built-in packs
  if (!builtins.length) {
    builtinPacksList.innerHTML = `<div class="empty-state">Could not load <code>data/manifest.json</code>.</div>`;
  } else {
    builtinPacksList.innerHTML = "";
    for (const src of builtins) {
      const item = document.createElement("div");
      item.className = "pack-item";
      item.innerHTML = `
        <div class="pack-item-info">
          <strong>${escapeHtml(src.name)}</strong>
          <span class="muted small">
            ${escapeHtml(CATEGORY_LABELS[src.category] || src.category)} · <code>${escapeHtml(src.file)}</code>
          </span>
        </div>
        <div class="pack-item-actions">
          <button class="btn btn-secondary btn-sm" data-action="browse">Browse</button>
        </div>
      `;
      item.querySelector('[data-action="browse"]').addEventListener("click", () => {
        switchTab("database");
        selectSource(src);
      });
      builtinPacksList.appendChild(item);
    }
  }
}

// ---- Database Browser Logic ----
async function selectSource(src) {
  state.activeSource = src;
  renderSourceLists();

  dbActiveTitle.textContent = src.name;
  dbActiveMeta.textContent = "Loading...";
  dbEntries.innerHTML = `<div class="empty-state">Loading ${escapeHtml(src.name)}...</div>`;
  btnToggleSplatInfo.classList.add("hidden");
  splatInfoDrawer.classList.add("hidden");

  try {
    const data = await dm.loadSource(src);
    state.activePackData = data;
    state.expandedArtifacts = new Set();

    const { entries, groups } = dm.extractEntries(data);
    state.allEntries = entries;

    dbActiveMeta.textContent = `${CATEGORY_LABELS[data.category] || data.category} · ${entries.length} entries across ${groups.length} groups`;

    // Populate group dropdown
    dbGroupFilter.innerHTML = `<option value="ALL">All Groups (${groups.length})</option>`;
    for (const g of groups) {
      const opt = document.createElement("option");
      opt.value = g;
      opt.textContent = g;
      dbGroupFilter.appendChild(opt);
    }

    // Reset filters
    dbSearch.value = "";
    dbEssenceFilter.value = "ALL";

    // Splat Info Drawer (for exaltType)
    if (data.category === "exaltType" && data.exaltTypeInfo) {
      btnToggleSplatInfo.classList.remove("hidden");
      renderSplatInfoDrawer(data);
    }

    applyFilters();
  } catch (err) {
    console.error(err);
    dbActiveMeta.textContent = "Error loading source";
    dbEntries.innerHTML = `<div class="empty-state">Failed to load source: ${escapeHtml(err.message)}</div>`;
    showToast(`Failed to load ${src.name}`, true);
  }
}

function renderSplatInfoDrawer(splat) {
  const info = splat.exaltTypeInfo;
  const mf = info.moteFormulas || {};
  const hc = info.healthCharm || {};
  const castes = Object.keys(info.castes || {});
  const presets = splat.chargenPresets || [];

  const healthTiersHtml = hc.tiers
    ? Object.entries(hc.tiers)
        .map(([k, v]) => `<li>${escapeHtml(hc.trait || "Stamina")} ${escapeHtml(k)}: ${escapeHtml(v.join(", "))}</li>`)
        .join("")
    : "";

  const presetsHtml = presets
    .map((p) => {
      const pts = p.points || {};
      return `<li><strong>${escapeHtml(p.name)}:</strong> Attr ${pts.primaryAttribute}/${pts.secondaryAttribute}/${pts.tertiaryAttribute} · Abil ${pts.abilities} · Merits ${pts.merits} · Charms ${pts.charms} · BP ${pts.bonusPoints}</li>`;
    })
    .join("");

  splatInfoDrawer.innerHTML = `
    <div class="info-grid">
      <div class="info-block">
        <h4>Essence &amp; Motes</h4>
        <p>Start Essence: <strong>${escapeHtml(info.startingEssence ?? 1)}</strong> · Supernal: <strong>${info.supernalType ? "Yes" : "No"}</strong></p>
        <p>Personal: <code>${mf.personalBase ?? "?"} + (E × ${mf.personalPerEssence ?? "?"})</code></p>
        <p>Peripheral: <code>${mf.peripheralBase ?? "?"} + (E × ${mf.peripheralPerEssence ?? "?"})</code></p>
      </div>
      <div class="info-block">
        <h4>${escapeHtml(info.casteLabel || "Castes")}</h4>
        <p>${escapeHtml(castes.join(", ") || "None")}</p>
      </div>
      <div class="info-block">
        <h4>Health Charm (${escapeHtml(hc.name || "N/A")})</h4>
        <ul>${healthTiersHtml || "<li>Not configured</li>"}</ul>
      </div>
      <div class="info-block">
        <h4>Chargen Presets</h4>
        <ul>${presetsHtml || "<li>None</li>"}</ul>
      </div>
    </div>
  `;
}

function applyFilters() {
  const q = dbSearch.value.trim().toLowerCase();
  const grp = dbGroupFilter.value;
  const ess = dbEssenceFilter.value;

  state.filteredEntries = state.allEntries.filter((entry) => {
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
      const haystack = [
        entry.name,
        entry.group,
        entry.type,
        entry.description,
        (entry.keywords || []).join(" "),
        (entry.prerequisites || []).join(" "),
      ]
        .join(" ")
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }

    return true;
  });

  state.visibleCount = PAGE_SIZE;
  renderEntries();
}

function buildEntryCardElement(item) {
  const card = document.createElement("article");
  card.className = "entry-card";

  const minsParts = [];
  if (item.mins?.trait !== null && item.mins?.trait !== undefined) {
    minsParts.push(`${item.group} ${item.mins.trait}`);
  }
  if (item.mins?.essence !== null && item.mins?.essence !== undefined) {
    minsParts.push(`Essence ${item.mins.essence}`);
  }

  const keywordsHtml = (item.keywords || [])
    .map((kw) => `<span class="keyword-pill">${escapeHtml(kw)}</span>`)
    .join("");

  const prereqHtml =
    item.prerequisites && item.prerequisites.length
      ? `<span><strong>Prereqs:</strong> ${escapeHtml(item.prerequisites.join(", "))}</span>`
      : "";

  const pageHtml = item.page
    ? `<span><strong>Ref:</strong> ${escapeHtml(item.page)}</span>`
    : "";

  const altsHtml =
    item.formsOrAlternates && item.formsOrAlternates.length
      ? `<div class="entry-alternates">
          <div class="alt-section-label">Sub-Charms (${item.formsOrAlternates.length})</div>
          ${item.formsOrAlternates
            .map((alt) => {
              const metaBits = [];
              if (alt.prerequisites) metaBits.push(`Prereqs: ${alt.prerequisites}`);
              else if (alt.mins?.essence) metaBits.push(`Essence ${alt.mins.essence}`);
              if (alt.cost) metaBits.push(`Cost: ${alt.cost}`);
              return `
            <div class="alt-item">
              <div class="alt-item-head">
                <strong>Sub-Charm: ${escapeHtml(alt.name)}</strong>
                ${metaBits.length ? `<span class="muted small"> · ${escapeHtml(metaBits.join(" · "))}</span>` : ""}
              </div>
              ${alt.description ? `<div class="alt-item-desc">${escapeHtml(alt.description)}</div>` : ""}
            </div>`;
            })
            .join("")}
        </div>`
      : "";

  card.innerHTML = `
    <div class="entry-head">
      <h3 class="entry-title">${escapeHtml(item.name)}</h3>
      <span class="entry-group-pill">${escapeHtml(item.group)}</span>
    </div>
    <div class="entry-meta">
      ${item.cost ? `<span><strong>Cost:</strong> ${escapeHtml(item.cost)}</span>` : ""}
      ${item.type ? `<span><strong>Type:</strong> ${escapeHtml(item.type)}</span>` : ""}
      ${item.duration ? `<span><strong>Duration:</strong> ${escapeHtml(item.duration)}</span>` : ""}
      ${minsParts.length ? `<span><strong>Mins:</strong> ${escapeHtml(minsParts.join(", "))}</span>` : ""}
      ${prereqHtml}
      ${pageHtml}
    </div>
    ${keywordsHtml ? `<div class="keyword-row">${keywordsHtml}</div>` : ""}
    ${item.description ? `<p class="entry-desc">${escapeHtml(item.description)}</p>` : ""}
    ${altsHtml}
  `;
  return card;
}

const ACCORDION_CATEGORIES = new Set(["artifact", "martialArt", "sma", "spellPack"]);

function getAccordionMeta(packData) {
  const cat = packData?.category;
  if (cat === "artifact") {
    const map = new Map();
    for (const [name, meta] of Object.entries(packData.artifacts || {})) {
      const parts = [];
      if (meta.rating) parts.push(`Rating ${"●".repeat(meta.rating)}`);
      if (meta.material) parts.push(meta.material);
      if (meta.type) parts.push(meta.type);
      if (meta.attunement) parts.push(`Attune ${meta.attunement}m`);
      map.set(name, { metaParts: parts, description: meta.description || "" });
    }
    return {
      parents: map,
      parentSingular: "artifact",
      parentPlural: "artifacts",
      childSingular: "Evocation",
      childPlural: "Evocations",
    };
  }
  if (cat === "martialArt" || cat === "sma") {
    const map = new Map();
    for (const [name, meta] of Object.entries(packData.styles || {})) {
      const parts = [];
      if (meta.weapons) parts.push(`Weapons: ${meta.weapons}`);
      if (meta.armor) parts.push(`Armor: ${meta.armor}`);
      if (Array.isArray(meta.complementaryAbilities) && meta.complementaryAbilities.length) {
        parts.push(`Complementary: ${meta.complementaryAbilities.join(", ")}`);
      }
      if (meta.isHomebrew) parts.push("Homebrew");
      map.set(name, { metaParts: parts, description: meta.description || "" });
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
      const label = `Tier ${tierObj.tier}: ${tierObj.name}`;
      map.set(label, { metaParts: [sys], description: tierObj.description || "" });
    }
    return {
      parents: map,
      parentSingular: "circle",
      parentPlural: "circles",
      childSingular: "Spell",
      childPlural: "Spells",
    };
  }
  return null;
}

function renderGroupedAccordion() {
  const info = getAccordionMeta(state.activePackData);
  if (!info) return;

  const q = dbSearch.value.trim().toLowerCase();
  const grp = dbGroupFilter.value;

  // Group filtered entries by parent name
  const grouped = new Map();
  for (const item of state.filteredEntries) {
    if (!grouped.has(item.group)) grouped.set(item.group, []);
    grouped.get(item.group).push(item);
  }

  // Include parents whose name matches the search (or all parents if unfiltered)
  for (const parentName of info.parents.keys()) {
    if (grp !== "ALL" && parentName !== grp) continue;
    if (q && !parentName.toLowerCase().includes(q) && !grouped.has(parentName)) continue;
    if (!q && !grouped.has(parentName) && dbEssenceFilter.value === "ALL") {
      grouped.set(parentName, []);
    }
  }

  const parentNames = Array.from(grouped.keys());
  dbResultCount.textContent = `Showing ${parentNames.length} ${info.parentPlural} (${state.filteredEntries.length} ${info.childPlural.toLowerCase()}) — click a ${info.parentSingular} to view its ${info.childPlural}`;

  if (!parentNames.length) {
    dbEntries.innerHTML = `<div class="empty-state">No ${info.parentPlural} or ${info.childPlural.toLowerCase()} match your filters.</div>`;
    return;
  }

  const frag = document.createDocumentFragment();
  for (const parentName of parentNames) {
    const items = grouped.get(parentName) || [];
    const meta = info.parents.get(parentName) || { metaParts: [], description: "" };
    const autoExpand = Boolean(q) || grp !== "ALL";
    const isExpanded = autoExpand || state.expandedArtifacts.has(parentName);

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
          ${meta.metaParts.length ? `<div class="muted small">${escapeHtml(meta.metaParts.join(" · "))}</div>` : ""}
        </div>
      </div>
      <span class="entry-group-pill">${items.length} ${items.length === 1 ? info.childSingular : info.childPlural}</span>
    `;

    headerBtn.addEventListener("click", () => {
      if (state.expandedArtifacts.has(parentName)) {
        state.expandedArtifacts.delete(parentName);
      } else {
        state.expandedArtifacts.add(parentName);
      }
      renderGroupedAccordion();
    });

    wrapper.appendChild(headerBtn);

    if (isExpanded) {
      const body = document.createElement("div");
      body.className = "artifact-body";
      if (meta.description) {
        const descP = document.createElement("p");
        descP.className = "muted small";
        descP.style.marginTop = "0";
        descP.textContent = meta.description;
        body.appendChild(descP);
      }
      if (!items.length) {
        body.innerHTML += `<div class="muted small">No ${info.childPlural.toLowerCase()} listed for this ${info.parentSingular}.</div>`;
      } else {
        for (const item of items) {
          body.appendChild(buildEntryCardElement(item));
        }
      }
      wrapper.appendChild(body);
    }

    frag.appendChild(wrapper);
  }

  dbEntries.innerHTML = "";
  dbEntries.appendChild(frag);
}

function renderEntries() {
  if (ACCORDION_CATEGORIES.has(state.activePackData?.category)) {
    renderGroupedAccordion();
    return;
  }

  const total = state.filteredEntries.length;
  dbResultCount.textContent = `Showing ${Math.min(state.visibleCount, total)} of ${total} matching entries`;

  if (!total) {
    dbEntries.innerHTML = `<div class="empty-state">No entries match your filters.</div>`;
    return;
  }

  const slice = state.filteredEntries.slice(0, state.visibleCount);
  const frag = document.createDocumentFragment();

  for (const item of slice) {
    frag.appendChild(buildEntryCardElement(item));
  }

  dbEntries.innerHTML = "";
  dbEntries.appendChild(frag);

  if (state.visibleCount < total) {
    const wrap = document.createElement("div");
    wrap.className = "load-more-wrap";
    const btn = document.createElement("button");
    btn.className = "btn btn-secondary";
    btn.textContent = `Load More (${total - state.visibleCount} remaining)`;
    btn.addEventListener("click", () => {
      state.visibleCount += PAGE_SIZE;
      renderEntries();
    });
    wrap.appendChild(btn);
    dbEntries.appendChild(wrap);
  }
}

// ---- Upload / Template Helpers ----
async function handleFiles(files) {
  if (!files || !files.length) return;
  const results = [];
  const errors = [];

  for (const file of files) {
    try {
      const text = await file.text();
      const saved = await dm.importJsonText(text);
      results.push(`${saved.name} (${CATEGORY_LABELS[saved.category] || saved.category})`);
    } catch (err) {
      errors.push(`${file.name}: ${err.message}`);
    }
  }

  renderSourceLists();
  renderDataManagerLists();
  sheetController?.refreshAvailableSources();

  uploadStatus.classList.remove("hidden", "success", "error");
  if (errors.length) {
    uploadStatus.classList.add("error");
    uploadStatus.innerHTML = `
      ${results.length ? `<div>Imported: ${escapeHtml(results.join(", "))}</div>` : ""}
      <div><strong>Errors:</strong><br>${errors.map(escapeHtml).join("<br>")}</div>
    `;
    showToast("Some files failed validation.", true);
  } else {
    uploadStatus.classList.add("success");
    uploadStatus.textContent = `Successfully imported: ${results.join(", ")}`;
    showToast(`Imported ${results.length} custom pack(s).`);
  }
}

function downloadJson(obj, filename) {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// ---- Event Wiring ----
btnToggleSplatInfo.addEventListener("click", () => {
  splatInfoDrawer.classList.toggle("hidden");
});

dbSearch.addEventListener("input", applyFilters);
dbGroupFilter.addEventListener("change", applyFilters);
dbEssenceFilter.addEventListener("change", applyFilters);

dropzone.addEventListener("click", () => fileInput.click());
dropzone.addEventListener("keydown", (e) => {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    fileInput.click();
  }
});

dropzone.addEventListener("dragover", (e) => {
  e.preventDefault();
  dropzone.classList.add("dragover");
});

dropzone.addEventListener("dragleave", () => {
  dropzone.classList.remove("dragover");
});

dropzone.addEventListener("drop", (e) => {
  e.preventDefault();
  dropzone.classList.remove("dragover");
  handleFiles(e.dataTransfer.files);
});

fileInput.addEventListener("change", () => {
  handleFiles(fileInput.files);
  fileInput.value = "";
});

btnClearCustom.addEventListener("click", async () => {
  if (!confirm("Delete all custom uploaded JSON packs from this browser?")) return;
  await dm.wipeCustomPacks();
  renderSourceLists();
  renderDataManagerLists();
  sheetController?.refreshAvailableSources();
  showToast("Cleared all custom packs.");
});

document.querySelectorAll("[data-template]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const cat = btn.dataset.template;
    const tpl = dm.getStarterTemplate(cat);
    downloadJson(tpl, `template-${cat}.json`);
    showToast(`Downloaded ${cat} template.`);
  });
});


// ---- Phase 5: Full Backup & Restore ----
const btnBackupAll = document.getElementById("btn-backup-all");
const btnRestoreAll = document.getElementById("btn-restore-all");
const backupRestoreInput = document.getElementById("backup-restore-input");

btnBackupAll?.addEventListener("click", async () => {
  const [characters, customPacks] = await Promise.all([
    getAllCharacters(),
    getAllCustomPacks(),
  ]);
  const payload = {
    app: "Exalted3eCompendium",
    backupVersion: 1,
    exportedAt: new Date().toISOString(),
    characters,
    customPacks: customPacks.map((rec) => rec.data),
  };
  const dateTag = new Date().toISOString().slice(0, 10);
  downloadJson(payload, `exalted3e-backup-${dateTag}.json`);
  showToast(`Exported ${characters.length} character(s) and ${customPacks.length} custom pack(s).`);
});

btnRestoreAll?.addEventListener("click", () => backupRestoreInput?.click());
backupRestoreInput?.addEventListener("change", async () => {
  const file = backupRestoreInput.files?.[0];
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text());
    let importedPacks = 0;
    let importedChars = 0;

    if (Array.isArray(parsed.customPacks)) {
      for (const pack of parsed.customPacks) {
        const check = dm.validatePack(pack);
        if (check.valid) {
          await saveCustomPack(pack);
          importedPacks++;
        }
      }
      await dm.refreshCustomPacks();
    }

    if (Array.isArray(parsed.characters)) {
      for (const ch of parsed.characters) {
        await saveCharacter(normalizeCharacter(ch));
        importedChars++;
      }
    }

    renderSourceLists();
    renderDataManagerLists();
    await sheetController?.init();
    showToast(`Restored ${importedChars} character(s) and ${importedPacks} custom pack(s).`);
  } catch (err) {
    showToast(`Backup restore failed: ${err.message}`, true);
  }
  backupRestoreInput.value = "";
});


function showLoadingOverlay(statusText = "Loading compendium...") {
  let el = document.getElementById("app-loading-overlay");
  if (!el) {
    el = document.createElement("div");
    el.id = "app-loading-overlay";
    el.className = "app-loading-overlay";
    el.innerHTML = `
      <div class="brand-logo-card">
        <img src="./assets/prompted-by-rats.png" alt="Prompted by Rats logo" class="brand-logo-img" width="160" height="160" style="width:160px;height:160px;max-width:45vw;max-height:30vh;object-fit:contain;" />
        <span class="brand-logo-caption">Prompted by Rats</span>
      </div>
      <div class="app-loading-sub" id="app-loading-status">${escapeHtml(statusText)}</div>
    `;
    document.body.appendChild(el);
  } else {
    el.classList.remove("is-hidden");
    const st = el.querySelector("#app-loading-status");
    if (st) st.textContent = statusText;
  }
}

function hideLoadingOverlay() {
  const el = document.getElementById("app-loading-overlay");
  if (el) el.classList.add("is-hidden");
}

// ---- Bootstrap ----
(async function init() {
  showLoadingOverlay("Loading compendium...");
  await dm.init();
  if (dm.corsBlocked) {
    corsWarning.classList.remove("hidden");
  }
  renderSourceLists();
  renderDataManagerLists();

  // Initialize Phase 5 Dice Roller, Phase 4 Combat Tracker & Phase 3 Character Sheet
  diceRoller = new DiceRollerController();
  combatController = new CombatController({
    showToast,
    requestSave: () => sheetController?.scheduleSave(),
    onRollPool: (opts) => diceRoller.openWithPool(opts),
  });
  sheetController = new SheetController(dm, {
    showToast,
    onCharacterChange: (char, splat) => {
      applyCharacterTheme(char);
      combatController.setCharacter(char, splat);
      diceRoller.setCharacter(char, splat);
    },
  });
  await sheetController.init();

  // Auto-select first available source
  const first =
    dm.getBuiltInExalts()[0] ||
    dm.getBuiltInPacks()[0] ||
    dm.getCustomSources()[0];
  if (first) {
    await selectSource(first);
  }
  hideLoadingOverlay();
})();
