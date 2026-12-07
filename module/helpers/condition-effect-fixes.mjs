// One-time-style cleanups for condition Active Effects that implement a rule the wrong way.
// Runs on ready (first active GM only) and strips the bad changes from:
//   - the condition in the system conditions compendium (so new applications are correct),
//   - copies in the world Items directory,
//   - copies already on actors (world actors + unlinked token actors).
// Idempotent: only documents that still carry a bad change are touched, so later loads are no-ops.
//
// Rules:
// - Anabolic: its effect added a flat +10 to system.health.temp. The level-based temp HP is already
//   granted once by each Anabolic chem's own consumable modifier (@system.level), so the +10 is removed;
//   the advantage changes stay.
// - Buzzed / Drunk / Hammered / Wasted: every effect of these is now hardcoded in the actor data
//   models (helpers/intoxication.mjs, cumulative per level), so all of their Active Effects are
//   deleted. (The old effects lowered SPECIAL by 5 for Hammered, and Drunk's AP/stamina changes
//   targeted fields that were never read or got overwritten.)

const RULES = [
  {
    names: ['anabolic'],
    isBad: (change) => change?.key === 'system.health.temp',
  },
  {
    names: ['buzzed', 'drunk', 'hammered', 'wasted'],
    deleteAllEffects: true,
  },
]

const normalize = (name) => String(name ?? '').trim().toLowerCase()

function ruleFor(item) {
  if (item?.type !== 'condition') return null
  const name = normalize(item.name)
  return RULES.find((r) => r.names.includes(name)) ?? null
}

/** Change arrays live at effect.system.changes in this Foundry version; fall back to effect.changes. */
function getChanges(effect) {
  return effect.system?.changes ?? effect.changes ?? []
}

function changesPath(effect) {
  return Array.isArray(effect.system?.changes) ? 'system.changes' : 'changes'
}

function buildEffectUpdates(item, rule) {
  if (rule.deleteAllEffects) return []
  const updates = []
  for (const effect of item.effects ?? []) {
    const changes = getChanges(effect)
    const kept = changes.filter((c) => !rule.isBad(c))
    if (kept.length !== changes.length) {
      updates.push({ _id: effect.id, [changesPath(effect)]: kept.map((c) => ({ ...c })) })
    }
  }
  return updates
}

function needsFix(item, rule) {
  if (rule.deleteAllEffects) return (item.effects?.size ?? item.effects?.length ?? 0) > 0
  return buildEffectUpdates(item, rule).length > 0
}

async function fixItem(item) {
  const rule = ruleFor(item)
  if (!rule) return false
  if (rule.deleteAllEffects) {
    const ids = Array.from(item.effects ?? [], (e) => e.id)
    if (!ids.length) return false
    await item.deleteEmbeddedDocuments('ActiveEffect', ids)
    return true
  }
  const updates = buildEffectUpdates(item, rule)
  if (!updates.length) return false
  await item.updateEmbeddedDocuments('ActiveEffect', updates)
  return true
}

async function fixCompendium() {
  const pack = game.packs.get('arcane-arcade-fallout.conditions')
    ?? game.packs.find((p) => p.metadata?.name === 'conditions' && p.metadata?.packageName === 'arcane-arcade-fallout')
  if (!pack) return 0
  const names = RULES.flatMap((r) => r.names)
  const entries = pack.index.filter((e) => names.includes(normalize(e.name)))

  const docs = []
  for (const entry of entries) {
    const doc = await pack.getDocument(entry._id)
    const rule = ruleFor(doc)
    if (rule && needsFix(doc, rule)) docs.push(doc)
  }
  if (!docs.length) return 0

  const wasLocked = pack.locked
  let fixed = 0
  try {
    if (wasLocked) await pack.configure({ locked: false })
    for (const doc of docs) if (await fixItem(doc)) fixed++
  } finally {
    if (wasLocked) await pack.configure({ locked: true })
  }
  return fixed
}

function allActors() {
  const actors = new Set(game.actors?.contents ?? [])
  for (const scene of game.scenes ?? []) {
    for (const token of scene.tokens ?? []) {
      if (!token.actorLink && token.actor) actors.add(token.actor)
    }
  }
  return actors
}

export async function fixConditionEffects() {
  let compendium = 0
  let world = 0
  let owned = 0

  try {
    compendium = await fixCompendium()
  } catch (error) {
    console.error('Condition effect fixes: could not update the conditions compendium', error)
  }

  for (const item of game.items ?? []) {
    try {
      if (await fixItem(item)) world++
    } catch (error) {
      console.error(`Condition effect fixes: could not update world item ${item.name}`, error)
    }
  }

  for (const actor of allActors()) {
    for (const item of actor.items ?? []) {
      try {
        if (await fixItem(item)) owned++
      } catch (error) {
        console.error(`Condition effect fixes: could not update ${actor.name}'s ${item.name}`, error)
      }
    }
  }

  if (compendium + world + owned) {
    console.log(`Condition effect fixes: updated ${compendium} compendium, ${world} world, ${owned} actor-owned condition(s).`)
  }
  return { compendium, world, owned }
}

Hooks.once('ready', async () => {
  if (!game.user.isGM) return
  // Only the first active GM, so two GMs logging in don't race on the same updates.
  const firstGM = game.users.find((u) => u.isGM && u.active)
  if (firstGM && firstGM.id !== game.user.id) return
  await fixConditionEffects()
})
