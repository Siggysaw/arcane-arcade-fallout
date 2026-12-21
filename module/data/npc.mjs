import FalloutZeroActor from './actorBase.mjs'
import { FALLOUTZERO } from '../config.mjs'

export default class FalloutZeroCharacter extends FalloutZeroActor {
  static defineSchema() {
    const fields = foundry.data.fields
    const requiredInteger = { required: true, nullable: false, integer: true }
    const schema = super.defineSchema()

    schema.level = new fields.NumberField({
      ...requiredInteger,
      initial: 1,
      min: 1,
      max: 999,
    })

    schema.penalties = new fields.SchemaField(
      Object.keys(FALLOUTZERO.penalties).reduce((obj, penalty) => {
        obj[penalty] = new fields.SchemaField({
          label: new fields.StringField({ required: true }),
          value: new fields.NumberField({ ...requiredInteger, initial: 0, min: 0 }),
          base: new fields.NumberField({ ...requiredInteger, initial: 0, min: 0 }),
          modifiers: new fields.NumberField({ ...requiredInteger, initial: 0, min: 0 }),
          ignored: new fields.NumberField({ ...requiredInteger, initial: 0, min: 0 })
        })
        return obj
      }, {
        snack: new fields.NumberField({
          ...requiredInteger,
          initial: 0,
        }),
      }),
    )


    schema.limbdamage = new fields.SchemaField(
      Object.keys(FALLOUTZERO.limbdamage).reduce((obj, damage) => {
        obj[damage] = new fields.SchemaField({
          label: new fields.StringField({ required: true }),
          description: new fields.StringField({}),
        })
        return obj
      }, {}),
    )

    schema.carryLoad = new fields.SchemaField({
      base: new fields.NumberField({
        ...requiredInteger,
        initial: 0,
      }),
      modifiers: new fields.NumberField({
        ...requiredInteger,
        initial: 0,
      }),
      value: new fields.NumberField({
        ...requiredInteger,
        initial: 0,
        min: 0,
      }),
      baseMax: new fields.NumberField({
        ...requiredInteger,
        initial: 0,
      }),
      modifiersMax: new fields.NumberField({
        ...requiredInteger,
        initial: 0,
      }),
      max: new fields.NumberField({
        ...requiredInteger,
        initial: 0,
      }),
      manualMax: new fields.NumberField({
        ...requiredInteger,
        initial: 0,
      }),
    })
    schema.attackBonus = new fields.SchemaField({
      base: new fields.NumberField({ initial: 0 }),
      value: new fields.NumberField({ initial: 0 }),
      modifiers: new fields.NumberField({ initial: 0 }),
    })
    schema.damageBonus = new fields.SchemaField({
      base: new fields.NumberField({ initial: 0 }),
      value: new fields.NumberField({ initial: 0 }),
      modifiers: new fields.NumberField({ initial: 0 }),
    })
    schema.xp = new fields.NumberField({ initial: 0 })
    schema.healingRate = new fields.SchemaField({
      base: new fields.NumberField({ initial: 0 }),
      value: new fields.NumberField({ initial: 0 }),
      modifiers: new fields.NumberField({ initial: 0 })
    })
    schema.combatSequence = new fields.SchemaField({
      base: new fields.NumberField({ initial: 0 }),
      value: new fields.NumberField({ initial: 0 }),
      modifiers: new fields.NumberField({ initial: 0 }),
      advantage: new fields.NumberField({ initial: 0 }),
      formula: new fields.StringField({ initial: "1d20" })
    })
    schema.partyNerve = new fields.SchemaField({
      base: new fields.NumberField({ initial: 0 }),
      value: new fields.NumberField({ initial: 0 }),
      modifiers: new fields.NumberField({ initial: 0 }),
      advantage: new fields.NumberField({ initial: 0 })
    })
    schema.groupSneak = new fields.SchemaField({
      base: new fields.NumberField({ initial: 0 }),
      value: new fields.NumberField({ initial: 0 }),
      modifiers: new fields.NumberField({ initial: 0 }),
      advantage: new fields.NumberField({ initial: 0 })
    })
    schema.irradiated = new fields.NumberField({ initial: 0, min: 0 })
    schema.combatActionsexpanded = new fields.BooleanField({ initial: false })
    schema.passiveSense = new fields.SchemaField({
      base: new fields.NumberField({ initial: 0 }),
      value: new fields.NumberField({ initial: 0 }),
      modifiers: new fields.NumberField({ initial: 0 })
    })
    schema.penaltyTotal = new fields.NumberField({ initial: 0, min: 0 })
    schema.race = new fields.StringField()
    schema.properties = new fields.HTMLField()
    schema.activePartymember = new fields.BooleanField({ initial: false })
    schema.editToggle = new fields.BooleanField({ initial: true })
    schema.vaulttec = new fields.BooleanField({ initial: false })
    return schema
  }

  prepareBaseData() {
    super.prepareBaseData()
    /*for (const key in this.penalties) {
      this.penalties[key].label = FALLOUTZERO.penalties[key].label
    }*/
    for (const key in this.limbdamage) {
      this.limbdamage[key].description = FALLOUTZERO.limbdamage[key].description
      this.limbdamage[key].label = FALLOUTZERO.limbdamage[key].label
    }
  }

