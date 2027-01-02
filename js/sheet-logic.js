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

export const WEAPON_ABILITIES = [
  { value: "Melee", label: "Melee" },
  { value: "Brawl", label: "Brawl" },
  { value: "Martial Arts", label: "Martial Arts" },
  { value: "Archery", label: "Archery (Ranged)" },
  { value: "Thrown", label: "Thrown" },
  { value: "Other", label: "Other" },
  { value: "Other (Ranged)", label: "Other (Ranged)" },
];

export const RANGED_WEAPON_ABILITIES = new Set([
  "Archery",
  "Thrown",
  "Ranged",
  "Other (Ranged)",
]);

export const RANGE_BANDS = [
  { key: "close", label: "Close", shortLabel: "Close" },
  { key: "short", label: "Short", shortLabel: "Short" },
  { key: "medium", label: "Medium", shortLabel: "Med" },
  { key: "long", label: "Long", shortLabel: "Long" },
  { key: "extreme", label: "Extreme*", shortLabel: "Ext*" },
];

export const RANGED_ACCURACY_PRESETS = {
  mortalThrown: {
    label: "Mortal Thrown (+4/+3/+2/-1/-3)",
    ranges: { close: 4, short: 3, medium: 2, long: -1, extreme: -3 },
  },
  artifactThrown: {
    label: "Artifact Thrown (+5/+4/+3/0/-2)",
    ranges: { close: 5, short: 4, medium: 3, long: 0, extreme: -2 },
  },
  mortalArchery: {
    label: "Mortal Archery (-2/+4/+2/0/-2)",
    ranges: { close: -2, short: 4, medium: 2, long: 0, extreme: -2 },
  },
  artifactArchery: {
    label: "Artifact Archery (-1/+5/+3/+1/-1)",
    ranges: { close: -1, short: 5, medium: 3, long: 1, extreme: -1 },
  },
  mortalFlame: {
    label: "Mortal Flame (0/+4/—/—/—)",
    ranges: { close: 0, short: 4, medium: null, long: null, extreme: null },
  },
  artifactFlame: {
    label: "Artifact Flame (+1/+5/—/—/—)",
    ranges: { close: 1, short: 5, medium: null, long: null, extreme: null },
  },
};

export const RANGED_WEIGHT_PROFILES = {
  mortalLight: { label: "Mortal Light (Dmg +7, Ovw 1)", damage: 7, overwhelming: 1 },
  mortalMedium: { label: "Mortal Medium (Dmg +9, Ovw 1)", damage: 9, overwhelming: 1 },
  mortalHeavy: { label: "Mortal Heavy (Dmg +11, Ovw 1)", damage: 11, overwhelming: 1 },
  artifactLight: { label: "Artifact Light (Dmg +10, Ovw 3)", damage: 10, overwhelming: 3 },
  artifactMedium: { label: "Artifact Medium (Dmg +12, Ovw 4)", damage: 12, overwhelming: 4 },
  artifactHeavy: { label: "Artifact Heavy (Dmg +14, Ovw 5)", damage: 14, overwhelming: 5 },
};

export function isRangedWeapon(weapon) {
  return Boolean(weapon && RANGED_WEAPON_ABILITIES.has(weapon.ability));
}

export function getDefaultRangeAcc(ability = "Thrown") {
  if (ability === "Archery") {
    return { ...RANGED_ACCURACY_PRESETS.mortalArchery.ranges };
  }
  return { ...RANGED_ACCURACY_PRESETS.mortalThrown.ranges };
}

export function normalizeRangeAcc(rawRangeAcc, ability = "Thrown") {
  const defaults = getDefaultRangeAcc(ability);
  if (!rawRangeAcc || typeof rawRangeAcc !== "object") {
    return defaults;
  }
  const out = {};
  for (const { key } of RANGE_BANDS) {
    const val = rawRangeAcc[key];
    if (val === null || val === undefined || val === "") {
      out[key] = null;
    } else {
      const n = Number(val);
      out[key] = Number.isFinite(n) ? n : defaults[key];
    }
  }
  return out;
}

export function rangeAccEquals(a, b) {
  if (!a || !b) return false;
  return RANGE_BANDS.every(({ key }) => (a[key] ?? null) === (b[key] ?? null));
}

export function formatSignedStat(val) {
  if (val === null || val === undefined || val === "") return "—";
  const n = Number(val);
  if (!Number.isFinite(n)) return "—";
  return n > 0 ? `+${n}` : String(n);
}

export const SHEET_SECTIONS = [
  { id: "identity", label: "Identity & Core Stats", shortLabel: "Identity" },
  { id: "attributes", label: "Attributes", shortLabel: "Attributes" },
  { id: "abilities", label: "Abilities & Sub-Abilities", shortLabel: "Abilities" },
  { id: "merits", label: "Merits", shortLabel: "Merits" },
  { id: "specialties", label: "Specialties", shortLabel: "Specialties" },
  { id: "intimacies", label: "Intimacies", shortLabel: "Intimacies" },
  { id: "npcIntimacies", label: "NPC / Other Character Intimacies", shortLabel: "NPC Intimacies" },
  { id: "lunarForms", label: "Shapeshifting — Forms", shortLabel: "Shapeshifting", splat: "lunar" },
  { id: "resplendentDestinies", label: "Resplendent Destinies", shortLabel: "Destinies", splat: "sidereal" },
  { id: "devilBody", label: "Devil-Body Apotheosis", shortLabel: "Devil-Body", splat: "infernal" },
  { id: "charms", label: "Charms, Spells & Evocations", shortLabel: "Charms" },
  { id: "xp", label: "Experience & Advancement", shortLabel: "Experience" },
  { id: "equipment", label: "Equipment — Weapons & Armor", shortLabel: "Equipment" },
  { id: "details", label: "Character Details & Backstory", shortLabel: "Details & Notes" },
];

export const DEFAULT_SECTION_ORDER = SHEET_SECTIONS.map((s) => s.id);
const VALID_SECTION_IDS = new Set(DEFAULT_SECTION_ORDER);
const SECTION_BY_ID = Object.fromEntries(SHEET_SECTIONS.map((s) => [s.id, s]));

export function resolveSplatKey(character) {
  const id = String(character?.splatId || "").toLowerCase();
  const name = String(character?.splatName || "").toLowerCase();
  const key = String(character?.splatKey || "").toLowerCase();
  const combined = `${id} ${name} ${key}`;
  if (combined.includes("solar")) return "solar";
  if (combined.includes("lunar")) return "lunar";
  if (combined.includes("infernal")) return "infernal";
  if (combined.includes("abyssal")) return "abyssal";
  if (combined.includes("liminal")) return "liminal";
  if (combined.includes("dragon")) return "dragonblooded";
  if (combined.includes("sidereal")) return "sidereal";
  return null;
}

export function getSplatExclusiveSectionId(character) {
  const key = resolveSplatKey(character);
  const found = SHEET_SECTIONS.find((s) => s.splat && s.splat === key);
  return found ? found.id : null;
}

export function isSectionVisibleForCharacter(sectionId, character) {
  const meta = SECTION_BY_ID[sectionId];
  if (!meta) return false;
  if (!meta.splat) return true;
  return resolveSplatKey(character) === meta.splat;
}

export function getAvailableSectionsForCharacter(character) {
  return SHEET_SECTIONS.filter((s) => isSectionVisibleForCharacter(s.id, character));
}

export function normalizeSectionOrder(rawOrder) {
  const out = [];
  const seen = new Set();
  const pushUnique = (id) => {
    if (VALID_SECTION_IDS.has(id) && !seen.has(id)) {
      out.push(id);
      seen.add(id);
    }
  };
  if (Array.isArray(rawOrder)) {
    for (const id of rawOrder) {
      if (id === "meritsRow") {
        pushUnique("merits");
        pushUnique("specialties");
        pushUnique("intimacies");
      } else {
        pushUnique(id);
      }
    }
  }
  for (const id of DEFAULT_SECTION_ORDER) {
    pushUnique(id);
  }
  return out;
}

export function normalizePageSections(rawSections) {
  const out = [];
  const seen = new Set();
  const pushUnique = (id) => {
    if (VALID_SECTION_IDS.has(id) && !seen.has(id)) {
      out.push(id);
      seen.add(id);
    }
  };
  if (Array.isArray(rawSections)) {
    for (const id of rawSections) {
      if (id === "meritsRow") {
        pushUnique("merits");
        pushUnique("specialties");
        pushUnique("intimacies");
      } else {
        pushUnique(id);
      }
    }
  }
  return out;
}

export function createDefaultPages(rawSectionOrder = null) {
  return [
    {
      id: "page-main",
      name: "Main",
      sections: normalizeSectionOrder(rawSectionOrder),
    },
  ];
}

export function normalizeNotebookPages(rawPages, rawSectionOrder = null) {
  if (!Array.isArray(rawPages) || rawPages.length === 0) {
    return createDefaultPages(rawSectionOrder);
  }
  const seenIds = new Set();
  const pages = [];
  rawPages.forEach((p, idx) => {
    if (!p || typeof p !== "object") return;
    let id = typeof p.id === "string" && p.id.trim() ? p.id.trim() : makeId("page");
    while (seenIds.has(id)) id = makeId("page");
    seenIds.add(id);
    const name = typeof p.name === "string" && p.name.trim() ? p.name.trim() : `Page ${idx + 1}`;
    const sections = normalizePageSections(p.sections);
    pages.push({ id, name, sections });
  });
  return pages.length ? pages : createDefaultPages(rawSectionOrder);
}

export function getVisibleSectionOrder(character) {
  return normalizeSectionOrder(character?.sectionOrder).filter((id) =>
    isSectionVisibleForCharacter(id, character)
  );
}

/**
 * Returns true if the character has any changes outside "Identity & Core Stats".
 * Used to lock Exalt Type changes outside Edit Mode so users cannot accidentally
 * break existing traits, charms, or splat-specific data.
 */
