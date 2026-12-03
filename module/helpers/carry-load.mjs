/**
 * Single source of truth for carry load. Both the actor sheet (the number in the header) and the
 * Carry Load breakdown dialog read from computeCarryLoadBreakdown(), so they can never disagree.
 *
 * Rules (unchanged from the sheet's original math unless noted):
 * - Each item counts quantity x load. Without the "Exact Carry Load Calculator" world setting each
 *   item's total is rounded down (23 x 0.1 = 2); with it, totals keep one decimal (2.3).
 *   NOTE: that setting existed before but was never read; it is now honored.
 * - Equipped armor counts half its load (rounded down).
 * - Pack Rat: any item with a load between 1 and 3 (exclusive) counts as 1.
 * - Worn items (bags, bandoliers, ...) count 0. Their capacity bonus is listed under capacity.
 * - Ammo / Junk & Materials count 0 when the matching world setting is off.
 * - Caps: 1 load per 50 caps when the "Do Caps Have Load?" setting is on.
 * - Equipped power armor and the Light armor upgrade change an item's load during data prep; the
 *   breakdown shows the original value next to the adjusted one.
 */

// Item types that are not physical inventory and never carry load.
const NON_INVENTORY_TYPES = new Set([
  'race', 'background', 'perk', 'trait', 'condition', 'feature', 'property', 'spell',
])

const CATEGORIES = [
  { key: 'weapons', label: 'Weapons', icon: 'fas fa-gun', types: ['rangedWeapon', 'meleeWeapon', 'explosive'] },
  { key: 'armor', label: 'Armor', icon: 'fas fa-shield-halved', types: ['armor', 'powerArmor', 'armorUpgrade', 'weaponUpgrade', 'upgrade'] },
  { key: 'gear', label: 'Gear', icon: 'fas fa-toolbox', types: ['miscItem', 'item'] },
  { key: 'ammo', label: 'Ammunition', icon: 'fas fa-box-archive', types: ['ammo'] },
  { key: 'consumables', label: 'Consumables', icon: 'fas fa-flask', types: ['foodAnddrink', 'chem', 'medicine'] },
  { key: 'junk', label: 'Junk & Materials', icon: 'fas fa-gears', types: ['junkItem', 'material'] },
]
const OTHER_CATEGORY = { key: 'other', label: 'Other', icon: 'fas fa-box', types: [] }

const round1 = (n) => Math.round(n * 10) / 10
// Strips float noise (0.29 * 100 = 28.999999999999996) before rounding down.
const clean = (n) => Number(Number(n).toFixed(6))
const fmt = (n) => (Number.isInteger(n) ? String(n) : String(round1(n)))
// Per-item load can legitimately have two decimals (0.25, 0.29).
const fmtUnit = (n) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100))

function categoryFor(type) {
  return CATEGORIES.find((c) => c.types.includes(type)) ?? OTHER_CATEGORY
}

/**
 * @param {Actor} actor
 * @param {object} settings  { exact, capsLoad, ammoLoad, junkLoad } world settings
 */
