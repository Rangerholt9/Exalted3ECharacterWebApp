/**
 * data-manager.js — Loads built-in manifest/JSONs lazily, merges custom IndexedDB packs,
 * validates user-uploaded JSONs, and normalizes entries for search & display.
 */

import {
  getAllCustomPacks,
  saveCustomPack,
  deleteCustomPack,
  clearAllCustomPacks,
} from "./db.js";

export const VALID_CATEGORIES = [
  "exaltType",
  "martialArt",
  "sma",
  "artifact",
  "spellPack",
];

export const CATEGORY_LABELS = {
  exaltType: "Exalt Type",
  martialArt: "Martial Art",
  sma: "Sidereal MA",
  artifact: "Artifacts & Evocations",
  spellPack: "Spell Pack",
};


/**
 * Runtime fallback parser: if a built-in or custom JSON has inline Sub-Charms
 * (Keys, Modes, Submodules, Enhancements, Sub-Charms) inside a Charm's description
 * and formsOrAlternates is empty, split them cleanly into Sub-Charms on the fly.
 */
function parseInlineAlternates(entry) {
  if (Array.isArray(entry.formsOrAlternates) && entry.formsOrAlternates.length > 0) {
    return entry;
  }
  const desc = entry.description || "";
  const startMatch = desc.match(/(?:^|\.\s+|\n|\)\s+)\b(Keys?|Modes?|Submodules?|Sub-Charms?|Enhancements?)\b:?[\s\n]+(?=[A-Z])/);
  if (!startMatch) return entry;

  const splitIdx = startMatch.index + startMatch[0].indexOf(startMatch[1]);
  const baseDesc = desc.slice(0, splitIdx).trim();
  const blob = desc.slice(startMatch.index + startMatch[0].length).trim();

  const headerRe = /(?:^|(?<=[\.\!\?\]\)])\s+|\n)([A-Z][A-Za-z’'\-]*(?:[\s,]+(?:[A-Z][A-Za-z’'\-]*|of|the|in|to|a|an|and|is|for|with|from|on|at|by|or|as|but|than|into|over|under|upon|without|through)){1,7})(\s*\([^)]+\))?(\s*\([^)]+\))?\s*:\s*/g;
  const matches = [...blob.matchAll(headerRe)];
  if (!matches.length) return entry;

  const alts = [];
  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    const name = m[1].trim();
    if (/^(difficulty|note|reset|blasphemy|special activation)/i.test(name)) continue;
    const p1 = (m[2] || "").trim();
    const p2 = (m[3] || "").trim();
    const bodyStart = m.index + m[0].length;
    const bodyEnd = i + 1 < matches.length ? matches[i + 1].index : blob.length;
    const body = blob.slice(bodyStart, bodyEnd).trim();

    let prerequisites = "";
    let cost = "";
    for (const p of [p1, p2]) {
      if (!p) continue;
      const inner = p.slice(1, -1).trim();
      if (/(^\+|\b\d+\s*(?:m|wp|i|a|xp|sxp|gxp|wxp|lhl|ahl|hl)\b)/i.test(inner)) {
        cost = inner;
      } else {
        prerequisites = inner;
      }
    }
    const essMatch = prerequisites.match(/Essence\s+(\d+)/i);
    alts.push({
      name,
      label: "Sub-Charm",
      mins: { trait: null, essence: essMatch ? Number(essMatch[1]) : null },
      prerequisites,
      cost,
      type: null,
      keywords: [],
      duration: null,
      description: body,
    });
  }

  if (!alts.length) return entry;
  return { ...entry, description: baseDesc, formsOrAlternates: alts };
}

export class DataManager {
  constructor() {
    this.manifest = { exaltTypes: [], packs: [] };
    this.manifestLoaded = false;
    this.corsBlocked = false;
    this.cache = new Map(); // sourceKey -> parsed JSON
    this.customPacks = [];  // IndexedDB records
  }

