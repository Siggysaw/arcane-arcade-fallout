// Chat flavor text that states a roll's outcome (success/failure, explosive timing).
//
// Messages whose text depends on the roll's total store a small descriptor at
// flags.falloutzero.outcome, so a karma-cap reroll (FalloutZeroChatMessage#_reRoll) can rebuild
// the text from the NEW total instead of copying the old message's text - which used to leave
// e.g. "rolled a total of -1 ... Failure - it detonates immediately!" on a reroll that came up 14.

/** Thrown explosive detonation-timing text (rulebook timing table). */
export function explosiveTimingFlavor(explosiveName, total) {
  if (total < 2) return `KABOOM! ${explosiveName} EXPLODED IN YOUR HAND!`
  if (total == 2) return `KABOOM! ${explosiveName} detonated halfway to the target!`
  if (total < 15) return `KABOOM! ${explosiveName} will detonate at the start of your next turn!`
  return `KABOOM! ${explosiveName} detonates at the end of your turn!`
}

/** Placed explosive arming check text. */
export function armCheckFlavor({ weaponName, diceFormula, skillBonus, abilityBonus, abilityLabel, armDC }, total) {
  const dc = 10 + Number(armDC)
  const outcome = total >= dc ? 'Success - the explosive is armed!' : 'Failure - it detonates immediately!'
  return (
    `${weaponName} arming check: rolled a total of ${total} (${diceFormula} + ${skillBonus} skill + ${abilityBonus} ` +
    `${abilityLabel}) vs DC ${dc} (10 + ${armDC} Arm DC bonus). ${outcome}`
  )
}

/** Actor#rollSave text. */
export function saveFlavor({ name, dc }, total) {
  return total >= dc
    ? `Success, ${name} rolled equal to or greater than ${dc}`
    : `Fail, ${name} rolled lower than ${dc}`
}

/** The d20 part of a roll's formula as written (e.g. "1d20", "2d20kh"), or null. */
function diceTermFormula(roll) {
  const die = roll?.dice?.[0]
  if (!die) return null
  return die.expression ?? die.formula ?? null
}

/**
 * Rebuilds an outcome message's flavor for a (re)rolled Roll, or returns null if the
 * descriptor is missing or unknown (caller then keeps the old flavor).
 */
export function rebuildOutcomeFlavor(outcome, roll) {
  if (!outcome || !roll) return null
  const total = roll.total
  switch (outcome.kind) {
    case 'explosiveTiming':
      return explosiveTimingFlavor(outcome.weaponName, total)
    case 'armCheck':
      return armCheckFlavor({ ...outcome, diceFormula: diceTermFormula(roll) ?? outcome.diceFormula }, total)
    case 'save':
      return saveFlavor(outcome, total)
    default:
      return null
  }
}