export function hasNonIdentityChanges(character) {
  if (!character) return false;

  // Attributes above base 1 or tagged
  for (const attr of ALL_ATTRIBUTES) {
    if ((Number(character.attributes?.[attr]) || 1) > 1) return true;
  }
  if (Object.values(character.attributeTags || {}).some((v) => Boolean(v))) return true;

  // Abilities above 0 or tagged
  for (const ab of STANDARD_ABILITIES) {
    if ((Number(character.abilities?.[ab]) || 0) > 0) return true;
  }
  if (Object.values(character.abilityTags || {}).some((v) => Boolean(v))) return true;

  // Lists & collections outside Identity
  if ((character.customAbilities || []).length > 0) return true;
  if ((character.merits || []).length > 0) return true;
  if ((character.specialties || []).length > 0) return true;
  if ((character.intimacies || []).length > 0) return true;
  if ((character.npcIntimacies || []).length > 0) return true;
  if ((character.charms || []).length > 0) return true;
  if ((character.weapons || []).length > 0) return true;
  if ((character.armors || []).length > 0) return true;
  if ((character.xpLog || []).length > 0) return true;
  if ((character.lunarForms || []).length > 0) return true;
  if (character.lunarHybridEnabled || (character.lunarHybridForms || []).length > 0) return true;
  if ((character.resplendentDestinies || []).length > 0) return true;

  // Devil-Body details
  const db = character.devilBody;
  if (db) {
    if (
      (db.name || "").trim() ||
      (db.casteTrigger || "").trim() ||
      (db.vibe || "").trim() ||
      (db.exemption || "").trim() ||
      (db.notes || "").trim() ||
      (db.powers || []).length > 0 ||
      (db.mutations || []).length > 0 ||
      db.usedThisStory
    ) {
      return true;
    }
  }

  // Details & equipment notes
  if (
    (character.equipmentNotes || "").trim() ||
    (character.animaPower || "").trim() ||
    (character.limitTrigger || "").trim() ||
    (character.appearance || "").trim() ||
    (character.notes || "").trim() ||
    (character.backstory || "").trim()
  ) {
    return true;
  }

  return false;
}

/* =========================================================
   Exalt-Specific Mechanics Data & Helpers
   (Lunars Shapeshifting, Sidereals Resplendent Destinies,
    Infernals Devil-Body Apotheosis)
   ========================================================= */

export const LUNAR_FORM_CATEGORIES = [
  "Spirit Shape",
  "Animal",
  "Human",
  "Legendary / Exotic",
  "Other",
];

export const SIDEREAL_CONSTELLATIONS = [
  {
    maiden: "Journeys (Mercury)",
    constellations: ["The Captain", "The Gull", "The Mast", "The Messenger", "The Ship's Wheel"],
  },
  {
    maiden: "Serenity (Venus)",
    constellations: ["The Ewer", "The Lovers", "The Musician", "The Peacock", "The Pillar"],
  },
  {
    maiden: "Battles (Mars)",
    constellations: ["The Banner", "The Gauntlet", "The Quiver", "The Shield", "The Spear"],
  },
  {
    maiden: "Secrets (Jupiter)",
    constellations: ["The Guardians", "The Key", "The Mask", "The Sorcerer", "The Treasure Trove"],
  },
  {
    maiden: "Endings (Saturn)",
    constellations: ["The Corpse", "The Crow", "The Haywain", "The Rising Smoke", "The Sword"],
  },
];

export const DESTINY_STATUSES = ["Intact", "Frayed", "Lost"];

export const DEVIL_BODY_VECTORS = [
  { id: "", label: "None / Standard Power", extraDot: 0 },
  { id: "devil_aura", label: "Devil Aura — Short range (+1•)", extraDot: 1 },
  { id: "hellish_touch", label: "Hellish Touch — On hit, touch, or grapple", extraDot: 0 },
  { id: "hellish_touch_retaliatory", label: "Hellish Touch — +Retaliatory on close hit (+1•)", extraDot: 1 },
  { id: "profane_words", label: "Profane Words — Beat Resolve w/ influence", extraDot: 0 },
  { id: "profane_words_aura", label: "Profane Words — Anyone hearing in Short (+1•)", extraDot: 1 },
  { id: "terrible_gaze", label: "Terrible Gaze — Reflexive Short vs Guile", extraDot: 0 },
  { id: "terrible_gaze_long", label: "Terrible Gaze — Long range (+1•)", extraDot: 1 },
  { id: "other", label: "Other Custom Vector", extraDot: 0 },
  { id: "other_plus", label: "Other Custom Vector (+1•)", extraDot: 1 },
];

export function getDevilBodyVectorExtraDot(vectorId) {
  const found = DEVIL_BODY_VECTORS.find((v) => v.id === vectorId);
  return found ? found.extraDot : 0;
}

export const DEVIL_BODY_POWERS_CATALOG = [
  {
    key: "adaptive_defense",
    name: "Adaptive Defense",
    dots: 1,
    isTorment: false,
    description:
      "After taking damage from an enemy, gain +(Essence + 5) soak & -1 Overwhelming (min 1) vs their withering attacks, and Hardness (Essence + 12) & -1 damage success vs their decisive attacks. Resets if crashed.",
  },
  {
    key: "area_attack",
    name: "Area Attack",
    dots: 1,
    isTorment: false,
    description:
      "Attack all enemies within close range of a target point using a natural or Enhanced Attack. Withering uses highest damage roll for Initiative; decisive/gambits divide Initiative evenly (round up). Incompatible with Simple Charms.",
  },
  {
    key: "area_attack_full",
    name: "Area Attack (Full Initiative, 1/scene)",
    dots: 1,
    isTorment: false,
    description:
      "Once per scene, roll full Initiative against each enemy hit by a decisive attack or gambit, or gain Initiative from all enemies hit by a withering Area Attack.",
  },
  {
    key: "axiomatic_mind",
    name: "Axiomatic Mind",
    dots: 1,
    isTorment: false,
    description:
      "Immune to emotion-based social influence. Major and Defining Intimacies cannot be weakened or altered, nor can new Intimacies be raised to Major or Defining.",
  },
  {
    key: "barrier_defense_1",
    name: "Barrier Defense",
    dots: 1,
    isTorment: false,
    description:
      "Ranged attacks suffer -2 penalty. Unrolled take cover action grants light cover vs close attacks and heavy cover vs others until moving.",
  },
  {
    key: "barrier_defense_2",
    name: "Barrier Defense (Expansive)",
    dots: 2,
    isTorment: false,
    description:
      "Attacks from medium+ range suffer -(higher of Essence or 3) penalty. Allies within close range can take cover behind you to share these cover benefits.",
  },
  {
    key: "body_warping_blight",
    name: "Body-Warping Blight",
    dots: 2,
    isTorment: true,
    description:
      "Torment (Shaping): Roll chosen (Attribute + Ability) vs Resolve. Trivial targets warp immediately; nontrivial targets suffer -3 penalty on relevant pools until completed via special gambit (diff target's Essence, or +3 if fatal/incapacitating).",
  },
  {
    key: "dematerialized_form",
    name: "Dematerialized Form",
    dots: 3,
    isTorment: false,
    description:
      "Naturally dematerialized. Must partially waive intangibility until end of next turn to affect the material world (semi-corporeal, -3 to non-magical attack/Awareness rolls against you).",
  },
  {
    key: "dispersed_form",
    name: "Dispersed Form",
    dots: 2,
    isTorment: false,
    description:
      "Gain Area Attack free. Halve withering min damage (round down) and -1 decisive damage level (except Flame/Siege/AoE). Immune to non-magical grapples & prone; smaller foes suffer -3 on rush/disengage rolls.",
  },
  {
    key: "displacement",
    name: "Displacement",
    dots: 1,
    isTorment: false,
    description:
      "Reflexive move actions teleport past obstacles/hazards. Miscellaneous action teleports to medium range (uses movement action). +2 non-Charm successes on opposed movement rolls.",
  },
  {
    key: "divided_focus_1",
    name: "Divided Focus (+1 Track)",
    dots: 1,
    isTorment: false,
    description:
      "Roll 1 extra Initiative track (choose which to use each round; may split gained Initiative evenly, round up). Flurry 2 actions with no penalty. Lost if a track is crashed.",
  },
  {
    key: "divided_focus_2",
    name: "Divided Focus (+2 Tracks)",
    dots: 2,
    isTorment: false,
    description:
      "Roll 2 extra Initiative tracks and flurry 3 actions with no penalty. Downgrades to 1-dot version if one track is crashed; lost if two are crashed.",
  },
  {
    key: "enhanced_attack",
    name: "Enhanced Attack",
    dots: 1,
    isTorment: false,
    description:
      "Choose an (Attribute + Ability) pool and artifact weapon traits. Non-combat Abilities use Excellency + one chosen compatible combat Ability's Charms. Compatible with matching Martial Arts.",
  },
  {
    key: "evolved_sense",
    name: "Evolved Sense",
    dots: 1,
    isTorment: false,
    description:
      "Add (Perception/2, round up) dice with chosen sense (non-Charm if you have Enhanced Sense mutation). Auto-succeed unopposed Perception rolls diff <= (Perception + 2) and Perception rolls vs trivial targets.",
  },
  {
    key: "exotic_sense",
    name: "Exotic Sense",
    dots: 1,
    isTorment: false,
    description:
      "Detect a non-conventional phenomenon (thoughts, emotions, souls, Essence). Add (higher of Essence or 3) dice on Perception rolls in that specialty and ignore penalties.",
  },
  {
    key: "expansive_form",
    name: "Expansive Form",
    dots: 3,
    isTorment: false,
    description:
      "Gain Dispersed Form & Area Attack free. Displace terrain in short range on transform; short range is difficult terrain for foes; count as 1 band closer/farther as advantageous. (Immobile variant: long range, 3 bands closer).",
  },
  {
    key: "extreme_transformation",
    name: "Extreme Transformation",
    dots: 1,
    isTorment: false,
    description:
      "Gain +6 additional mutation dots (11 total) and +(Essence + 3) additional -2 Devil-Body health levels.",
  },
  {
    key: "fate_suborning_doom",
    name: "Fate-Suborning Doom",
    dots: 2,
    isTorment: true,
    description:
      "Torment (Shaping): Tangle threads of fate into a specific curse using a chosen (Attribute + Ability) pool; functions like Body-Warping Blight.",
  },
  {
    key: "flight",
    name: "Flight",
    dots: 1,
    isTorment: false,
    description:
      "Capable of flight with movement actions. On entering Devil-Body, reflexively ascend 1 range band and move up to 1 band horizontally.",
  },
  {
    key: "fluid_form_1",
    name: "Fluid Form",
    dots: 1,
    isTorment: false,
    description:
      "Slip through tiny gaps and effortlessly escape physical restraints. If Legendary Size, may compress to normal size when advantageous.",
  },
  {
    key: "fluid_form_2",
    name: "Fluid Form (Tiny Creature)",
    dots: 2,
    isTorment: false,
    description:
      "Includes 1-dot Fluid Form. Reflexively compress to gain Tiny Creature Merit (+2 non-Charm Evasion vs larger foes, -2 successes to their Awareness; costs 1i in response to an attack).",
  },
  {
    key: "impassable_domain",
    name: "Impassable Domain",
    dots: 1,
    isTorment: true,
    description:
      "Torment: Exposed foes suffer difficult terrain until end of next turn (stunt to shape terrain). With Area vector or Expansive Form, entering/starting in difficult terrain loses 1 Initiative.",
  },
  {
    key: "inscrutable_form",
    name: "Inscrutable Form",
    dots: 1,
    isTorment: false,
    description:
      "Effectively infinite Guile — read intentions and rolls vs Guile automatically fail. Effects calculated from Guile treat it as (Guile + Essence).",
  },
  {
    key: "legendary_size",
    name: "Legendary Size",
    dots: 2,
    isTorment: false,
    description:
      "Gain Legendary Size: ignore onslaught from smaller foes, cannot drop below 1i unless 10+ post-soak dmg, decisive cap (Str + 3) + magic, immune to non-magical grapple/knockback by smaller foes.",
  },
  {
    key: "mind_corrupting_puissance",
    name: "Mind-Corrupting Puissance",
    dots: 2,
    isTorment: true,
    description:
      "Torment (Psyche): Inflict a specific mind-warping curse using a chosen (Attribute + Ability) pool; functions like Body-Warping Blight.",
  },
  {
    key: "overwhelming_passion",
    name: "Overwhelming Passion",
    dots: 1,
    isTorment: true,
    description:
      "Torment (Psyche): Make an inspire roll with chosen (Attribute + Ability) pool for a chosen emotion. Affected foes suffer -3 on non-aligned rolls (still lasts until end of next turn even if resisted with WP; no reset needed).",
  },
  {
    key: "paramount_body",
    name: "Paramount Body",
    dots: 1,
    isTorment: false,
    description:
      "While uncrashed, immune to crippling, body-Shaping, poison, disease, and deprivation (ignores ongoing effects). While crashed, halve penalties and add (higher of Essence or 3) to static values / auto-successes.",
  },
  {
    key: "paramount_mind",
    name: "Paramount Mind",
    dots: 1,
    isTorment: false,
    description:
      "While uncrashed, immune to Derangements, Psyche, and mind-Shaping (ignores pre-existing even while crashed). Waive WP cost on first social resistance in the scene. While crashed, +(higher of Essence or 3) vs new effects.",
  },
  {
    key: "perilous_domain",
    name: "Perilous Domain",
    dots: 1,
    isTorment: true,
    description:
      "Torment: Environmental hazard — choose Difficulty 5, Damage 4L/round OR Difficulty 4, Damage 4A/round.",
  },
  {
    key: "pestilent_apotheosis_1",
    name: "Pestilent Apotheosis (Mundane)",
    dots: 1,
    isTorment: true,
    description: "Torment: Spreads a mundane disease of your choice to exposed targets.",
  },
  {
    key: "pestilent_apotheosis_2",
    name: "Pestilent Apotheosis (Magical)",
    dots: 2,
    isTorment: true,
    description: "Torment: Spreads a magical disease of your choice to exposed targets.",
  },
  {
    key: "power_overwhelming",
    name: "Power Overwhelming",
    dots: 1,
    isTorment: false,
    description:
      "Choose an (Attribute + Ability) pool and specialty-scope action. On transform, roll pool + (Essence) bonus dice to gain peripheral motes (may exceed max). Gain +1m at end of rounds where you succeed in that scope (uncrashed).",
  },
  {
    key: "siphoning_attack_1",
    name: "Siphoning Attack (Single)",
    dots: 1,
    isTorment: false,
    description:
      "Choose Essence (steal 1m per 2 decisive dmg, max target Ess, or diff Ess gambit), Health (heal 1 non-agg per 3 decisive dmg, max Ess/3), or Willpower (steal 1 WP per 4 decisive dmg, max Ess/3, or diff 3 gambit).",
  },
  {
    key: "siphoning_attack_2",
    name: "Siphoning Attack (All Three)",
    dots: 2,
    isTorment: false,
    description:
      "May drain Essence, Health, or Willpower (1-dot rules for all three), choosing one to siphon per attack.",
  },
  {
    key: "thousand_armed_titan",
    name: "Thousand-Armed Titan",
    dots: 1,
    isTorment: false,
    description:
      "Close attacks reach short range; foes in short must disengage to leave. +(Essence + Str) non-Charm dice on feats of Strength & +(WP) effective Strength; feats of destruction take a miscellaneous action. Free Area Attack if Legendary Size.",
  },
  {
    key: "toxic_apotheosis_1",
    name: "Toxic Apotheosis (1-Dot Poison)",
    dots: 1,
    isTorment: true,
    description:
      "Torment: Inflicts poison — choose 3i/round, 5 rounds, -2 penalty OR 2i/round, 3 rounds, -3 penalty.",
  },
  {
    key: "toxic_apotheosis_2",
    name: "Toxic Apotheosis (2-Dot Poison)",
    dots: 2,
    isTorment: true,
    description:
      "Torment: Inflicts lethal poison — 1L/minute, Duration 10 minutes, -5 penalty.",
  },
  {
    key: "unquestionable_imperative",
    name: "Unquestionable Imperative",
    dots: 2,
    isTorment: true,
    description:
      "Torment (Psyche): Like Overwhelming Passion, but compels a specific action via persuade or threaten. Trivial targets and First Circle demons automatically succumb.",
  },
];