  async init() {
    await this.refreshCustomPacks();
    try {
      const res = await fetch("./data/manifest.json", { cache: "no-cache" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      this.manifest = await res.json();
      this.manifestLoaded = true;
    } catch (err) {
      console.warn("Could not fetch ./data/manifest.json:", err);
      this.manifestLoaded = false;
      if (window.location.protocol === "file:") {
        this.corsBlocked = true;
      }
    }
  }

  async refreshCustomPacks() {
    this.customPacks = await getAllCustomPacks();
    for (const rec of this.customPacks) {
      this.cache.set(`custom:${rec.storageKey}`, rec.data);
    }
  }

  getBuiltInExalts() {
    return (this.manifest.exaltTypes || []).map((item) => ({
      sourceKey: `builtin:exaltType:${item.id}`,
      id: item.id,
      name: item.name,
      category: "exaltType",
      file: item.file,
      isCustom: false,
    }));
  }

  getBuiltInPacks() {
    return (this.manifest.packs || []).map((item) => ({
      sourceKey: `builtin:${item.category}:${item.id}`,
      id: item.id,
      name: item.name,
      category: item.category,
      file: item.file,
      isCustom: false,
    }));
  }

  getCustomSources() {
    return this.customPacks.map((rec) => ({
      sourceKey: `custom:${rec.storageKey}`,
      storageKey: rec.storageKey,
      id: rec.id,
      name: rec.name,
      category: rec.category,
      uploadedAt: rec.uploadedAt,
      isCustom: true,
    }));
  }

  async loadSource(source) {
    if (this.cache.has(source.sourceKey)) {
      return this.cache.get(source.sourceKey);
    }
    if (source.isCustom) {
      const found = this.customPacks.find((p) => p.storageKey === source.storageKey);
      if (!found) throw new Error("Custom pack not found in IndexedDB.");
      this.cache.set(source.sourceKey, found.data);
      return found.data;
    }
    const res = await fetch(source.file, { cache: "no-cache" });
    if (!res.ok) {
      throw new Error(`Failed to fetch ${source.file} (HTTP ${res.status})`);
    }
    const json = await res.json();
    this.cache.set(source.sourceKey, json);
    return json;
  }

  /**
   * Validates an uploaded JSON object against our modular Exalted 3e schemas.
   * Returns { valid: boolean, errors: string[] }
   */
  validatePack(obj) {
    const errors = [];
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
      return { valid: false, errors: ["Root value must be a JSON object."] };
    }

    if (!obj.category || !VALID_CATEGORIES.includes(obj.category)) {
      errors.push(
        `Missing or invalid "category". Expected one of: ${VALID_CATEGORIES.join(", ")}.`
      );
    }
    if (!obj.id || typeof obj.id !== "string") {
      errors.push('Missing string "id" (e.g., "my-custom-splat").');
    }
    if (!obj.name || typeof obj.name !== "string") {
      errors.push('Missing string "name" (e.g., "My Custom Splat").');
    }

    switch (obj.category) {
      case "exaltType":
        if (!obj.exaltTypeInfo || typeof obj.exaltTypeInfo !== "object") {
          errors.push('Exalt Type requires an "exaltTypeInfo" object.');
        }
        if (!obj.charmList || typeof obj.charmList !== "object") {
          errors.push('Exalt Type requires a "charmList" object grouped by Ability/Attribute.');
        }
        break;
      case "martialArt":
      case "sma":
        if (!obj.styles || typeof obj.styles !== "object") {
          errors.push(`${obj.category} pack requires a "styles" object.`);
        }
        break;
      case "artifact":
        if (!obj.artifacts || typeof obj.artifacts !== "object") {
          errors.push('Artifact pack requires an "artifacts" object.');
        }
        break;
      case "spellPack":
        if (!Array.isArray(obj.tiers)) {
          errors.push('Spell pack requires a "tiers" array (e.g., [{ tier: 1, id, name, spells: [] }]).');
        }
        break;
    }

    return { valid: errors.length === 0, errors };
  }

  async importJsonText(rawText) {
    let parsed;
    try {
      parsed = JSON.parse(rawText);
    } catch (err) {
      throw new Error(`Invalid JSON syntax: ${err.message}`);
    }
    const check = this.validatePack(parsed);
    if (!check.valid) {
      throw new Error(check.errors.join(" "));
    }
    const saved = await saveCustomPack(parsed);
    await this.refreshCustomPacks();
    return saved;
  }

  async removeCustomPack(storageKey) {
    await deleteCustomPack(storageKey);
    this.cache.delete(`custom:${storageKey}`);
    await this.refreshCustomPacks();
  }

  async wipeCustomPacks() {
    await clearAllCustomPacks();
    for (const key of Array.from(this.cache.keys())) {
      if (key.startsWith("custom:")) this.cache.delete(key);
    }
    await this.refreshCustomPacks();
  }

  /**
   * Flattens any schema category into a uniform list of browsable entries + group names.
   */
  extractEntries(packData) {
    const entries = [];
    const groups = [];

    if (packData.category === "exaltType") {
      for (const [groupName, charms] of Object.entries(packData.charmList || {})) {
        groups.push(groupName);
        for (const c of charms || []) {
          entries.push(parseInlineAlternates({ ...c, group: c.group || groupName, kind: "charm" }));
        }
      }
    } else if (packData.category === "martialArt" || packData.category === "sma") {
      for (const [styleName, styleObj] of Object.entries(packData.styles || {})) {
        groups.push(styleName);
        for (const c of styleObj.charms || []) {
          entries.push({ ...c, group: styleName, kind: "charm" });
        }
      }
    } else if (packData.category === "artifact") {
      for (const [artName, artObj] of Object.entries(packData.artifacts || {})) {
        groups.push(artName);
        for (const c of artObj.evocations || []) {
          entries.push({ ...c, group: artName, kind: "evocation" });
        }
      }
    } else if (packData.category === "spellPack") {
      for (const tierObj of packData.tiers || []) {
        const label = `Tier ${tierObj.tier}: ${tierObj.name}`;
        groups.push(label);
        for (const s of tierObj.spells || []) {
          entries.push({
            ...s,
            group: label,
            type: packData.magicSystem || "Spell",
            mins: { trait: null, essence: tierObj.tier },
            prerequisites: [],
            formsOrAlternates: [],
            kind: "spell",
          });
        }
      }
    }

    return { entries, groups };
  }

  getStarterTemplate(category) {
    const templates = {
      exaltType: {
        schemaVersion: 1,
        category: "exaltType",
        id: "custom-exalt",
        name: "Custom Exalt",
        exaltTypeInfo: {
          charmType: "ability",
          displayMode: "Default",
          casteLabel: "Caste",
          supernalType: false,
          supernalLabel: "Supernal Ability",
          autoExcellencies: false,
          excellencyRule: "default",
          excellencyDiceLimit: "attributePlusAbility",
          alternateFormLabel: "Alternate Form",
          startingEssence: 1,
          moteFormulas: {
            personalBase: 10,
            personalPerEssence: 3,
            peripheralBase: 26,
            peripheralPerEssence: 7,
          },
          healthCharm: {
            name: "Ox-Body Technique",
            trait: "Stamina",
            tiers: { "1-2": [-1, -2], "3-4": [-1, -2, -2], "5": [0, -1, -2] },
          },
          castes: {
            "Example Caste": ["Athletics", "Awareness", "Dodge", "Melee", "Resistance"],
          },
          experienceCosts: {
            favoredCharm: 8,
            nonFavoredCharm: 10,
            maFavored: 8,
            maNonFavored: 10,
            spellFavored: 8,
            spellNonFavored: 10,
            evocation: 10,
            eclipse: 8,
            smaFavored: 10,
            sma: 12,
          },
          bonusPointCosts: {
            primaryOrSecondaryAttribute: 4,
            tertiaryAttribute: 3,
            favoredAttribute: 4,
            favoredAbility: 1,
            nonFavoredAbility: 2,
            merits: 1,
            specialties: 1,
            favoredCharm: 4,
            nonFavoredCharm: 5,
            evocation: 4,
            spellFavored: 4,
            spellNonFavored: 5,
            willpower: 2,
          },
        },
        chargenPresets: [
          {
            id: "default",
            name: "Default",
            points: {
              primaryAttribute: 8,
              secondaryAttribute: 6,
              tertiaryAttribute: 4,
              abilities: 28,
              caste: 5,
              favored: 5,
              merits: 10,
              specialties: 4,
              charms: 15,
              excellencies: 0,
              bonusPoints: 15,
            },
          },
        ],
        charmList: {
          Melee: [
            {
              id: "example-strike",
              name: "Example Strike",
              group: "Melee",
              cost: "2m",
              type: "Supplemental",
              keywords: ["Uniform"],
              duration: "Instant",
              mins: { trait: 2, essence: 1 },
              aspect: null,
              prerequisites: [],
              page: "HB 1",
              description: "Adds +2 dice to a Melee attack roll.",
              formsOrAlternates: [
                {
                  name: "Upgraded Strike",
                  label: "Sub-Charm",
                  mins: { trait: 4, essence: 2 },
                  prerequisites: "",
                  cost: "+1m",
                  type: null,
                  keywords: [],
                  duration: null,
                  description: "Reroll 1s on the attack roll.",
                },
              ],
            },
          ],
        },
      },
      martialArt: {
        schemaVersion: 1,
        category: "martialArt",
        id: "custom-ma-pack",
        name: "Custom Martial Arts",
        styles: {
          "Example Style": {
            weapons: "Unarmed, Short Swords",
            armor: "Light armor only",
            complementaryAbilities: ["Athletics"],
            isHomebrew: true,
            charms: [
              {
                id: "example-ma-charm",
                name: "Example Stance",
                group: "Example Style",
                cost: "3m",
                type: "Reflexive",
                keywords: ["Mastery", "Uniform"],
                duration: "Instant",
                mins: { trait: 2, essence: 1 },
                aspect: null,
                prerequisites: [],
                page: "HB 1",
                description: "Gain +1 Parry against a close-range attack.",
                formsOrAlternates: [],
              },
            ],
          },
        },
      },
      sma: {
        schemaVersion: 1,
        category: "sma",
        id: "custom-sma-pack",
        name: "Custom Sidereal Martial Arts",
        styles: {
          "Example SMA Style": {
            weapons: "Unarmed",
            armor: "None",
            complementaryAbilities: ["Occult"],
            isHomebrew: true,
            charms: [
              {
                id: "example-sma-charm",
                name: "Threads of Starlight",
                group: "Example SMA Style",
                cost: "5m, 1wp",
                type: "Simple",
                keywords: ["Enlightenment"],
                duration: "One scene",
                mins: { trait: 3, essence: 3 },
                aspect: null,
                prerequisites: [],
                page: "HB 1",
                description: "Example Sidereal Martial Arts technique.",
                formsOrAlternates: [],
              },
            ],
          },
        },
      },
      artifact: {
        schemaVersion: 1,
        category: "artifact",
        id: "custom-artifacts",
        name: "Custom Artifacts & Evocations",
        artifacts: {
          "Example Daiklave": {
            rating: 3,
            material: "Orichalcum",
            type: "Medium Artifact Melee",
            attunement: 5,
            description: "A radiant blade forged in the First Age.",
            evocations: [
              {
                id: "example-evocation",
                name: "Sunfire Edge",
                group: "Example Daiklave",
                cost: "3m",
                type: "Supplemental",
                keywords: ["Dual", "Resonant"],
                duration: "Instant",
                mins: { trait: null, essence: 1 },
                aspect: null,
                prerequisites: [],
                page: "HB 1",
                description: "Adds +2 raw damage to a Withering attack.",
                formsOrAlternates: [],
              },
            ],
          },
        },
      },
      spellPack: {
        schemaVersion: 1,
        category: "spellPack",
        id: "custom-necromancy",
        name: "Necromancy Spells",
        magicSystem: "Necromancy",
        tiers: [
          {
            tier: 1,
            id: "ivory",
            name: "Ivory Circle",
            spells: [
              {
                id: "example-spell",
                name: "Whisper of the Tomb",
                group: "Tier 1: Ivory Circle",
                cost: "10nm, 1wp",
                type: "Spell",
                keywords: [],
                duration: "One scene",
                mins: { trait: null, essence: 1 },
                aspect: null,
                prerequisites: [],
                page: "HB 1",
                description: "Allows the caster to converse with nearby ghosts.",
                formsOrAlternates: [],
              },
            ],
          },
          { tier: 2, id: "shadow", name: "Shadow Circle", spells: [] },
          { tier: 3, id: "void", name: "Void Circle", spells: [] },
        ],
      },
    };
    return templates[category] || templates.exaltType;
  }
}
