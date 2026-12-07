// Condition-driven d20 roll penalties that feed penaltyTotal through the "Other" penalty track
// (system.penalties.other), instead of lowering SPECIAL scores with an Active Effect.

const HAMMERED_CONDITIONS = ['hammered', 'wasted']

/**
 * True if the actor owns a Hammered or Wasted condition. Hammered: "whenever you roll a d20 it is
 * subtracted by 5"; Wasted includes Hammered's effects. Counted once even if both are present.
 */
export function hasHammeredPenalty(actor) {
  return !!actor?.items?.some?.(
    (i) => i.type === 'condition' && HAMMERED_CONDITIONS.includes(String(i.name ?? '').trim().toLowerCase()),
  )
}