export function createBlankDevilBody() {
  return {
    name: "",
    casteTrigger: "",
    vibe: "",
    exemption: "",
    usedThisStory: false,
    healthDamage: [],
    powers: [],
    mutations: [],
    notes: "",
  };
}

export function normalizeDevilBody(raw) {
  const base = createBlankDevilBody();
  if (!raw || typeof raw !== "object") return base;
  return {
    name: typeof raw.name === "string" ? raw.name : "",
    casteTrigger: typeof raw.casteTrigger === "string" ? raw.casteTrigger : "",
    vibe: typeof raw.vibe === "string" ? raw.vibe : "",
    exemption: typeof raw.exemption === "string" ? raw.exemption : "",
    usedThisStory: Boolean(raw.usedThisStory),
    healthDamage: Array.isArray(raw.healthDamage) ? raw.healthDamage.map((v) => (["B", "L", "A"].includes(v) ? v : "")) : [],
    powers: Array.isArray(raw.powers)
      ? raw.powers.map((p) => ({
          id: p.id || makeId("dbp"),
          name: p.name || "",
          dots: Math.max(0, Math.min(10, Number(p.dots) || 0)),
          isTorment: Boolean(p.isTorment),
          vector: typeof p.vector === "string" ? p.vector : "",
          pool: typeof p.pool === "string" ? p.pool : "",
          description: typeof p.description === "string" ? p.description : "",
        }))
      : [],
    mutations: Array.isArray(raw.mutations)
      ? raw.mutations.map((m) => ({
          id: m.id || makeId("dbm"),
          name: m.name || "",
          dots: Math.max(0, Math.min(10, Number(m.dots) || 0)),
          description: typeof m.description === "string" ? m.description : "",
        }))
      : [],
    notes: typeof raw.notes === "string" ? raw.notes : "",
  };
}

export function computeDevilBodySummary(character) {
  const db = character?.devilBody || createBlankDevilBody();
  const ess = Math.max(1, Number(character?.essence) || 1);
  const powers = Array.isArray(db.powers) ? db.powers : [];
  const mutations = Array.isArray(db.mutations) ? db.mutations : [];

  const hasExtremeTransformation = powers.some((p) =>
    String(p.name || "").toLowerCase().includes("extreme transformation")
  );
  const powerDotsSpent = powers.reduce(
    (sum, p) => sum + (Number(p.dots) || 0) + (p.isTorment ? getDevilBodyVectorExtraDot(p.vector) : 0),
    0
  );
  const mutationDotsSpent = mutations.reduce((sum, m) => sum + (Number(m.dots) || 0), 0);

  return {
    powerDotsSpent,
    powerDotsMax: 5,
    mutationDotsSpent,
    mutationDotsMax: hasExtremeTransformation ? 11 : 5,
    hasExtremeTransformation,
    zeroHealthCount: ess + 7,
    minusTwoHealthCount: hasExtremeTransformation ? ess + 3 : 0,
  };
}

export const DEFAULT_LIST_PAGE_SIZES = {
  merits: 15,
  specialties: 15,
  intimacies: 10,
};