  /** @override Augments the actor source data with calculated/derived data. */
  prepareDerivedData() {
    super.prepareDerivedData()
    // Loop through ability scores, and add their modifiers to our sheet output.
    for (const key in this.abilities) {
      // Calculate the modifier using d20 rules.
      if (this.abilities[key].base == 0) { this.abilities[key].base = this.abilities[key].value }
      this.abilities[key].value = this.abilities[key].base + this.abilities[key].modifiers
      this.abilities[key].mod = Math.floor(this.abilities[key].value - 5)
    }
    // Loop through skill scores, and add their modifiers to our sheet output.
    for (const key in this.skills) {
      this.skills[key].ability = FALLOUTZERO.skills[key].ability
      this.skills[key].value = this.skills[key].base + this.skills[key].modifiers
    }

    function searchItems(actor, search) {
      return actor.parent.items.find((i) => i.name == search)
    }
    const blocking = searchItems(this, "Blocking")
    let dtBoost = 0
    blocking && blocking.system.quantity > 1 ? dtBoost = 2 : ''

    // Base Character Stat Creation
    this.critMod = Math.floor(this.abilities['lck'].mod / 2)
    this.critMod < 0 ? this.critMod = 0 : ''
    // Blocking only raises DT against melee attacks, so it stays out of damageThreshold.value.
    // Actor#applyDamage adds it when the incoming damage is flagged as a melee attack.
    this.damageThreshold.blocking = blocking ? 2 + this.abilities.end.mod + dtBoost : 0
    this.penalties.hunger.value = Math.max(this.penalties.hunger.base + this.penalties.hunger.modifiers, 0)
    this.passiveSense.value = 12 + this.passiveSense.base + this.abilities.per.mod + this.passiveSense.modifiers
    this.penalties.exhaustion.value = Math.max(this.penalties.exhaustion.base - this.penalties.exhaustion.ignored + this.penalties.exhaustion.modifiers, 0)
    this.penalties.dehydration.value = Math.max(this.penalties.dehydration.base + this.penalties.dehydration.modifiers, 0)
    this.penalties.radiation.value = Math.max(this.penalties.radiation.base + this.penalties.radiation.modifiers, 0)
    this.penalties.fatigue.value = Math.max(this.penalties.fatigue.base + this.penalties.fatigue.modifiers, 0)
    this.penalties.hypothermia.value = Math.max(this.penalties.hypothermia.base + this.penalties.hypothermia.modifiers, 0)
    this.penalties.overheating.value = Math.max(this.penalties.overheating.base + this.penalties.overheating.modifiers, 0)
    // Hammered / Wasted: "whenever you roll a d20 it is subtracted by 5" (helpers/intoxication.mjs)
    this.penalties.other.modifiers += this.intoxication?.d20Penalty ?? 0
    // Drunk (and above): 2 less AP, maximum stamina + level (+ level again when Hammered)
    if (this.intoxication?.level) {
      this.actionPoints.max = Math.max(this.actionPoints.max - this.intoxication.apPenalty, 0)
      this.stamina.max += this.intoxication.staminaBonus
    }
    this.penalties.other.value = Math.max(this.penalties.other.base + this.penalties.other.modifiers, 0)
    this.radiationDC.base = 12 - this.abilities['end'].mod
    this.radiationDC.value = this.radiationDC.base + this.radiationDC.modifiers
    this.penaltyTotal =
      this.penalties.hunger.value +
      this.penalties.dehydration.value +
      this.penalties.exhaustion.value +
      this.penalties.radiation.value +
      this.penalties.fatigue.value +
      this.penalties.hypothermia.value +
      this.penalties.overheating.value +
      this.penalties.other.value
    this.carryLoad.baseMax = this.abilities['str'].value * 10
    this.combatSequence.value = this.combatSequence.base + this.abilities.per.mod + this.combatSequence.modifiers
    this.healingRate.value = this.healingRate.base + this.healingRate.modifiers
    this.luckmod < 0 ? this.luckmod = -1 : this.luckmod
    this.level > 2 ? this.health.tooltip = (1 + Math.ceil(this.level / 2)) * 5 + (Math.ceil(this.level / 2) * this.abilities['end'].mod) : this.health.tooltip = this.abilities['end'].mod + 10
    this.level > 2 ? this.stamina.tooltip = (1 + Math.ceil(this.level / 2)) * 5 + (Math.ceil(this.level / 2) * this.abilities['agi'].mod) : this.stamina.tooltip = this.abilities['agi'].mod + 10
    this.actionPoints.tooltip = this.abilities['agi'].mod + 10
    this.explosivesMastery = this.abilities['per'].mod + this.skills['explosives'].value
    this.health.effectiveMax = this.health.max + (this.health.temp ?? 0)
    this.health.damage = this.health.max - this.health.value
    this.stamina.effectiveMax = this.stamina.max + (this.stamina.temp ?? 0)
    this.stamina.damage = this.stamina.max - this.stamina.value
    this.armorClass.value = this.armorClass.base + this.armorClass.armor + this.armorClass.modifiers
    this.damageThreshold.value = this.damageThreshold.base + this.damageThreshold.armor + this.damageThreshold.modifiers

    this.finalizeCombatSequence()
    this.finalizeArmorUpgrades()
  }
}