export function computeCarryLoadBreakdown(actor, settings) {
  const { exact = false, capsLoad = true, ammoLoad = true, junkLoad = true } = settings ?? {}
  const roundTotal = (n) => (exact ? round1(clean(n)) : Math.floor(clean(n)))
  const system = actor.system
  const carry = system.carryLoad ?? {}
  const packrat = actor.items.find((i) => i.name === 'Pack Rat')

  const counted = []
  const uncounted = []

  for (const item of actor.items) {
    if (NON_INVENTORY_TYPES.has(item.type)) continue
    const quantity = Number(item.system.quantity ?? 1) || 0
    if (quantity <= 0) continue
    const preparedLoad = Number(item.system.load ?? 0) || 0
    const sourceLoad = Number(item._source?.system?.load ?? preparedLoad) || 0
    if (sourceLoad <= 0 && preparedLoad <= 0) continue

    const notes = []
    let load = preparedLoad

    if (preparedLoad !== sourceLoad) {
      let why = 'Adjusted by effects'
      if (item.type === 'powerArmor' && item.system.itemEquipped) why = 'Equipped power armor carries itself'
      else if (item.type === 'armor' && item.system.itemEquipped) why = 'Light armor upgrade'
      notes.push(`${why}: ${fmtUnit(sourceLoad)} → ${fmtUnit(preparedLoad)}`)
    }
    if (item.type === 'armor' && item.system.itemEquipped === true) {
      const halved = Math.floor(load / 2)
      notes.push(`Equipped armor counts half: ${fmtUnit(load)} → ${halved}`)
      load = halved
    }
    if (packrat && load < 3 && load > 1) {
      notes.push(`Pack Rat: ${fmtUnit(load)} → 1`)
      load = 1
    }

    let excludedReason = null
    if (!ammoLoad && item.type === 'ammo') excludedReason = 'Ammo has no load (world setting)'
    else if (!junkLoad && (item.type === 'junkItem' || item.type === 'material')) excludedReason = 'Junk & materials have no load (world setting)'
    else if (item.system.worn) excludedReason = 'Worn — adds capacity instead of load'

    const rawTotal = load * quantity
    const total = excludedReason ? 0 : roundTotal(rawTotal)
    if (!excludedReason && total === 0 && rawTotal > 0) {
      excludedReason = `Rounds down to 0 (${quantity} × ${fmtUnit(load)} = ${fmt(round1(clean(rawTotal)))})`
    }
    if (total === 0 && !excludedReason) excludedReason = notes.at(-1) ?? 'No load'

    const category = categoryFor(item.type)
    const entry = {
      id: item.id,
      name: item.name,
      img: item.img,
      type: item.type,
      categoryKey: category.key,
      quantity,
      unitLoad: load,
      unitLoadLabel: fmtUnit(load),
      total,
      totalLabel: fmt(total),
      notes,
      adjusted: notes.length > 0,
      excludedReason,
    }
    if (total > 0) counted.push(entry)
    else uncounted.push(entry)
  }

  const caps = Number(system.caps ?? 0) || 0
  const capsTotal = capsLoad ? roundTotal(caps / 50) : 0

  const itemsTotal = round1(counted.reduce((sum, e) => sum + e.total, 0))
  const base = round1(itemsTotal + capsTotal)

  const sources = system.carryLoadSources ?? { modifiers: [], modifiersMax: [] }
  const withResidual = (list, total) => {
    const entries = list.map((s) => ({ ...s, label: s.label, amountLabel: signed(s.amount) }))
    const tracked = list.reduce((sum, s) => sum + s.amount, 0)
    const residual = round1((Number(total) || 0) - tracked)
    if (residual !== 0) entries.push({ label: 'Active effects / other', amount: residual, amountLabel: signed(residual), residual: true })
    return entries
  }
  const loadModifiers = withResidual(sources.modifiers ?? [], carry.modifiers)
  const capacityModifiers = withResidual(sources.modifiersMax ?? [], carry.modifiersMax)

  const modifiersTotal = Number(carry.modifiers) || 0
  const value = round1(base + modifiersTotal)

  const strength = system.abilities?.str?.value ?? 0
  const baseMax = Number(carry.baseMax) || 0
  const modifiersMax = Number(carry.modifiersMax) || 0
  const manualMax = Number(carry.manualMax) || 0
  const max = baseMax + modifiersMax + manualMax

  let status = { key: 'ok', label: 'Unencumbered' }
  if (max > 0 && value >= max * 2) status = { key: 'heavy', label: 'Heavily Encumbered' }
  else if (value > max) status = { key: 'encumbered', label: 'Encumbered' }

  const categories = [...CATEGORIES, OTHER_CATEGORY]
    .map((c) => {
      const items = counted.filter((e) => e.categoryKey === c.key).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name))
      const total = round1(items.reduce((sum, e) => sum + e.total, 0))
      return { ...c, items, total, totalLabel: fmt(total), percent: base > 0 ? Math.round((total / base) * 100) : 0 }
    })
    .filter((c) => c.items.length > 0)

  // Bar is scaled to 2x max (the Heavily Encumbered line), with a tick at max.
  const scale = Math.max(max * 2, value, 1)

  return {
    exact,
    settings: { capsLoad, ammoLoad, junkLoad },
    categories,
    uncounted: uncounted.sort((a, b) => a.name.localeCompare(b.name)),
    caps: { count: caps, total: capsTotal, totalLabel: fmt(capsTotal), counted: capsLoad },
    itemsTotal,
    itemsTotalLabel: fmt(itemsTotal),
    base,
    baseLabel: fmt(base),
    loadModifiers,
    modifiersTotal,
    modifiersTotalLabel: signed(modifiersTotal),
    value,
    valueLabel: fmt(value),
    capacity: {
      strength,
      baseMax,
      modifiers: capacityModifiers,
      manualMax,
      manualMaxLabel: signed(manualMax),
      max,
    },
    status,
    remaining: round1(max - value),
    remainingLabel: fmt(Math.abs(round1(max - value))),
    fillPercent: Math.min(100, Math.round((value / scale) * 100)),
    maxTickPercent: Math.min(100, Math.round((max / scale) * 100)),
  }
}

function signed(n) {
  const v = round1(Number(n) || 0)
  return v > 0 ? `+${fmt(v)}` : fmt(v)
}

/** Reads the world load settings in the shape computeCarryLoadBreakdown expects. */
export function carryLoadSettings() {
  const id = CONFIG.FALLOUTZERO.systemId
  return {
    exact: game.settings.get(id, 'CarryLoad'),
    capsLoad: game.settings.get(id, 'CapsLoad'),
    ammoLoad: game.settings.get(id, 'AmmoLoad'),
    junkLoad: game.settings.get(id, 'JunkLoad'),
  }
}