export function normalizeListPageSizes(raw) {
  const clamp = (v, fallback) => {
    const n = Math.floor(Number(v));
    if (!Number.isFinite(n) || n < 1) return fallback;
    return Math.min(100, n);
  };
  const isV2 = Number(raw?._v) >= 2;
  const meritsRaw = !isV2 && Number(raw?.merits) === 10 ? DEFAULT_LIST_PAGE_SIZES.merits : raw?.merits;
  const specsRaw = !isV2 && Number(raw?.specialties) === 10 ? DEFAULT_LIST_PAGE_SIZES.specialties : raw?.specialties;
  return {
    merits: clamp(meritsRaw, DEFAULT_LIST_PAGE_SIZES.merits),
    specialties: clamp(specsRaw, DEFAULT_LIST_PAGE_SIZES.specialties),
    intimacies: clamp(raw?.intimacies, DEFAULT_LIST_PAGE_SIZES.intimacies),
    _v: 2,
  };
}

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
    schemaVersion: 2,
    updatedAt: new Date().toISOString(),
    name: "New Exalt",
    player: "",
    concept: "",
    portrait: "",
    portraitPosition: "center",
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
    customAbilities: [], // [{ id, name, rating, tag, parent }]
    specialties: [],     // [{ id, ability, name }]
    merits: [],          // [{ id, name, rating, notes, isFavorite, isFree }]
    intimacies: [],      // [{ id, intensity, type, text }]
    npcIntimacies: [],   // [{ id, name, relationship, occupation, location, notes, isFavorite, intimacies: [{ id, intensity, type, text, isFavorite }] }]
    charms: [],          // [{ uid, id, name, group, sourceName, category, cost, type, keywords, duration, mins, prerequisites, page, description, formsOrAlternates, isExcellency }]
    weapons: [],         // [{ id, name, ability, accuracy, damage, defense, overwhelming, tags, isPrimary }]
    armors: [],          // [{ id, name, soak, hardness, mobility, tags, isPrimary }]
    lunarForms: [],            // Lunars: Shapeshifting forms (corebook antagonist-style stat blocks)
    lunarHybridEnabled: false, // Lunars: Toggle for Hybrid Form tracking
    lunarHybridForms: [],      // Lunars: Hybrid Form entries with mutation/merit lists
    resplendentDestinies: [],  // Sidereals: Resplendent Destinies cover identities
    devilBody: createBlankDevilBody(), // Infernals: Devil-Body Apotheosis
    equipmentNotes: "",
    animaPower: "",
    limitTrigger: "",
    appearance: "",
    notes: "",
    backstory: "",
    themePreset: "",    // "" = Auto (match splat), or key in THEME_PRESETS
    themeOverrides: {}, // Optional per-character CSS hex overrides
    sectionOrder: [...DEFAULT_SECTION_ORDER],
    pages: createDefaultPages(),
    activePageId: "page-main",
    listPageSizes: { ...DEFAULT_LIST_PAGE_SIZES, _v: 2 },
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
      activeRangeBand: "short",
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
    customAbilities: Array.isArray(raw.customAbilities)
      ? raw.customAbilities.map((ca) => {
          const name = typeof ca?.name === "string" ? ca.name : "";
          const explicitParent =
            typeof ca?.parent === "string" &&
            (ca.parent === "" || STANDARD_ABILITIES.includes(ca.parent))
              ? ca.parent
              : null;
          return {
            id: ca?.id || makeId("ca"),
            name,
            rating: Math.max(0, Math.min(5, Number(ca?.rating) || 0)),
            tag: ca?.tag === "caste" || ca?.tag === "favored" ? ca.tag : "",
            parent: explicitParent !== null ? explicitParent : inferSubAbilityParent(name),
          };
        })
      : [],
    specialties: Array.isArray(raw.specialties)
      ? raw.specialties.map((s) => ({
          id: s.id || makeId("spec"),
          ability: s.ability || "Melee",
          subAbilityLabel: typeof s.subAbilityLabel === "string" ? s.subAbilityLabel : "",
          name: s.name || "",
          isFavorite: Boolean(s.isFavorite),
        }))
      : [],
    merits: Array.isArray(raw.merits)
      ? raw.merits.map((m) => {
          const isFree = Boolean(m?.isFree);
          const rawVal = m?.rating;
          const parsed = Number(rawVal);
          const hasNum = rawVal !== "" && rawVal !== null && rawVal !== undefined && Number.isFinite(parsed);
          const rating = isFree
            ? hasNum ? Math.max(0, Math.floor(parsed)) : 0
            : Math.max(1, Math.min(5, hasNum ? Math.floor(parsed) : 1));
          return {
            id: m?.id || makeId("merit"),
            name: m?.name || "",
            rating,
            notes: m?.notes || "",
            isFavorite: Boolean(m?.isFavorite),
            isFree,
          };
        })
      : [],
    intimacies: Array.isArray(raw.intimacies)
      ? raw.intimacies.map((it) => ({
          id: it.id || makeId("int"),
          intensity: it.intensity || "Major",
          type: it.type || "Tie",
          text: it.text || "",
          isFavorite: Boolean(it.isFavorite),
        }))
      : [],
    npcIntimacies: Array.isArray(raw.npcIntimacies)
      ? raw.npcIntimacies.map((npc) => ({
          id: npc?.id || makeId("npc"),
          name: typeof npc?.name === "string" ? npc.name : "",
          relationship: typeof npc?.relationship === "string" ? npc.relationship : "",
          occupation: typeof npc?.occupation === "string" ? npc.occupation : "",
          location: typeof npc?.location === "string" ? npc.location : "",
          notes: typeof npc?.notes === "string" ? npc.notes : "",
          isFavorite: Boolean(npc?.isFavorite),
          intimacies: Array.isArray(npc?.intimacies)
            ? npc.intimacies.map((it) => ({
                id: it?.id || makeId("npcint"),
                intensity: it?.intensity || "Major",
                type: it?.type || "Tie",
                text: typeof it?.text === "string" ? it.text : "",
                isFavorite: Boolean(it?.isFavorite),
              }))
            : [],
        }))
      : [],
    weapons: Array.isArray(raw.weapons)
      ? raw.weapons.map((w) => {
          const ability = w.ability || "Melee";
          const ranged = RANGED_WEAPON_ABILITIES.has(ability);
          return {
            id: w.id || makeId("wpn"),
            name: w.name || "",
            ability,
            accuracy: Number(w.accuracy) || 0,
            damage: Number(w.damage) || 0,
            defense: Number(w.defense) || 0,
            overwhelming: Number(w.overwhelming) || 1,
            rangeAcc: ranged
              ? normalizeRangeAcc(w.rangeAcc, ability)
              : w.rangeAcc && typeof w.rangeAcc === "object"
              ? normalizeRangeAcc(w.rangeAcc, ability)
              : null,
            tags: w.tags || "",
            isPrimary: Boolean(w.isPrimary),
          };
        })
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
    lunarForms: Array.isArray(raw.lunarForms)
      ? raw.lunarForms.map((f) => ({
          id: f.id || makeId("form"),
          name: f.name || "",
          category: f.category || "Animal",
          isActive: Boolean(f.isActive),
          essence: Math.max(1, Number(f.essence) || 1),
          willpower: Math.max(0, Number(f.willpower) || 0),
          joinBattle: Math.max(0, Number(f.joinBattle) || 0),
          resolve: Math.max(0, Number(f.resolve) || 0),
          guile: Math.max(0, Number(f.guile) || 0),
          healthLevels: typeof f.healthLevels === "string" ? f.healthLevels : "-0/-1x2/-2x2/-4/Incap.",
          actions: Array.isArray(f.actions)
            ? f.actions.map((ac) => ({
                id: ac.id || makeId("act"),
                name: ac.name || "",
                pool: ac.pool || "",
              }))
            : [],
          attacks: Array.isArray(f.attacks)
            ? f.attacks.map((at) => ({
                id: at.id || makeId("atk"),
                name: at.name || "",
                pool: at.pool || "",
                details: at.details || "",
              }))
            : [],
          combatMovement: typeof f.combatMovement === "string" ? f.combatMovement : String(f.combatMovement ?? "4 dice"),
          evasion: Number(f.evasion) || 0,
          parry: Number(f.parry) || 0,
          soak: Number(f.soak) || 0,
          hardness: Number(f.hardness) || 0,
          specialAttacks: typeof f.specialAttacks === "string" ? f.specialAttacks : "",
          meritsAndNotes: typeof f.meritsAndNotes === "string" ? f.meritsAndNotes : "",
        }))
      : [],
    lunarHybridEnabled: Boolean(raw.lunarHybridEnabled || (Array.isArray(raw.lunarHybridForms) && raw.lunarHybridForms.length > 0 && raw.lunarHybridEnabled !== false)),
    lunarHybridForms: Array.isArray(raw.lunarHybridForms)
      ? raw.lunarHybridForms.map((hf, idx) => ({
          id: hf?.id || makeId("hform"),
          name: typeof hf?.name === "string" ? hf.name : `Hybrid Form${idx > 0 ? ` #${idx + 1}` : ""}`,
          baseConcept: typeof hf?.baseConcept === "string" ? hf.baseConcept : "",
          isActive: Boolean(hf?.isActive),
          notes: typeof hf?.notes === "string" ? hf.notes : "",
          mutations: Array.isArray(hf?.mutations)
            ? hf.mutations.map((m) => {
                const isFree = Boolean(m?.isFree);
                const rawVal = m?.rating;
                const parsed = Number(rawVal);
                const hasNum =
                  rawVal !== "" && rawVal !== null && rawVal !== undefined && Number.isFinite(parsed);
                const rating = isFree
                  ? hasNum
                    ? Math.max(0, Math.floor(parsed))
                    : 0
                  : Math.max(1, Math.min(5, hasNum ? Math.floor(parsed) : 1));
                return {
                  id: m?.id || makeId("hmut"),
                  name: typeof m?.name === "string" ? m.name : "",
                  rating,
                  notes: typeof m?.notes === "string" ? m.notes : "",
                  isFree,
                };
              })
            : [],
        }))
      : [],
    resplendentDestinies: Array.isArray(raw.resplendentDestinies)
      ? raw.resplendentDestinies.map((d) => ({
          id: d.id || makeId("dest"),
          name: d.name || "",
          constellation: d.constellation || "",
          status: DESTINY_STATUSES.includes(d.status) ? d.status : "Intact",
          isActive: Boolean(d.isActive),
          trappings: typeof d.trappings === "string" ? d.trappings : "",
          notes: typeof d.notes === "string" ? d.notes : "",
        }))
      : [],
    devilBody: normalizeDevilBody(raw.devilBody),
    equipmentNotes: typeof raw.equipmentNotes === "string" ? raw.equipmentNotes : "",
    animaPower: typeof raw.animaPower === "string" ? raw.animaPower : "",
    limitTrigger: typeof raw.limitTrigger === "string" ? raw.limitTrigger : "",
    appearance: typeof raw.appearance === "string" ? raw.appearance : "",
    backstory: typeof raw.backstory === "string" ? raw.backstory : "",
    portrait:
      typeof raw.portrait === "string" && raw.portrait.startsWith("data:image/")
        ? raw.portrait
        : "",
    portraitPosition: ["top", "center", "bottom"].includes(raw.portraitPosition)
      ? raw.portraitPosition
      : "center",
    themePreset: typeof raw.themePreset === "string" && Object.prototype.hasOwnProperty.call(THEME_PRESETS, raw.themePreset) ? raw.themePreset : "",
    themeOverrides: raw.themeOverrides && typeof raw.themeOverrides === "object" ? { ...raw.themeOverrides } : {},
    sectionOrder: normalizeSectionOrder(raw.sectionOrder),
    pages: normalizeNotebookPages(raw.pages, raw.sectionOrder),
    activePageId: "",
    listPageSizes: normalizeListPageSizes(raw.listPageSizes),
    xpLog: Array.isArray(raw.xpLog) ? raw.xpLog : [],
    charms: Array.isArray(raw.charms)
      ? raw.charms.map((ch) => ({
          ...ch,
          isFavorite: Boolean(ch.isFavorite),
          isFree: Boolean(ch.isFree),
          formsOrAlternates: Array.isArray(ch.formsOrAlternates) ? ch.formsOrAlternates : [],
          purchasedAlternates: Array.isArray(ch.purchasedAlternates)
            ? ch.purchasedAlternates.map((alt) => ({
                ...alt,
                isFree: Boolean(alt?.isFree),
              }))
            : [],
        }))
      : [],
    combat: { ...base.combat, ...(raw.combat || {}) },
  };
  if (!merged.id) merged.id = makeId("char");
  // One-time migration for pre-v2 characters: place npcIntimacies right after intimacies (if not already present)
  if (Number(raw?.schemaVersion || 1) < 2) {
    const hasNpcSec = merged.pages.some((p) => p.sections.includes("npcIntimacies"));
    if (!hasNpcSec && merged.pages.length > 0) {
      const targetPage =
        merged.pages.find((p) => p.sections.includes("intimacies")) || merged.pages[0];
      const intIdx = targetPage.sections.indexOf("intimacies");
      if (intIdx >= 0) targetPage.sections.splice(intIdx + 1, 0, "npcIntimacies");
      else targetPage.sections.push("npcIntimacies");
    }
    merged.schemaVersion = 2;
  }
  const rawActiveId = typeof raw.activePageId === "string" ? raw.activePageId : "";
  merged.activePageId = merged.pages.some((p) => p.id === rawActiveId)
    ? rawActiveId
    : merged.pages[0].id;
  return merged;
}

/**
 * Infers a parent Standard Ability (e.g., "Martial Arts" or "Craft") from a Sub-Ability name
 * for legacy/imported characters or while typing a new Sub-Ability.
 */
