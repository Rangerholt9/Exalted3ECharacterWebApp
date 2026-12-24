/**
 * sheet-logic.js — Character data model, constants, freeform chargen budget calculations,
 * and derived Exalted 3e traits (mote pools, health levels, static values).
 */

export const ATTRIBUTE_GROUPS = {
  Physical: ["Strength", "Dexterity", "Stamina"],
  Social: ["Charisma", "Manipulation", "Appearance"],
  Mental: ["Perception", "Intelligence", "Wits"],
};

export const ALL_ATTRIBUTES = [
  ...ATTRIBUTE_GROUPS.Physical,
  ...ATTRIBUTE_GROUPS.Social,
  ...ATTRIBUTE_GROUPS.Mental,
];

export const STANDARD_ABILITIES = [
  "Archery",
  "Athletics",
  "Awareness",
  "Brawl",
  "Bureaucracy",
  "Craft",
  "Dodge",
  "Integrity",
  "Investigation",
  "Larceny",
  "Linguistics",
  "Lore",
  "Martial Arts",
  "Medicine",
  "Melee",
  "Occult",
  "Performance",
  "Presence",
  "Resistance",
  "Ride",
  "Sail",
  "Socialize",
  "Stealth",
  "Survival",
  "Thrown",
  "War",
];

export function makeId(prefix = "id") {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export function createBlankCharacter(splatSource = null, splatData = null) {
  const attributes = {};
  for (const a of ALL_ATTRIBUTES) attributes[a] = 1;

  const abilities = {};
  for (const ab of STANDARD_ABILITIES) abilities[ab] = 0;

  const info = splatData?.exaltTypeInfo || {};
  const firstPreset = splatData?.chargenPresets?.[0];
  const firstCaste = Object.keys(info.castes || {})[0] || "";

  return {
    id: makeId("char"),
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
    name: "New Exalt",
    player: "",
    concept: "",
    splatKey: splatSource?.sourceKey || "",
    splatId: splatData?.id || splatSource?.id || "solar",
    splatName: splatData?.name || splatSource?.name || "Solar",
    presetId: firstPreset?.id || "default",
    caste: firstCaste,
    supernalAbility: "",
    essence: info.startingEssence ?? 1,
    willpower: 5,
    attributes,
    attributeTags: {}, // { Strength: "caste" | "favored" }
    abilities,
    abilityTags: {},   // { Melee: "caste" | "favored" }
    customAbilities: [], // [{ id, name, rating, tag }]
    specialties: [],     // [{ id, ability, name }]
    merits: [],          // [{ id, name, rating, notes }]
    intimacies: [],      // [{ id, intensity, type, text }]
    charms: [],          // [{ uid, id, name, group, sourceName, category, cost, type, keywords, duration, mins, prerequisites, page, description, formsOrAlternates, isExcellency }]
    weapons: [],         // [{ id, name, ability, accuracy, damage, defense, overwhelming, tags, isPrimary }]
    armors: [],          // [{ id, name, soak, hardness, mobility, tags, isPrimary }]
    equipmentNotes: "",
    animaPower: "",
    limitTrigger: "",
    appearance: "",
    notes: "",
    backstory: "",
    xpLog: [],           // [{ id, date, kind: "earn"|"spend", pool: "regular"|"splat", amount, note }]
    combat: {
      personalSpent: 0,
      peripheralSpent: 0,
      committed: [],
      willpowerSpent: 0,
      anima: "Dim",
      initiative: 3,
      limit: 0,
      healthDamage: [],
      activeWeaponId: "",
      activeArmorId: "",
      armorSoak: 0,
      armorHardness: 0,
      armorMobility: 0,
      weaponName: "",
      weaponDefense: 0,
      weaponAccuracy: 0,
      weaponDamage: 7,
      weaponOverwhelming: 1,
      combatNotes: "",
    },
  };
}

/**
 * Ensures older or imported character JSONs have all expected fields.
 */
export function normalizeCharacter(raw) {
  const base = createBlankCharacter();
  const merged = {
    ...base,
    ...raw,
    attributes: { ...base.attributes, ...(raw.attributes || {}) },
    abilities: { ...base.abilities, ...(raw.abilities || {}) },
    attributeTags: { ...(raw.attributeTags || {}) },
    abilityTags: { ...(raw.abilityTags || {}) },
    customAbilities: Array.isArray(raw.customAbilities) ? raw.customAbilities : [],
    specialties: Array.isArray(raw.specialties) ? raw.specialties : [],
    merits: Array.isArray(raw.merits) ? raw.merits : [],
    intimacies: Array.isArray(raw.intimacies) ? raw.intimacies : [],
    weapons: Array.isArray(raw.weapons)
      ? raw.weapons.map((w) => ({
          id: w.id || makeId("wpn"),
          name: w.name || "",
          ability: w.ability || "Melee",
          accuracy: Number(w.accuracy) || 0,
          damage: Number(w.damage) || 0,
          defense: Number(w.defense) || 0,
          overwhelming: Number(w.overwhelming) || 1,
          tags: w.tags || "",
          isPrimary: Boolean(w.isPrimary),
        }))
      : [],
    armors: Array.isArray(raw.armors)
      ? raw.armors.map((a) => ({
          id: a.id || makeId("arm"),
          name: a.name || "",
          soak: Number(a.soak) || 0,
          hardness: Number(a.hardness) || 0,
          mobility: Number(a.mobility) || 0,
          tags: a.tags || "",
          isPrimary: Boolean(a.isPrimary),
        }))
      : [],
    equipmentNotes: typeof raw.equipmentNotes === "string" ? raw.equipmentNotes : "",
    animaPower: typeof raw.animaPower === "string" ? raw.animaPower : "",
    limitTrigger: typeof raw.limitTrigger === "string" ? raw.limitTrigger : "",
    appearance: typeof raw.appearance === "string" ? raw.appearance : "",
    backstory: typeof raw.backstory === "string" ? raw.backstory : "",
    xpLog: Array.isArray(raw.xpLog) ? raw.xpLog : [],
    charms: Array.isArray(raw.charms) ? raw.charms.map((ch) => ({ ...ch, isFavorite: Boolean(ch.isFavorite), formsOrAlternates: Array.isArray(ch.formsOrAlternates) ? ch.formsOrAlternates : [], purchasedAlternates: Array.isArray(ch.purchasedAlternates) ? ch.purchasedAlternates : [] })) : [],
    combat: { ...base.combat, ...(raw.combat || {}) },
  };
  if (!merged.id) merged.id = makeId("char");
  return merged;
}

/**
 * Calculates freeform Chargen Budget usage vs. selected Splat Preset.
 */
export function computeChargenBudget(character, splatData) {
  const info = splatData?.exaltTypeInfo || {};
  const presets = splatData?.chargenPresets || [];
  const preset =
    presets.find((p) => p.id === character.presetId) ||
    presets[0] || {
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
    };

  const pts = preset.points || {};
  const bpCosts = info.bonusPointCosts || {};

  // 1. Attribute dots spent above base 1 per group
  const attrGroupSpends = Object.entries(ATTRIBUTE_GROUPS).map(([groupName, attrs]) => {
    const spent = attrs.reduce((sum, a) => sum + Math.max(0, (character.attributes[a] || 1) - 1), 0);
    return { groupName, spent };
  });
  const sortedAttr = [...attrGroupSpends].sort((a, b) => b.spent - a.spent);
  const attrTargets = [
    pts.primaryAttribute ?? 8,
    pts.secondaryAttribute ?? 6,
    pts.tertiaryAttribute ?? 4,
  ];
  const attrBreakdown = sortedAttr.map((g, idx) => ({
    tier: idx === 0 ? "Primary" : idx === 1 ? "Secondary" : "Tertiary",
    groupName: g.groupName,
    spent: g.spent,
    target: attrTargets[idx],
    over: Math.max(0, g.spent - attrTargets[idx]),
  }));

  // 2. Abilities total dots
  const stdAbilityDots = Object.values(character.abilities).reduce((s, v) => s + (Number(v) || 0), 0);
  const customAbilityDots = (character.customAbilities || []).reduce(
    (s, ca) => s + (Number(ca.rating) || 0),
    0
  );
  const totalAbilityDots = stdAbilityDots + customAbilityDots;
  const abilityTarget = pts.abilities ?? 28;

  // 3. Caste & Favored counts (Attribute-based for Lunars, Ability-based for others)
  const isAttrSplat = info.charmType === "attribute";
  let casteCount = 0;
  let favoredCount = 0;

  if (isAttrSplat) {
    for (const tag of Object.values(character.attributeTags || {})) {
      if (tag === "caste") casteCount++;
      else if (tag === "favored") favoredCount++;
    }
  } else {
    for (const tag of Object.values(character.abilityTags || {})) {
      if (tag === "caste") casteCount++;
      else if (tag === "favored") favoredCount++;
    }
    for (const ca of character.customAbilities || []) {
      if (ca.tag === "caste") casteCount++;
      else if (ca.tag === "favored") favoredCount++;
    }
  }

  // 4. Merits & Specialties
  const meritDots = (character.merits || []).reduce((s, m) => s + (Number(m.rating) || 0), 0);
  const specialtyCount = (character.specialties || []).length;

  // 5. Charms, Excellencies, and Purchased Sub-Charms (each Sub-Charm counts as 1 Charm purchase in chargen)
  let charmCount = 0;
  let excellencyCount = 0;
  for (const c of character.charms || []) {
    if (c.isExcellency || (c.keywords || []).includes("Excellency")) {
      excellencyCount++;
    } else {
      charmCount++;
    }
    charmCount += (c.purchasedAlternates || []).length;
  }

  // 6. Estimated Bonus Point (BP) overflow
  const bpPriSec = bpCosts.primaryOrSecondaryAttribute ?? 4;
  const bpTer = bpCosts.tertiaryAttribute ?? 3;
  const bpAttr =
    attrBreakdown[0].over * bpPriSec +
    attrBreakdown[1].over * bpPriSec +
    attrBreakdown[2].over * bpTer;

  const bpAbilOver = Math.max(0, totalAbilityDots - abilityTarget) * (bpCosts.favoredAbility ?? 1);
  const bpMerits = Math.max(0, meritDots - (pts.merits ?? 10)) * (bpCosts.merits ?? 1);
  const bpSpecs = Math.max(0, specialtyCount - (pts.specialties ?? 4)) * (bpCosts.specialties ?? 1);
  const bpCharms = Math.max(0, charmCount - (pts.charms ?? 15)) * (bpCosts.favoredCharm ?? 4);
  const bpWillpower = Math.max(0, (character.willpower || 5) - 5) * (bpCosts.willpower ?? 2);

  const estimatedBP = bpAttr + bpAbilOver + bpMerits + bpSpecs + bpCharms + bpWillpower;

  return {
    presetName: preset.name,
    isAttrSplat,
    attributes: attrBreakdown,
    abilities: { spent: totalAbilityDots, target: abilityTarget },
    caste: { spent: casteCount, target: pts.caste ?? 5 },
    favored: { spent: favoredCount, target: pts.favored ?? 5 },
    merits: { spent: meritDots, target: pts.merits ?? 10 },
    specialties: { spent: specialtyCount, target: pts.specialties ?? 4 },
    charms: { spent: charmCount, target: pts.charms ?? 15 },
    excellencies: { spent: excellencyCount, target: pts.excellencies ?? 0 },
    bonusPoints: { spent: estimatedBP, target: pts.bonusPoints ?? 15 },
  };
}

/**
 * Computes derived pools & static values for preview on the Sheet (and full use in Phase 4).
 */
export function computeDerivedStats(character, splatData) {
  const info = splatData?.exaltTypeInfo || {};
  const mf = info.moteFormulas || {
    personalBase: 10,
    personalPerEssence: 3,
    peripheralBase: 26,
    peripheralPerEssence: 7,
  };
  const ess = Number(character.essence) || 1;
  const personalMax = (mf.personalBase ?? 10) + ess * (mf.personalPerEssence ?? 3);
  const peripheralMax = (mf.peripheralBase ?? 26) + ess * (mf.peripheralPerEssence ?? 7);

  const dex = Number(character.attributes.Dexterity) || 1;
  const sta = Number(character.attributes.Stamina) || 1;
  const wits = Number(character.attributes.Wits) || 1;
  const manip = Number(character.attributes.Manipulation) || 1;
  const dodge = Number(character.abilities.Dodge) || 0;
  const integrity = Number(character.abilities.Integrity) || 0;
  const socialize = Number(character.abilities.Socialize) || 0;

  const highestCombat = Math.max(
    Number(character.abilities.Melee) || 0,
    Number(character.abilities.Brawl) || 0,
    Number(character.abilities["Martial Arts"]) || 0
  );

  const evasion = Math.ceil((dex + dodge) / 2);
  const parry = Math.ceil((dex + highestCombat) / 2);
  const resolve = Math.ceil((wits + integrity) / 2);
  const guile = Math.ceil((manip + socialize) / 2);
  const naturalSoak = sta;

  // Base 3e health track + Health Charm purchases (Ox-Body / Hardened Demon Flesh / etc.)
  const healthLevels = [0, -1, -1, -2, -2, -4, "Incap"];
  const hc = info.healthCharm;
  if (hc && hc.name) {
    const hcNameLower = hc.name.toLowerCase();
    const purchases = (character.charms || []).filter((c) => {
      const n = (c.name || "").toLowerCase();
      return n === hcNameLower || n.includes("ox-body") || n.includes("hardened demon flesh") || n.includes("corpse-body resilience");
    }).length;

    if (purchases > 0 && hc.tiers) {
      let tierLevels = [];
      if (sta <= 2) tierLevels = hc.tiers["1-2"] || hc.tiers["1"] || [];
      else if (sta <= 4) tierLevels = hc.tiers["3-4"] || hc.tiers["3"] || [];
      else tierLevels = hc.tiers["5"] || [];

      for (let i = 0; i < purchases; i++) {
        healthLevels.push(...tierLevels);
      }
      // Sort numerically with "Incap" always last
      healthLevels.sort((a, b) => {
        if (a === "Incap") return 1;
        if (b === "Incap") return -1;
        return b - a; // 0, -1, -2, -4
      });
    }
  }

  return {
    personalMax,
    peripheralMax,
    evasion,
    parry,
    resolve,
    guile,
    naturalSoak,
    healthLevels,
  };
}

/**
 * Soft check for whether the character meets a Charm/Spell/Evocation's minimums.
 * Never blocks adding—just returns { met: boolean, reason: string }.
 */
export function checkCharmMinimums(entry, character, splatData) {
  const essMin = entry.mins?.essence;
  const traitMin = entry.mins?.trait;
  const group = entry.group || "";
  const info = splatData?.exaltTypeInfo || {};

  // Check Supernal / Primordial Ability override
  // Per Infernals manuscript (p. 85), Primordial Ability does not apply to sorcery, necromancy, or Sidereal Martial Arts.
  const isPrimordial = info.supernalLabel === "Primordial Ability";
  const isExcludedFromOverride =
    isPrimordial && (entry.category === "spellPack" || entry.category === "sma");
  const isSupernal =
    !isExcludedFromOverride &&
    Boolean(info.supernalType) &&
    character.supernalAbility &&
    character.supernalAbility.toLowerCase() === group.toLowerCase();

  const effectiveEssence = isSupernal ? 5 : Number(character.essence) || 1;

  const missing = [];
  if (essMin && effectiveEssence < essMin) {
    missing.push(`Ess ${essMin}`);
  }

  if (traitMin && traitMin > 0) {
    let charRating = null;
    if (character.attributes[group] !== undefined) {
      charRating = character.attributes[group];
    } else if (character.abilities[group] !== undefined) {
      charRating = character.abilities[group];
    } else if (entry.category === "martialArt" || entry.category === "sma") {
      charRating = character.abilities["Martial Arts"] ?? 0;
    } else {
      // Check custom abilities
      const match = (character.customAbilities || []).find(
        (ca) => ca.name.toLowerCase() === group.toLowerCase()
      );
      if (match) charRating = match.rating;
    }

    if (charRating !== null && charRating < traitMin) {
      missing.push(`${group} ${traitMin}`);
    }
  }

  return {
    met: missing.length === 0,
    isSupernal,
    reason: missing.length ? `Needs ${missing.join(", ")}` : isSupernal ? (isPrimordial ? "Primordial" : (info.supernalLabel || "Supernal")) : "Meets Mins",
  };
}


/**
 * Computes Standard XP and Splat XP totals from character.xpLog.
 */
export function computeXpSummary(character) {
  let regEarned = 0, regSpent = 0, splatEarned = 0, splatSpent = 0;
  for (const entry of character.xpLog || []) {
    const amt = Math.max(0, Number(entry.amount) || 0);
    const isSplat = entry.pool === "splat";
    if (entry.kind === "spend") {
      if (isSplat) splatSpent += amt;
      else regSpent += amt;
    } else {
      if (isSplat) splatEarned += amt;
      else regEarned += amt;
    }
  }
  return {
    regular: { earned: regEarned, spent: regSpent, available: regEarned - regSpent },
    splat: { earned: splatEarned, spent: splatSpent, available: splatEarned - splatSpent },
  };
}


/**
 * Returns the currently equipped weapon (hot-swapped in combat or marked primary on sheet), or null.
 */
export function getActiveWeapon(character) {
  const list = character?.weapons || [];
  if (!list.length) return null;
  const activeId = character?.combat?.activeWeaponId;
  if (activeId === "__manual__") return null;
  if (activeId) {
    const found = list.find((w) => w.id === activeId);
    if (found) return found;
  }
  return list.find((w) => w.isPrimary) || null;
}

/**
 * Returns the currently equipped armor (hot-swapped in combat or marked primary on sheet), or null.
 */
export function getActiveArmor(character) {
  const list = character?.armors || [];
  if (!list.length) return null;
  const activeId = character?.combat?.activeArmorId;
  if (activeId === "__manual__") return null;
  if (activeId) {
    const found = list.find((a) => a.id === activeId);
    if (found) return found;
  }
  return list.find((a) => a.isPrimary) || null;
}


/**
 * Computes auto-granted Excellencies for splats with `exaltTypeInfo.autoExcellencies` (e.g., Infernals).
 * Per Infernals manuscript (p. 114): automatically grants the Excellency for every Caste or Favored
 * Ability with 1+ dots (plus Martial Arts when Brawl is Caste/Favored and Martial Arts >= 1), and any
 * other Ability in which the character knows at least one Charm. Does not consume chargen Charm picks.
 */
export function computeFreeExcellencies(character, splatData) {
  const info = splatData?.exaltTypeInfo || {};
  if (!info.autoExcellencies) return [];

  const granted = new Set();
  const abTags = character?.abilityTags || {};
  const abRatings = character?.abilities || {};

  // 1. Caste or Favored Abilities with at least 1 dot
  for (const [ab, tag] of Object.entries(abTags)) {
    if ((tag === "caste" || tag === "favored") && (Number(abRatings[ab]) || 0) >= 1) {
      granted.add(ab);
    }
  }
  for (const ca of character?.customAbilities || []) {
    if ((ca.tag === "caste" || ca.tag === "favored") && (Number(ca.rating) || 0) >= 1 && ca.name?.trim()) {
      granted.add(ca.name.trim());
    }
  }

  // 2. Brawl Caste/Favored also treats Martial Arts as Caste/Favored
  if (
    (abTags.Brawl === "caste" || abTags.Brawl === "favored") &&
    (Number(abRatings["Martial Arts"]) || 0) >= 1
  ) {
    granted.add("Martial Arts");
  }

  // 3. Any other Ability in which the character knows at least 1 Charm
  const nonAbilityGroups = new Set(["Universal", "Soul Pantheon", ""]);
  for (const ch of character?.charms || []) {
    if (ch.category === "spellPack" || ch.category === "artifact") continue;
    if (ch.category === "martialArt" || ch.category === "sma") {
      granted.add("Martial Arts");
    } else if (ch.group && !nonAbilityGroups.has(ch.group)) {
      granted.add(ch.group);
    }
  }

  return [...granted].sort((a, b) => a.localeCompare(b));
}
