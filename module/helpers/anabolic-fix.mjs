// Anabolic chem property fix.
//
// Rule: "If you use a chem with this property, you have advantage on all Strength and Endurance
// ability and skill checks. Additionally, you gain temporary hit points equal to your level."
//
// The "Anabolic" condition in the conditions compendium shipped with an Active Effect that, on top
// of the correct advantage changes, also added a flat +10 to system.health.temp. The level-based
// temp HP is already granted by each Anabolic chem's own consumable modifier
// (system.health.temp, Add, @system.level - Buffout, Bufftats, Buffjet, Servo Override, Psycho
// buff), applied once in Actor#lowerInventory. So the flat +10 change is simply wrong: it gave
// level + 10 temp HP, and as an Active Effect it kept re-adding the 10 on every data prep.
//
// On ready (GM only), strip that change from:
//   - the Anabolic condition in the system conditions compendium (so new uses are correct),
//   - any Anabolic condition item in the world Items directory,
//   - any Anabolic condition already sitting on an actor (world actors + unlinked token actors).
// Idempotent: only touches documents that still carry the bad change, so it is a no-op once fixed.

const CONDITION_NAME = 'Anabolic'
const TEMP_KEY = 'system.health.temp'

function isAnabolic(item) {
  return item?.type === 'condition' && String(item.name ?? '').trim().toLowerCase() === CONDITION_NAME.toLowerCase()
}

/** Change arrays live at effect.system.changes in this Foundry version; fall back to effect.changes. */
function getChanges(effect) {
  return effect.system?.changes ?? effect.changes ?? []
}

function changesPath(effect) {
  return Array.isArray(effect.system?.changes) ? 'system.changes' : 'changes'
}

/** Returns the effect updates needed to drop flat temp-HP changes from an Anabolic item's effects. */
function buildEffectUpdates(item) {
  const updates = []
  for (const effect of item.effects ?? []) {
    const changes = getChanges(effect)
    const kept = changes.filter((c) => c?.key !== TEMP_KEY)
    if (kept.length !== changes.length) {
      updates.push({ _id: effect.id, [changesPath(effect)]: kept.map((c) => ({ ...c })) })
    }
  }
  return updates
}

async function fixItem(item) {
  if (!isAnabolic(item)) return false
  const updates = buildEffectUpdates(item)
  if (!updates.length) return false
  await item.updateEmbeddedDocuments('ActiveEffect', updates)
  return true
}

async function fixCompendium() {
  const pack = game.packs.get('arcane-arcade-fallout.conditions')
    ?? game.packs.find((p) => p.metadata?.name === 'conditions' && p.metadata?.packageName === 'arcane-arcade-fallout')
  if (!pack) return 0
  const entries = pack.index.filter((e) => String(e.name ?? '').trim().toLowerCase() === CONDITION_NAME.toLowerCase())
  if (!entries.length) return 0

  const docs = []
  for (const entry of entries) {
    const doc = await pack.getDocument(entry._id)
    if (doc && buildEffectUpdates(doc).length) docs.push(doc)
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

export async function fixAnabolicCondition() {
  let compendium = 0
  let world = 0
  let owned = 0

  try {
    compendium = await fixCompendium()
  } catch (error) {
    console.error('Anabolic fix: could not update the conditions compendium', error)
  }

  for (const item of game.items ?? []) {
    try {
      if (await fixItem(item)) world++
    } catch (error) {
      console.error(`Anabolic fix: could not update world item ${item.name}`, error)
    }
  }

  for (const actor of allActors()) {
    for (const item of actor.items ?? []) {
      try {
        if (await fixItem(item)) owned++
      } catch (error) {
        console.error(`Anabolic fix: could not update ${actor.name}'s ${item.name}`, error)
      }
    }
  }

  if (compendium + world + owned) {
    console.log(`Anabolic fix: removed flat temp HP from ${compendium} compendium, ${world} world, ${owned} actor-owned Anabolic condition(s).`)
  }
  return { compendium, world, owned }
}

Hooks.once('ready', async () => {
  if (!game.user.isGM) return
  // Only the first active GM, so two GMs logging in don't race on the same updates.
  const firstGM = game.users.find((u) => u.isGM && u.active)
  if (firstGM && firstGM.id !== game.user.id) return
  await fixAnabolicCondition()
})