export function inferSubAbilityParent(rawName) {
  const norm = normalizeTraitText(rawName);
  if (!norm) return "";
  const stdByLower = Object.fromEntries(STANDARD_ABILITIES.map((ab) => [ab.toLowerCase(), ab]));
  const parsed = parseAbilityName(norm);
  if (parsed.parentPrefix) {
    const matched = stdByLower[parsed.parentPrefix.toLowerCase()];
    if (matched) return matched;
  }
  if (/\bstyle\b/.test(norm) || /\b(martial arts?|sidereal ma|sma)\b/.test(norm)) {
    return "Martial Arts";
  }
  if (/\bcraft\b/.test(norm)) {
    return "Craft";
  }
  return "";
}

/**
 * Resolves a custom Sub-Ability's linked parent Standard Ability (or "" if Standalone).
 */
export function getSubAbilityParent(ca) {
  if (!ca) return "";
  if (typeof ca.parent === "string") {
    return STANDARD_ABILITIES.includes(ca.parent) ? ca.parent : "";
  }
  return inferSubAbilityParent(ca.name || "");
}

/**
 * Resolves effective Caste/Favored tags (including inheritance) and deduplicated
 * Caste/Favored slot counts across Standard Abilities and Custom Sub-Abilities.
 *
 * Rules:
 * - Standard Ability P and all Sub-Abilities linked to parent P share one Caste/Favored slot.
 * - When Brawl is Caste or Favored, Martial Arts and all Martial Arts Sub-Abilities inherit
 *   that status and share Brawl's single Caste/Favored slot (never double-counted).
 * - If a shared family contains both Caste and Favored marks, Caste takes precedence.
 */
