// Alcohol intoxication: Buzzed -> Drunk -> Hammered -> Wasted.
//
// Each level includes every effect of the levels below it (rulebook):
//   Buzzed:   disadvantage on Intelligence and Perception ability and skill checks,
//             advantage on Endurance and Strength ability and skill checks.
//   Drunk:    Buzzed + 2 less AP + maximum stamina increased by your level.
//   Hammered: Drunk + maximum stamina increased by your level (again) + every d20 roll -5.
//   Wasted:   Hammered (+ memory loss / unconscious after an hour - narrative, not automated).
//
// These effects are hardcoded here and applied by the actor data models (data/actorBase.mjs,
// data/character.mjs, data/npc.mjs). The conditions themselves carry no Active Effects
// (see helpers/condition-effect-fixes.mjs, which removes the old ones).

import { FALLOUTZERO } from '../config.mjs'

/** Lowest to highest. Ids are the conditions compendium documents. */
export const INTOXICATION_LEVELS = [
  { name: 'Buzzed', id: 'NPlxn4CVIQRnimWK' },
  { name: 'Drunk', id: 'Qw9wbkfMEkjX3XxB' },
  { name: 'Hammered', id: 'CbcBeOsQnIm5BtXL' },
  { name: 'Wasted', id: '8jmOpO92JUHjddr5' },
]

const LEVEL_NAMES = INTOXICATION_LEVELS.map((l) => l.name.toLowerCase())

/** 1-based level number of a condition item (Buzzed = 1 ... Wasted = 4), or 0 if it isn't one. */
export function intoxicationLevelOf(item) {
  if (item?.type !== 'condition') return 0
  return LEVEL_NAMES.indexOf(String(item.name ?? '').trim().toLowerCase()) + 1
}

/** The actor's intoxication condition items, highest level first. */
export function getIntoxicationItems(actor) {
  return (actor?.items?.filter?.((i) => intoxicationLevelOf(i) > 0) ?? [])
    .sort((a, b) => intoxicationLevelOf(b) - intoxicationLevelOf(a))
}

/** Highest intoxication level the actor has: 0 sober, 1 Buzzed, 2 Drunk, 3 Hammered, 4 Wasted. */
export function getIntoxicationLevel(actor) {
  const [top] = getIntoxicationItems(actor)
  return top ? intoxicationLevelOf(top) : 0
}

/**
 * The combined (cumulative) effects for an actor's current intoxication level.
 * @returns {{level: number, abilityAdvantage: Object<string, number>, skillAdvantage: Object<string, number>,
 *   apPenalty: number, staminaBonus: number, d20Penalty: number}}
 */
export function getIntoxicationEffects(actor) {
  const level = getIntoxicationLevel(actor)
  const charLevel = Number(actor?.system?.level) || 0
  const effects = { level, abilityAdvantage: {}, skillAdvantage: {}, apPenalty: 0, staminaBonus: 0, d20Penalty: 0 }

  // Buzzed (and everything above it)
  if (level >= 1) {
    const disadvantage = ['int', 'per']
    const advantage = ['end', 'str']
    for (const a of disadvantage) effects.abilityAdvantage[a] = -1
    for (const a of advantage) effects.abilityAdvantage[a] = 1
    // Skill checks follow the skill's governing ability (config). A skill tied to both groups nets 0.
    for (const [key, skill] of Object.entries(FALLOUTZERO.skills ?? {})) {
      const abilities = skill.ability ?? []
      let adv = 0
      if (abilities.some((a) => disadvantage.includes(a))) adv -= 1
      if (abilities.some((a) => advantage.includes(a))) adv += 1
      if (adv) effects.skillAdvantage[key] = adv
    }
  }
  // Drunk
  if (level >= 2) {
    effects.apPenalty += 2
    effects.staminaBonus += charLevel
  }
  // Hammered
  if (level >= 3) {
    effects.staminaBonus += charLevel
    effects.d20Penalty += 5
  }
  // Wasted adds nothing mechanical beyond Hammered.
  return effects
}

/**
 * Works out where a drink takes the actor. `drinkLevel` is the level the drink puts a sober
 * person in (per the Alcoholic / High-proof property and their Endurance).
 *   Sober         -> drinkLevel
 *   Buzzed  + 1 drink  -> Drunk
 *   Drunk   + 2 drinks -> Hammered
 *   Hammered + 2 drinks -> Wasted
 *   Wasted  + drink    -> stays Wasted (longer)
 * Drinks taken at the current level are counted on the condition's quantity (1 when gained).
 * Never goes lower than drinkLevel itself.
 * @returns {{level: number, drinksAtLevel: number}} target level (1-4) and the quantity to store on it
 */
export function nextIntoxicationStep(currentLevel, currentDrinks, drinkLevel) {
  const DRINKS_TO_ADVANCE = { 1: 1, 2: 2, 3: 2 }
  if (!currentLevel) return { level: drinkLevel, drinksAtLevel: 1 }
  if (currentLevel >= 4) return { level: 4, drinksAtLevel: (currentDrinks || 1) + 1 }

  const quantity = currentDrinks || 1 // 1 = just reached this level
  // Drinks since reaching this level, counting this one: (quantity - 1) earlier + 1 now.
  const drinksSinceLevel = quantity
  const advanced = drinksSinceLevel >= DRINKS_TO_ADVANCE[currentLevel]
  const progressed = advanced ? currentLevel + 1 : currentLevel

  if (drinkLevel > progressed) return { level: drinkLevel, drinksAtLevel: 1 }
  if (advanced) return { level: progressed, drinksAtLevel: 1 }
  return { level: currentLevel, drinksAtLevel: quantity + 1 }
}