export function computeAbilityTagState(character, splatData) {
  const info = splatData?.exaltTypeInfo || {};
  const isAttrSplat = info.charmType === "attribute";
  const abTags = character?.abilityTags || {};
  const customAbilities = character?.customAbilities || [];

  const standardEffective = {};
  const customEffective = {};

  if (isAttrSplat) {
    let casteCount = 0;
    let favoredCount = 0;
    for (const tag of Object.values(character?.attributeTags || {})) {
      if (tag === "caste") casteCount++;
      else if (tag === "favored") favoredCount++;
    }
    for (const ab of STANDARD_ABILITIES) {
      standardEffective[ab] = {
        tag: "",
        ownTag: "",
        isSupernalCaste: false,
        supernalLabel: "",
        inheritedFrom: "",
      };
    }
    for (const ca of customAbilities) {
      customEffective[ca.id] = {
        tag: "",
        ownTag: "",
        inheritedFrom: "",
        parent: getSubAbilityParent(ca),
      };
    }
    return { isAttrSplat, casteCount, favoredCount, standardEffective, customEffective };
  }

  const pickHigherTag = (a, b) => {
    if (a === "caste" || b === "caste") return "caste";
    if (a === "favored" || b === "favored") return "favored";
    return "";
  };

  const normTag = (t) => (t === "caste" || t === "favored" ? t : "");

  // Selected Supernal / Apocalyptic / Primordial / etc. Ability is automatically a Caste Ability
  const supernalAb =
    Boolean(info.supernalType) && STANDARD_ABILITIES.includes(character?.supernalAbility)
      ? character.supernalAbility
      : "";
  const supernalLabel = info.supernalLabel || "Supernal Ability";
  const getStdDirectTag = (ab) => (ab === supernalAb ? "caste" : normTag(abTags[ab]));

  const brawlOwnTag = getStdDirectTag("Brawl");

  // When Brawl is Caste/Favored, Martial Arts (and its Sub-Abilities) share Brawl's slot.
  const getSlotKey = (stdAbility) => {
    if (brawlOwnTag && stdAbility === "Martial Arts") return "std:Brawl";
    return `std:${stdAbility}`;
  };

  const familySlots = new Map(); // slotKey -> "caste" | "favored"
  const addSlotTag = (key, tag) => {
    if (!tag) return;
    familySlots.set(key, pickHigherTag(familySlots.get(key) || "", tag));
  };

  const parentGroupTag = new Map(); // stdAbility -> highest explicit/auto tag on stdAbility or its children
  for (const ab of STANDARD_ABILITIES) {
    const direct = getStdDirectTag(ab);
    if (direct) {
      addSlotTag(getSlotKey(ab), direct);
      parentGroupTag.set(ab, pickHigherTag(parentGroupTag.get(ab) || "", direct));
    }
  }

  for (const ca of customAbilities) {
    const own = normTag(ca.tag);
    const parent = getSubAbilityParent(ca);
    if (own) {
      if (parent) {
        addSlotTag(getSlotKey(parent), own);
        parentGroupTag.set(parent, pickHigherTag(parentGroupTag.get(parent) || "", own));
      } else {
        addSlotTag(`custom:${ca.id}`, own);
      }
    }
  }

  let casteCount = 0;
  let favoredCount = 0;
  for (const tag of familySlots.values()) {
    if (tag === "caste") casteCount++;
    else if (tag === "favored") favoredCount++;
  }

  for (const ab of STANDARD_ABILITIES) {
    const ownTag = normTag(abTags[ab]);
    const isSupernalCaste = ab === supernalAb;
    let effectiveTag = isSupernalCaste ? "caste" : ownTag;
    let inheritedFrom = "";

    if (!isSupernalCaste) {
      if (ab === "Martial Arts") {
        if (brawlOwnTag) {
          const merged = pickHigherTag(effectiveTag, brawlOwnTag);
          if (!ownTag || (brawlOwnTag === "caste" && ownTag !== "caste")) {
            effectiveTag = merged;
            inheritedFrom = "Brawl";
          }
        }
        const maGroup = parentGroupTag.get("Martial Arts") || "";
        if (maGroup) {
          const merged = pickHigherTag(effectiveTag, maGroup);
          if (merged !== effectiveTag) {
            effectiveTag = merged;
            if (!inheritedFrom) inheritedFrom = "Martial Arts Sub-Ability";
          }
        }
      } else {
        const childTag = parentGroupTag.get(ab) || "";
        if (childTag) {
          const merged = pickHigherTag(effectiveTag, childTag);
          if (merged !== effectiveTag) {
            effectiveTag = merged;
            inheritedFrom = `${ab} Sub-Ability`;
          }
        }
      }
    }

    standardEffective[ab] = {
      tag: effectiveTag,
      ownTag,
      isSupernalCaste,
      supernalLabel: isSupernalCaste ? supernalLabel : "",
      inheritedFrom,
    };
  }

  for (const ca of customAbilities) {
    const ownTag = normTag(ca.tag);
    const parent = getSubAbilityParent(ca);
    let effectiveTag = ownTag;
    let inheritedFrom = "";

    if (parent) {
      const parentOwn = getStdDirectTag(parent);
      const parentGroup = parentGroupTag.get(parent) || "";

      if (parent === "Martial Arts" && brawlOwnTag) {
        const merged = pickHigherTag(effectiveTag, brawlOwnTag);
        if (!ownTag || (brawlOwnTag === "caste" && ownTag !== "caste")) {
          effectiveTag = merged;
          inheritedFrom = "Brawl";
        }
      }

      if (parentOwn) {
        const merged = pickHigherTag(effectiveTag, parentOwn);
        if (!ownTag && !inheritedFrom) {
          effectiveTag = merged;
          inheritedFrom = parent;
        } else if (parentOwn === "caste" && effectiveTag !== "caste") {
          effectiveTag = "caste";
          inheritedFrom = parent;
        }
      } else if (parentGroup) {
        if (!ownTag && !inheritedFrom) {
          effectiveTag = parentGroup;
          inheritedFrom = parent;
        } else if (parentGroup === "caste" && effectiveTag !== "caste") {
          effectiveTag = "caste";
          inheritedFrom = parent;
        }
      }
    }

    customEffective[ca.id] = { tag: effectiveTag, ownTag, inheritedFrom, parent };
  }

  return { isAttrSplat, casteCount, favoredCount, standardEffective, customEffective };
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
  const tagState = computeAbilityTagState(character, splatData);
  const { isAttrSplat, casteCount, favoredCount, standardEffective, customEffective } = tagState;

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

  // 2. Abilities dots:
  // Dots 1–3 count toward normal Ability points; dots 4–5 can ONLY be purchased with Bonus Points.
  let baseAbilityDots = 0;
  let favBaseDots = 0;
  let nonFavBaseDots = 0;
  let aboveThreeDots = 0;
  let favAboveThreeDots = 0;
  let nonFavAboveThreeDots = 0;

  const tallyAbility = (rawRating, isFavored) => {
    const rating = Math.max(0, Number(rawRating) || 0);
    const base = Math.min(rating, 3);
    const above = Math.max(0, rating - 3);
    baseAbilityDots += base;
    aboveThreeDots += above;
    if (isFavored) {
      favBaseDots += base;
      favAboveThreeDots += above;
    } else {
      nonFavBaseDots += base;
      nonFavAboveThreeDots += above;
    }
  };

  for (const [ab, val] of Object.entries(character.abilities || {})) {
    const effTag = standardEffective[ab]?.tag || "";
    tallyAbility(val, effTag === "caste" || effTag === "favored");
  }
  for (const ca of character.customAbilities || []) {
    const effTag = customEffective[ca.id]?.tag || "";
    tallyAbility(ca.rating, effTag === "caste" || effTag === "favored");
  }

  const totalAbilityDots = baseAbilityDots + aboveThreeDots;
  const abilityTarget = pts.abilities ?? 28;

  // 3. Merits & Specialties (free merits do not count against chargen merit dots or BP)
  const meritDots = (character.merits || []).reduce(
    (s, m) => s + (m.isFree ? 0 : Math.max(0, Number(m.rating) || 0)),
    0
  );
  const freeMeritCount = (character.merits || []).filter((m) => Boolean(m.isFree)).length;
  const specialtyCount = (character.specialties || []).length;

  // 4. Charms, Excellencies, and Purchased Sub-Charms (free charms/sub-charms do not count against chargen picks or BP)
  let charmCount = 0;
  let freeCharmCount = 0;
  let excellencyCount = 0;
  for (const c of character.charms || []) {
    if (c.isExcellency || (c.keywords || []).includes("Excellency")) {
      if (c.isFree) freeCharmCount++;
      else excellencyCount++;
    } else {
      if (c.isFree) freeCharmCount++;
      else charmCount++;
    }
    for (const alt of c.purchasedAlternates || []) {
      if (alt?.isFree) freeCharmCount++;
      else charmCount++;
    }
  }

  // 5. Estimated Bonus Point (BP) spend & overflow
  const bpPriSec = bpCosts.primaryOrSecondaryAttribute ?? 4;
  const bpTer = bpCosts.tertiaryAttribute ?? 3;
  const bpAttr =
    attrBreakdown[0].over * bpPriSec +
    attrBreakdown[1].over * bpPriSec +
    attrBreakdown[2].over * bpTer;

  const favAbilBpCost = bpCosts.favoredAbility ?? 1;
  const nonFavAbilBpCost = bpCosts.nonFavoredAbility ?? 2;

  // Dots 4 and 5 ALWAYS cost Bonus Points (never normal Ability points)
  const bpAbilAboveThree =
    favAboveThreeDots * favAbilBpCost + nonFavAboveThreeDots * nonFavAbilBpCost;

  // If base dots (1–3) exceed the normal Ability pool, charge overflow at cheapest available BP rate
  const overflowBaseDots = Math.max(0, baseAbilityDots - abilityTarget);
  let bpAbilOverflow = 0;
  if (overflowBaseDots > 0) {
    if (favAbilBpCost <= nonFavAbilBpCost) {
      const favOverflow = Math.min(overflowBaseDots, favBaseDots);
      const nonFavOverflow = overflowBaseDots - favOverflow;
      bpAbilOverflow = favOverflow * favAbilBpCost + nonFavOverflow * nonFavAbilBpCost;
    } else {
      const nonFavOverflow = Math.min(overflowBaseDots, nonFavBaseDots);
      const favOverflow = overflowBaseDots - nonFavOverflow;
      bpAbilOverflow = nonFavOverflow * nonFavAbilBpCost + favOverflow * favAbilBpCost;
    }
  }

  const bpAbil = bpAbilAboveThree + bpAbilOverflow;
  const bpMerits = Math.max(0, meritDots - (pts.merits ?? 10)) * (bpCosts.merits ?? 1);
  const bpSpecs = Math.max(0, specialtyCount - (pts.specialties ?? 4)) * (bpCosts.specialties ?? 1);
  const bpCharms = Math.max(0, charmCount - (pts.charms ?? 15)) * (bpCosts.favoredCharm ?? 4);
  const bpWillpower = Math.max(0, (character.willpower || 5) - 5) * (bpCosts.willpower ?? 2);

  const estimatedBP = bpAttr + bpAbil + bpMerits + bpSpecs + bpCharms + bpWillpower;

  return {
    presetName: preset.name,
    isAttrSplat,
    attributes: attrBreakdown,
    abilities: {
      spent: baseAbilityDots,
      target: abilityTarget,
      aboveThreeDots,
      totalDots: totalAbilityDots,
      bpCost: bpAbil,
    },
    caste: { spent: casteCount, target: pts.caste ?? 5 },
    favored: { spent: favoredCount, target: pts.favored ?? 5 },
    merits: { spent: meritDots, target: pts.merits ?? 10, freeCount: freeMeritCount },
    specialties: { spent: specialtyCount, target: pts.specialties ?? 4 },
    charms: { spent: charmCount, target: pts.charms ?? 15, freeCount: freeCharmCount },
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

const ELEMENT_TOKENS = new Set(["air", "earth", "fire", "water", "wood"]);
const PARENT_PREFIX_PATTERN =
  "sidereal martial arts|sidereal martial art|sidereal ma|martial arts|martial art|sma|ma|" +
  "craft|lore|performance|occult|presence|socialize|brawl|melee|athletics|medicine|" +
  "survival|investigation|bureaucracy|war|sail|ride|linguistics";

function normalizeTraitText(str) {
  return String(str || "")
    .toLowerCase()
    .replace(/[\u2018\u2019\u02bc]/g, "'")
    .replace(/[\u2010-\u2015]/g, "-")
    .replace(/\bsepulchur\b/g, "sepulcher")
    .replace(/\bdefence\b/g, "defense")
    .replace(/\boffence\b/g, "offense")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeParentPrefix(rawPrefix) {
  const p = String(rawPrefix || "").replace(/[-_]/g, " ").replace(/\s+/g, " ").trim();
  if (/^(martial arts|martial art|ma|sma|sidereal martial arts|sidereal martial art|sidereal ma)$/.test(p)) {
    return "martial arts";
  }
  return p;
}

function parseAbilityName(rawName) {
  const norm = normalizeTraitText(rawName);
  if (!norm) return { full: "", core: "", tokens: [], parentPrefix: "", raw: "" };

  let working = norm;
  let parentPrefix = "";

  const parenMatch = working.match(/^([a-z\s\-]+?)\s*\(([^)]+)\)\s*$/);
  let sepMatch = null;
  if (!parenMatch) {
    sepMatch = working.match(new RegExp(`^(${PARENT_PREFIX_PATTERN})(?:\\s*:\\s*|\\s+-\\s+)(.+)$`, "i"));
  }
  if (!parenMatch && !sepMatch) {
    sepMatch = working.match(/^(sidereal martial arts?|sidereal ma|martial arts?|sma|ma)\s+(.+)$/i);
  }

  if (parenMatch) {
    const outer = parenMatch[1].trim();
    const inner = parenMatch[2].trim();
    const outerNorm = normalizeParentPrefix(outer);
    const innerNorm = normalizeParentPrefix(inner);
    if (innerNorm === "martial arts" && outerNorm !== "martial arts") {
      // Handle reversed form like "Devil-Prince Sword (Martial Arts)"
      parentPrefix = "martial arts";
      working = outer;
    } else {
      parentPrefix = outerNorm;
      working = inner;
    }
  } else if (sepMatch) {
    parentPrefix = normalizeParentPrefix(sepMatch[1]);
    working = sepMatch[2].trim();
  }

  const cleanWords = (w) =>
    w
      .replace(/['"`.,:;!?()\[\]]/g, "")
      .replace(/[-_]/g, " ");

  const stripped = cleanWords(working)
    .replace(/\bstyle\b/g, " ")
    .replace(/\bmartial arts?\b/g, " ")
    .replace(/\bsidereal\b/g, " ")
    .replace(/\bma\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  const fallback = cleanWords(working).replace(/\s+/g, " ").trim();
  const effective = stripped || fallback;

  const full = norm.replace(/[^a-z0-9]+/g, "");
  const core = effective.replace(/[^a-z0-9]+/g, "");
  const tokens = effective ? effective.split(" ").filter(Boolean) : [];

  return { full, core, tokens, parentPrefix, raw: norm };
}

function singularizeToken(tok) {
  return tok.length >= 4 && tok.endsWith("s") && !tok.endsWith("ss") ? tok.slice(0, -1) : tok;
}

function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const curr = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    prev = curr;
  }
  return prev[b.length];
}

function hasConflictingElements(tokensA, tokensB) {
  const elemsA = tokensA.filter((t) => ELEMENT_TOKENS.has(t));
  const elemsB = tokensB.filter((t) => ELEMENT_TOKENS.has(t));
  if (!elemsA.length || !elemsB.length) return false;
  return !elemsA.some((e) => elemsB.includes(e));
}

function tokenSimilar(a, b) {
  if (a === b || singularizeToken(a) === singularizeToken(b)) return true;
  const maxLen = Math.max(a.length, b.length);
  if (maxLen <= 4) return false;
  const dist = levenshtein(a, b);
  return maxLen <= 7 ? dist <= 1 : dist <= 2;
}

/**
 * Scores how closely a custom Sub-Ability name matches a Charm's group/trait requirement.
 * Returns 0 if unrelated, or a positive specificity score (higher = closer match).
 */
function scoreSubAbilityMatch(subName, targetGroup, isMartialArt = false) {
  if (!subName || !subName.trim() || !targetGroup || !targetGroup.trim()) return 0;

  const sub = parseAbilityName(subName);
  const tgt = parseAbilityName(targetGroup);
  if (!sub.full || !tgt.full) return 0;

  // 1. Exact full compact match (e.g., "Devil-Prince Sword" === "Devil-Prince Sword")
  if (sub.full === tgt.full) return 100;

  // Guard mismatched parent prefixes (e.g., "Craft (Snake)" must not match "Snake Style")
  if (sub.parentPrefix) {
    if (isMartialArt && sub.parentPrefix !== "martial arts") return 0;
    if (tgt.parentPrefix && sub.parentPrefix !== tgt.parentPrefix) return 0;
  }
  if (tgt.parentPrefix && sub.parentPrefix && tgt.parentPrefix !== sub.parentPrefix) return 0;

  // 2. Exact core match (handles "Style", "Martial Arts (...)", "MA: ...", hyphens, apostrophes, spelling)
  if (sub.core && tgt.core && sub.core === tgt.core) return 95;

  // 3. Singular/plural core token match (e.g., "Ebon Shadows" vs "Ebon Shadow Style")
  if (
    sub.tokens.length > 0 &&
    sub.tokens.length === tgt.tokens.length &&
    sub.tokens.every((t, idx) => singularizeToken(t) === singularizeToken(tgt.tokens[idx]))
  ) {
    return 90;
  }

  // Reject conflicting element styles (e.g., "Air Dragon" must not match "Fire Dragon")
  if (hasConflictingElements(sub.tokens, tgt.tokens)) return 0;

  // 4. Token-prefix match for shortened multi-word names (e.g., "Single Point" -> "Single Point Shining Into the Void")
  const [shorter, longer] =
    sub.tokens.length <= tgt.tokens.length ? [sub.tokens, tgt.tokens] : [tgt.tokens, sub.tokens];
  if (shorter.length >= 2 && shorter.every((t, idx) => tokenSimilar(t, longer[idx]))) {
    return 80;
  }

  // 5. Strict whole-string typo tolerance (e.g., "Devil-Prnce Sword" -> "Devil-Prince Sword")
  const maxLen = Math.max(sub.core.length, tgt.core.length);
  if (maxLen >= 7 && sub.core.length >= 5 && tgt.core.length >= 5) {
    const dist = levenshtein(sub.core, tgt.core);
    if (1 - dist / maxLen >= 0.86) return 70;
  }

  return 0;
}

/**
 * Finds the best-matching custom Sub-Ability for a Charm's trait requirement.
 * Returns { item, score } or null.
 */
export function findMatchingSubAbility(targetGroup, customAbilities, isMartialArt = false) {
  let best = null;
  for (const ca of customAbilities || []) {
    if (!ca || !ca.name || !ca.name.trim()) continue;
    const linkedParent = getSubAbilityParent(ca);
    if (isMartialArt && linkedParent && linkedParent !== "Martial Arts") continue;
    const score = scoreSubAbilityMatch(ca.name, targetGroup, isMartialArt);
    if (score <= 0) continue;
    const rating = Number(ca.rating) || 0;
    if (
      !best ||
      score > best.score ||
      (score === best.score && rating > (Number(best.item.rating) || 0))
    ) {
      best = { item: ca, score };
    }
  }
  return best;
}

/**
 * Finds the highest-rated Sub-Ability belonging to a standard parent Ability
 * (e.g., "Craft (Weaponsmithing)" or "Craft: Air" for "Craft").
 */
function findParentSubAbilityMatch(parentAbility, customAbilities) {
  const targetNorm = normalizeParentPrefix(normalizeTraitText(parentAbility));
  const targetFull = targetNorm.replace(/[^a-z0-9]+/g, "");
  let best = null;
  for (const ca of customAbilities || []) {
    if (!ca || !ca.name || !ca.name.trim()) continue;
    const linkedParent = getSubAbilityParent(ca);
    const linkedMatch =
      linkedParent && normalizeParentPrefix(normalizeTraitText(linkedParent)) === targetNorm;
    const parsed = parseAbilityName(ca.name);
    const exactMatch = parsed.raw === targetNorm || parsed.full === targetFull;
    const childMatch = parsed.parentPrefix === targetNorm;
    if (!linkedMatch && !exactMatch && !childMatch) continue;
    const rating = Number(ca.rating) || 0;
    if (!best || rating > (Number(best.item.rating) || 0)) {
      best = { item: ca, score: exactMatch ? 100 : linkedMatch ? 90 : 85 };
    }
  }
  return best;
}

/**
 * Soft check for whether the character meets a Charm/Spell/Evocation's minimums.
 * Never blocks adding—just returns { met: boolean, isSupernal: boolean, matchedAbility: string|null, reason: string }.
 */
export function checkCharmMinimums(entry, character, splatData) {
  const essMin = entry.mins?.essence;
  const traitMin = entry.mins?.trait;
  const group = entry.group || "";
  const info = splatData?.exaltTypeInfo || {};

  // Check Supernal / Apocalyptic / Primordial Ability override
  // Does not apply to Sidereal Martial Arts, Sorcery/Necromancy spell packs, or Artifact Evocations.
  const category = entry.category || "";
  const isExcludedFromOverride =
    category === "sma" || category === "spellPack" || category === "artifact";

  const supernalLower = (character.supernalAbility || "").trim().toLowerCase();
  const groupLower = group.trim().toLowerCase();
  const parsedGroup = parseAbilityName(group);
  const sourceLower = (entry.sourceName || "").toLowerCase();
  const isLegacyMaEntry =
    (!category || category === "custom") &&
    sourceLower.includes("martial art") &&
    !sourceLower.includes("sidereal");

  let isSupernal = false;
  if (!isExcludedFromOverride && Boolean(info.supernalType) && supernalLower) {
    if (groupLower === supernalLower) {
      isSupernal = true;
    } else if (supernalLower === "martial arts" && (category === "martialArt" || isLegacyMaEntry)) {
      // Martial Arts style charms store the style name in `group`, not "Martial Arts"
      isSupernal = true;
    } else if (parsedGroup.parentPrefix && parsedGroup.parentPrefix.toLowerCase() === supernalLower) {
      isSupernal = true;
    } else if (supernalLower === "martial arts" && (!category || category === "custom")) {
      const subMatch = findMatchingSubAbility(group, character.customAbilities, true);
      if (subMatch && getSubAbilityParent(subMatch.item) === "Martial Arts") {
        isSupernal = true;
      }
    }
  }

  const effectiveEssence = isSupernal ? 5 : Number(character.essence) || 1;

  const missing = [];
  if (essMin && effectiveEssence < essMin) {
    missing.push(`Ess ${essMin}`);
  }

  let matchedAbility = null;
  if (traitMin && traitMin > 0) {
    let charRating = null;
    const isMartialArt = category === "martialArt" || category === "sma" || isLegacyMaEntry;

    if (Object.prototype.hasOwnProperty.call(character.attributes || {}, group)) {
      charRating = Number(character.attributes[group]) || 0;
    } else if (Object.prototype.hasOwnProperty.call(character.abilities || {}, group)) {
      charRating = Number(character.abilities[group]) || 0;
      const subMatch = findParentSubAbilityMatch(group, character.customAbilities);
      if (subMatch && (Number(subMatch.item.rating) || 0) > charRating) {
        charRating = Number(subMatch.item.rating) || 0;
        matchedAbility = subMatch.item.name.trim();
      }
    } else {
      const subMatch = findMatchingSubAbility(group, character.customAbilities, isMartialArt);
      if (subMatch) {
        charRating = Number(subMatch.item.rating) || 0;
        matchedAbility = subMatch.item.name.trim();
      } else if (isMartialArt) {
        charRating = Number(character.abilities?.["Martial Arts"]) || 0;
        if (charRating > 0) matchedAbility = "Martial Arts";
      }
    }

    if (charRating !== null && charRating < traitMin) {
      missing.push(`${group} ${traitMin}`);
    }
  }

  const supernalShort =
    (info.supernalLabel || "Supernal").replace(/\s+Ability$/i, "").trim() || "Supernal";

  return {
    met: missing.length === 0,
    isSupernal,
    matchedAbility,
    reason: missing.length
      ? `Needs ${missing.join(", ")}`
      : isSupernal
      ? supernalShort
      : "Meets Mins",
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
  const abRatings = character?.abilities || {};
  const { standardEffective, customEffective } = computeAbilityTagState(character, splatData);

  // 1. Caste or Favored Abilities (including Brawl -> Martial Arts & Parent -> Sub-Ability inheritance) with 1+ dot
  for (const [ab, eff] of Object.entries(standardEffective)) {
    if ((eff.tag === "caste" || eff.tag === "favored") && (Number(abRatings[ab]) || 0) >= 1) {
      granted.add(ab);
    }
  }
  for (const ca of character?.customAbilities || []) {
    const eff = customEffective[ca.id];
    if (eff && (eff.tag === "caste" || eff.tag === "favored") && (Number(ca.rating) || 0) >= 1 && ca.name?.trim()) {
      granted.add(ca.name.trim());
    }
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


/* =========================================================
   Dynamic Splat Themes & Per-Character Color Overrides
   ========================================================= */

export const THEME_FIELDS = [
  { key: "gold", label: "Primary Accent" },
  { key: "goldDim", label: "Secondary / Dim Accent" },
  { key: "accentBlue", label: "Tertiary Accent" },
  { key: "bg", label: "Page Background" },
  { key: "bgElev", label: "Header / Elevated BG" },
  { key: "bgCard", label: "Card Surface" },
  { key: "border", label: "Border" },
  { key: "text", label: "Main Text" },
  { key: "textMuted", label: "Muted Text" },
];

export const DEFAULT_THEME = {
  bg: "#0f1116",
  bgElev: "#171a22",
  bgCard: "#1d212b",
  bgHover: "#262b38",
  border: "#2e3444",
  borderAccent: "#7a5f28",
  text: "#e8eaef",
  textMuted: "#9aa3b5",
  gold: "#e0b354",
  goldDim: "#b58c38",
  goldContrast: "#141414",
  accentBlue: "#5fa8e8",
};

export const DRAGON_BLOODED_ASPECT_ACCENTS = {
  fire: { gold: "#e0533c", goldDim: "#a33322", borderAccent: "#b53f2c", goldContrast: "#1f0805", accentBlue: "#f29c46" },
  water: { gold: "#4da3e0", goldDim: "#2d6f9e", borderAccent: "#367fb3", goldContrast: "#06141f", accentBlue: "#7fd1e8" },
  earth: { gold: "#c9a259", goldDim: "#917034", borderAccent: "#9e7c3d", goldContrast: "#1c1406", accentBlue: "#d9c391" },
  air: { gold: "#85c7e8", goldDim: "#528ead", borderAccent: "#62a3c4", goldContrast: "#07171f", accentBlue: "#d6eefc" },
  wood: { gold: "#63b868", goldDim: "#3e8543", borderAccent: "#4c9951", goldContrast: "#081a09", accentBlue: "#a3d977" },
};

const DB_BASE_THEME = {
  bg: "#17120e",
  bgElev: "#211a14",
  bgCard: "#2b221a",
  bgHover: "#382c22",
  border: "#4f3f31",
  borderAccent: "#8f6f4f",
  text: "#f2ece4",
  textMuted: "#b8a99a",
  gold: "#c49a6c",
  goldDim: "#8f6f4f",
  goldContrast: "#1c130a",
  accentBlue: "#7da87b",
};

export const THEME_PRESETS = {
  solar: {
    label: "Solar (Gold & White)",
    group: "splat",
    bg: "#171612",
    bgElev: "#211f18",
    bgCard: "#29261d",
    bgHover: "#353125",
    border: "#4d4530",
    borderAccent: "#c99c35",
    text: "#fffdf5",
    textMuted: "#d4cbb0",
    gold: "#f2c14e",
    goldDim: "#c99c35",
    goldContrast: "#1a1406",
    accentBlue: "#f7e7b4",
  },
  lunar: {
    label: "Lunar (Silver & Black)",
    group: "splat",
    bg: "#08090c",
    bgElev: "#101218",
    bgCard: "#161922",
    bgHover: "#202533",
    border: "#343b4d",
    borderAccent: "#8f9bb3",
    text: "#f0f3f9",
    textMuted: "#9aa5b8",
    gold: "#c8d2e3",
    goldDim: "#8f9bb3",
    goldContrast: "#0b0e14",
    accentBlue: "#7ea8d9",
  },
  infernal: {
    label: "Infernal (Green & Dark Red)",
    group: "splat",
    bg: "#0d0607",
    bgElev: "#180b0d",
    bgCard: "#210f12",
    bgHover: "#2e161a",
    border: "#4f1e24",
    borderAccent: "#38a852",
    text: "#f2ebe9",
    textMuted: "#b89c9e",
    gold: "#39d353",
    goldDim: "#218c38",
    goldContrast: "#07170a",
    accentBlue: "#b8323c",
  },
  abyssal: {
    label: "Abyssal (Purple & Black)",
    group: "splat",
    bg: "#07050a",
    bgElev: "#100b17",
    bgCard: "#171021",
    bgHover: "#231933",
    border: "#3a2952",
    borderAccent: "#7d4bc4",
    text: "#efeaf7",
    textMuted: "#a898c0",
    gold: "#a66bff",
    goldDim: "#7340ba",
    goldContrast: "#12081f",
    accentBlue: "#c996ff",
  },
  liminal: {
    label: "Liminal (Sickly Green & Bruise)",
    group: "splat",
    bg: "#120e17",
    bgElev: "#1b1422",
    bgCard: "#241b2c",
    bgHover: "#30253b",
    border: "#4a3859",
    borderAccent: "#788f46",
    text: "#e9ebe3",
    textMuted: "#a69eb0",
    gold: "#9ab84f",
    goldDim: "#6c8532",
    goldContrast: "#121707",
    accentBlue: "#8f629e",
  },
  sidereal: {
    label: "Sidereal (Purple & Gold)",
    group: "splat",
    bg: "#120d1c",
    bgElev: "#1b132b",
    bgCard: "#241938",
    bgHover: "#31234a",
    border: "#48356b",
    borderAccent: "#b89030",
    text: "#f4effa",
    textMuted: "#b6a6cc",
    gold: "#e6be5a",
    goldDim: "#b89030",
    goldContrast: "#1a1305",
    accentBlue: "#b388ff",
  },
  dragonblooded: {
    label: "Dragon-Blooded (Earth + Aspect)",
    group: "splat",
    ...DB_BASE_THEME,
  },
  "dragonblooded-fire": {
    label: "Dragon-Blooded (Fire Aspect)",
    group: "splat",
    ...DB_BASE_THEME,
    ...DRAGON_BLOODED_ASPECT_ACCENTS.fire,
  },
  "dragonblooded-water": {
    label: "Dragon-Blooded (Water Aspect)",
    group: "splat",
    ...DB_BASE_THEME,
    ...DRAGON_BLOODED_ASPECT_ACCENTS.water,
  },
  "dragonblooded-earth": {
    label: "Dragon-Blooded (Earth Aspect)",
    group: "splat",
    ...DB_BASE_THEME,
    ...DRAGON_BLOODED_ASPECT_ACCENTS.earth,
  },
  "dragonblooded-air": {
    label: "Dragon-Blooded (Air Aspect)",
    group: "splat",
    ...DB_BASE_THEME,
    ...DRAGON_BLOODED_ASPECT_ACCENTS.air,
  },
  "dragonblooded-wood": {
    label: "Dragon-Blooded (Wood Aspect)",
    group: "splat",
    ...DB_BASE_THEME,
    ...DRAGON_BLOODED_ASPECT_ACCENTS.wood,
  },

  // Special Modes
  light: {
    label: "Light Mode (White & Gold)",
    group: "special",
    bg: "#faf6ee",
    bgElev: "#ffffff",
    bgCard: "#ffffff",
    bgHover: "#f4ecdc",
    border: "#e2d3b3",
    borderAccent: "#c89526",
    text: "#1f190f",
    textMuted: "#6d5e43",
    gold: "#b88214",
    goldDim: "#8f630c",
    goldContrast: "#ffffff",
    accentBlue: "#c99a2e",
  },
  dark: {
    label: "Dark Mode (Gray & Black)",
    group: "special",
    bg: "#101113",
    bgElev: "#181a1d",
    bgCard: "#202227",
    bgHover: "#2b2e35",
    border: "#363a42",
    borderAccent: "#767d8a",
    text: "#e6e8ec",
    textMuted: "#949aa6",
    gold: "#c6cbd4",
    goldDim: "#8b919e",
    goldContrast: "#111214",
    accentBlue: "#9da4b2",
  },
  darker: {
    label: "Darker Mode (Pure Black)",
    group: "special",
    bg: "#000000",
    bgElev: "#000000",
    bgCard: "#000000",
    bgHover: "#000000",
    border: "#000000",
    borderAccent: "#000000",
    text: "#d6d6d6",
    textMuted: "#6e6e6e",
    gold: "#a8a8a8",
    goldDim: "#5c5c5c",
    goldContrast: "#000000",
    accentBlue: "#858585",
  },
  clown: {
    label: "Clown Mode (Rainbow)",
    group: "special",
    bg: "#fff8f0",
    bgElev: "#ffffff",
    bgCard: "#ffffff",
    bgHover: "#fff2bd",
    border: "#ff99c8",
    borderAccent: "#ff595e",
    text: "#22184a",
    textMuted: "#6a4c93",
    gold: "#ff3366",
    goldDim: "#ff9f1c",
    goldContrast: "#ffffff",
    accentBlue: "#00bbf9",
  },
  maturity: {
    label: "Maturity Mode (Most Mature)",
    group: "special",
    bg: "#070405",
    bgElev: "#120608",
    bgCard: "#16070a",
    bgHover: "#260b10",
    border: "#520e18",
    borderAccent: "#e50914",
    text: "#f5ecee",
    textMuted: "#b8828a",
    gold: "#ff1a2e",
    goldDim: "#b30012",
    goldContrast: "#ffffff",
    accentBlue: "#ff4d5a",
  },
  razer: {
    label: "Razer Synapse Mode (For Less Lag)",
    group: "special",
    bg: "#0a0b0c",
    bgElev: "#111315",
    bgCard: "#16191b",
    bgHover: "#1f2521",
    border: "#253626",
    borderAccent: "#44d62c",
    text: "#eaf2eb",
    textMuted: "#8ca18e",
    gold: "#44d62c",
    goldDim: "#2ea01c",
    goldContrast: "#061205",
    accentBlue: "#66ff4d",
  },
  papyrus: {
    label: "Papyrus Mode (Least Mature)",
    group: "special",
    bg: "#e6d6b5",
    bgElev: "#f3ead6",
    bgCard: "#faf5e8",
    bgHover: "#ede0c4",
    border: "#c4ac82",
    borderAccent: "#8a5220",
    text: "#2b1e12",
    textMuted: "#6e543b",
    gold: "#8a5220",
    goldDim: "#6b3e16",
    goldContrast: "#fdf9f0",
    accentBlue: "#a66a38",
  },
  sans: {
    label: "Sans Mode (not comic)",
    group: "special",
    bg: "#05070c",
    bgElev: "#090d16",
    bgCard: "#0c111d",
    bgHover: "#141e33",
    border: "#1f3c61",
    borderAccent: "#00d4ff",
    text: "#f5f9ff",
    textMuted: "#8bb5d9",
    gold: "#00d4ff",
    goldDim: "#0088cc",
    goldContrast: "#04101a",
    accentBlue: "#47b8ff",
  },
  rat: {
    label: "RAT MODE (super secret)",
    group: "special",
    bg: "#00ff00",
    bgElev: "#ff00ff",
    bgCard: "#ffff00",
    bgHover: "#ff3300",
    border: "#00ffff",
    borderAccent: "#ff0055",
    text: "#ff00cc",
    textMuted: "#0033ff",
    gold: "#00ffaa",
    goldDim: "#ff6600",
    goldContrast: "#ff0000",
    accentBlue: "#ff0000",
  },
};

export const THEME_PRESET_GROUPS = [
  {
    label: "Exalt Splat Themes",
    keys: [
      "solar",
      "lunar",
      "infernal",
      "abyssal",
      "liminal",
      "sidereal",
      "dragonblooded-fire",
      "dragonblooded-water",
      "dragonblooded-earth",
      "dragonblooded-air",
      "dragonblooded-wood",
    ],
  },
  {
    label: "Special Modes",
    keys: ["light", "dark", "darker", "clown", "maturity", "razer", "papyrus", "sans", "rat"],
  },
];

export function isValidHex(hex) {
  return typeof hex === "string" && /^#[0-9a-fA-F]{6}$/.test(hex.trim());
}

export function hexToRgbString(hex) {
  if (!isValidHex(hex)) return "224, 179, 84";
  const h = hex.trim().slice(1);
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return `${r}, ${g}, ${b}`;
}

export function getContrastText(hex) {
  if (!isValidHex(hex)) return "#141414";
  const h = hex.trim().slice(1);
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.55 ? "#141414" : "#f7f8fa";
}

function resolveSplatThemeKey(character) {
  return resolveSplatKey(character);
}

export function getAutoSplatThemeLabel(character) {
  const key = resolveSplatThemeKey(character);
  if (!key || !THEME_PRESETS[key]) return "Default";
  if (key === "dragonblooded" && character?.caste) {
    const casteLower = String(character.caste).toLowerCase();
    for (const aspect of Object.keys(DRAGON_BLOODED_ASPECT_ACCENTS)) {
      if (casteLower.includes(aspect)) {
        return `Dragon-Blooded (${character.caste})`;
      }
    }
  }
  return THEME_PRESETS[key].label;
}

export function getResolvedTheme(character) {
  const explicitPreset =
    typeof character?.themePreset === "string" &&
    Object.prototype.hasOwnProperty.call(THEME_PRESETS, character.themePreset)
      ? character.themePreset
      : "";

  let resolvedKey = explicitPreset || resolveSplatThemeKey(character) || "default";
  let base =
    resolvedKey !== "default" && THEME_PRESETS[resolvedKey]
      ? { ...DEFAULT_THEME, ...THEME_PRESETS[resolvedKey] }
      : { ...DEFAULT_THEME };
  let themeLabel =
    resolvedKey !== "default" && THEME_PRESETS[resolvedKey]
      ? THEME_PRESETS[resolvedKey].label
      : "Default (Custom / Other)";

  if (!explicitPreset && resolvedKey === "dragonblooded" && character?.caste) {
    const casteLower = String(character.caste).toLowerCase();
    for (const [aspect, overrides] of Object.entries(DRAGON_BLOODED_ASPECT_ACCENTS)) {
      if (casteLower.includes(aspect)) {
        Object.assign(base, overrides);
        themeLabel = `Dragon-Blooded (${character.caste})`;
        break;
      }
    }
  }

  const overrides = character?.themeOverrides || {};
  const hasOverrides = Object.keys(overrides).some((k) => isValidHex(overrides[k]));
  for (const [k, v] of Object.entries(overrides)) {
    if (isValidHex(v)) {
      base[k] = v.trim();
      if (k === "gold") {
        base.goldContrast = getContrastText(v);
        if (!isValidHex(overrides.borderAccent)) {
          base.borderAccent = v.trim();
        }
      }
    }
  }

  return {
    theme: base,
    splatKey: resolvedKey,
    presetKey: explicitPreset,
    isCustomPreset: Boolean(explicitPreset),
    themeLabel,
    hasOverrides,
  };
}

export function applyCharacterTheme(character) {
  if (typeof document === "undefined") return;
  const { theme, splatKey } = getResolvedTheme(character);
  const overrides = character?.themeOverrides || {};
  const root = document.documentElement;
  root.dataset.theme = splatKey || "default";

  // Track active per-field overrides so themed gradients/patterns yield to user-picked colors
  const overrideFlagMap = [
    ["bg", "ovBg"],
    ["bgElev", "ovBgElev"],
    ["bgCard", "ovBgCard"],
    ["border", "ovBorder"],
    ["gold", "ovGold"],
    ["text", "ovText"],
  ];
  for (const [fieldKey, dataKey] of overrideFlagMap) {
    if (isValidHex(overrides[fieldKey])) {
      root.dataset[dataKey] = "1";
    } else {
      delete root.dataset[dataKey];
    }
  }

  root.style.setProperty("--bg", theme.bg);
  root.style.setProperty("--bg-elev", theme.bgElev);
  root.style.setProperty("--bg-card", theme.bgCard);
  root.style.setProperty("--bg-hover", theme.bgHover);
  root.style.setProperty("--border", theme.border);
  root.style.setProperty("--border-accent", theme.borderAccent);
  root.style.setProperty("--text", theme.text);
  root.style.setProperty("--text-muted", theme.textMuted);
  root.style.setProperty("--gold", theme.gold);
  root.style.setProperty("--gold-dim", theme.goldDim);
  root.style.setProperty("--gold-contrast", theme.goldContrast || getContrastText(theme.gold));
  root.style.setProperty("--accent-blue", theme.accentBlue);
  root.style.setProperty("--accent-rgb", hexToRgbString(theme.gold));
  root.style.setProperty("--bg-rgb", hexToRgbString(theme.bg));
  root.style.setProperty("--bg-elev-rgb", hexToRgbString(theme.bgElev));
}
