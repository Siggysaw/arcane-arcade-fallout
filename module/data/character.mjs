import FalloutZeroActor from './actorBase.mjs'
import { FALLOUTZERO } from '../config.mjs'

export default class FalloutZeroCharacter extends FalloutZeroActor {
  static defineSchema() {
    const fields = foundry.data.fields
    const requiredInteger = { required: true, nullable: false, integer: true }
    const schema = super.defineSchema()

    // Initial 0: a new character hasn't gone through creation yet; LevelUp detects level 0 as that.
    schema.level = new fields.NumberField({
      ...requiredInteger,
      initial: 0,
      min: 0,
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
    schema.unflipped = new fields.NumberField({ initial: 0 })
    schema.critMod = new fields.NumberField({ initial: 0, min : 0 })
    schema.totalKarma = new fields.NumberField({ initial: 0 })
    schema.luckmod = new fields.NumberField({ initial: 0 })
    schema.downed = new fields.BooleanField({ initial: false })
    // Initial 1000: pairs with level 0 so "Level Up!" is available right away for character creation.
    schema.xp = new fields.NumberField({ initial: 1000 })
    schema.healingRate = new fields.SchemaField({
      base: new fields.NumberField({ initial: 0 }),
      value: new fields.NumberField({ initial: 0 }),
      modifiers: new fields.NumberField({ initial: 0 }),
      manualMax: new fields.NumberField({ initial: 0 }),
    })
    schema.saveSuccesses = new fields.SchemaField({
      first: new fields.BooleanField({ initial: false }),
      second: new fields.BooleanField({ initial: false }),
      third: new fields.BooleanField({ initial: false })
    })
    schema.saveFailures = new fields.SchemaField({
      first: new fields.BooleanField({ initial: false }),
      second: new fields.BooleanField({ initial: false }),
      third: new fields.BooleanField({ initial: false })
    })
    schema.downedAP = new fields.SchemaField({
      base: new fields.NumberField({ initial: 4 }),
      value: new fields.NumberField({ initial: 0 }),
      modifiers: new fields.NumberField({ initial: 0 })
    })
    schema.combatSequence = new fields.SchemaField({
      base: new fields.NumberField({ initial: 0 }),
      value: new fields.NumberField({ initial: 0 }),
      modifiers: new fields.NumberField({ initial: 0 }),
      advantage: new fields.NumberField({ initial: 0 }),
      formula: new fields.StringField({ initial: "1d20" }),
      manualMax: new fields.NumberField({ initial: 0 }),

    })
    schema.partyNerve = new fields.SchemaField({
      base: new fields.NumberField({ initial: 0 }),
      value: new fields.NumberField({ initial: 0 }),
      modifiers: new fields.NumberField({ initial: 0 }),
      advantage: new fields.NumberField({ initial: 0 }),
      manualMax: new fields.NumberField({ initial: 0 })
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
      modifiers: new fields.NumberField({ initial: 0 }),
      manualMax: new fields.NumberField({ initial: 0 }),

    })
    schema.penaltyTotal = new fields.NumberField({ initial: 0, min: 0 })
    schema.properties = new fields.HTMLField()
    schema.activePartymember = new fields.BooleanField({ initial: true })
    schema.editToggle = new fields.BooleanField({ initial: true })
    schema.vaulttec = new fields.BooleanField({ initial: false })
    return schema
  }

  prepareBaseData() {
    super.prepareBaseData()
    for (const key in this.limbdamage) {
      this.limbdamage[key].description = FALLOUTZERO.limbdamage[key].description
      this.limbdamage[key].label = FALLOUTZERO.limbdamage[key].label
    }
  }
  prepareDerivedData() {
    super.prepareDerivedData()
    function searchItems(actor, search) {
      return actor.parent.items.find((i) => i.name == search)
    }

    //Update Carry Load Max for Bags/Bandoliers/etc
    const wornGear = this.parent.items.filter((item) => item.type === 'miscItem' && item.system.worn)
    wornGear.forEach((item) => {
      this.addCarryLoadModifier('modifiersMax', Number(item.system.carryBonus) || 0, `${item.name} (worn)`)
    })

    const gifted = searchItems(this, "Gifted")
    let skillsLost = 0
    gifted ? skillsLost = 3 : ''
    gifted && gifted.system.wildWasteland ? skillsLost = 6 : ''
    const powerArmor = this.parent.items.find((i) => i.type == "powerArmor")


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
      this.skills[key].value = this.skills[key].base + this.skills[key].modifiers - skillsLost
    }


    //========= PERK/TRAIT AUTOMATION
    const alertness = searchItems(this, "Alertness")
    const aliveandkickin = searchItems(this, "Alive and Kickin'")
    const deadEye = searchItems(this, "Deadeye")
    const packrat = searchItems(this, "Pack Rat")
    const blindDevil = searchItems(this, "Blind Devil")
    const dumbLuck = searchItems(this, "Dumb Luck")
    const evolution = searchItems(this, "Evolution")
    const actionHero = searchItems(this, "Action Hero")
    const brawny = searchItems(this, "Brawny")
    const smallFrame = searchItems(this, "Small Frame")
    const implantY7 = searchItems(this, "Implant Y-7")
    const cheaperParts = searchItems(this, "Cheaper Parts")
    const activatedActinides = searchItems(this, "Activated Actinides")
    const builttoDestroy = searchItems(this, "Built to Destroy")
    const denseCircuitry = searchItems(this, "Dense Circuitry")
    const fastMetabolism = searchItems(this, "Fast Metabolism")
    const hotBlooded = searchItems(this, "Hot Blooded")
    const longDays = searchItems(this, 'Long Days, Long Nights')
    const onerousRegeneration = searchItems(this, 'Onerous Regeneration')
    const triggerDiscipline = searchItems(this, 'Trigger Discipline')
    const vigilantWatch = searchItems(this, 'Vigilant Watch')
    const finesse = searchItems(this, 'Finesse')
    const hazmatSuit = searchItems(this, 'Hazmat Suit')
    const back2back = searchItems(this, 'Back to Back Condition')
    const radTastic = searchItems(this, 'Rad-Tastic!')
    const madeOfSternerStuff = searchItems(this, 'Made of Sterner Stuff')
    const bloodyMess = searchItems(this, 'Bloody Mess')
    const thickPlating = searchItems(this, 'Thick Plating')
    const onTheGoMechanic = searchItems(this, 'On-the-Go Mechanic')
    const hoarder = searchItems(this, 'Hoarder')
    const doNoHarm = searchItems(this, 'Do No Harm')
    const hauler = searchItems(this, 'Hauler')
    const stonewall = searchItems(this, 'Stonewall')
    const cantPutMeDown = searchItems(this, "Can't Put Me Down")
    const feelNoWounds = searchItems(this, 'Feel No Wounds')

    aliveandkickin ? this.penalties.exhaustion.ignored += 3 : this.penalties.exhaustion.ignored
    packrat ? this.addCarryLoadModifier('modifiersMax', packrat.system.quantity * 10, `Pack Rat (rank ${packrat.system.quantity})`) : ''
    blindDevil ? this.combatSequence.advantage += 1 : ''
    dumbLuck ? this.luckmod = this.abilities['lck'].mod : this.luckmod = Math.floor(this.abilities['lck'].mod / 2)
    dumbLuck && dumbLuck.system.quantity > 1 ? this.luckmod = this.abilities['lck'].mod + 2 : ''
    actionHero ? this.actionPoints.boostMax += 2 : ''
    actionHero && this.actionPoints.max > 15 ? this.actionPoints.max = 15 : ''
    activatedActinides && activatedActinides.system.wildWasteland ? this.healingRate.modifiers += 2 : ''
    builttoDestroy && builttoDestroy.system.wildWasteland ? this.damageBonus.modifiers += 2 :
      builttoDestroy ? this.damageBonus.modifiers += 1 : ''
    hotBlooded && this.stamina.value == 0 ? this.attackBonus.modifiers += -2 : ''
    hotBlooded && hotBlooded.system.wildWasteland && this.stamina.value == 0 ? this.damageBonus.modifiers += 5 : ''
    longDays ? this.stamina.boostMax += Math.floor(this.level / 2) : ''
    longDays && longDays.system.wildWasteland ? this.stamina.boostMax += Math.floor(this.level / 2) : ''
    triggerDiscipline ? this.combatSequence.modifiers -= 2 : ''
    triggerDiscipline && triggerDiscipline.system.wildWasteland ? this.combatSequence.modifiers -= 3 : ''
    vigilantWatch ? this.combatSequence.modifiers -= 1 : ''

    for (const item of this.parent.items) {
      const name = String(item.name ?? '').trim()
      if (item.type === 'perk' && /^life ?giver$/i.test(name)) {
        this.health.boostMax += 10 * Math.max(1, Math.floor(Number(item.system?.quantity) || 1))
      } else if (item.type === 'condition' && /^life ?giver( condition)?$/i.test(name)) {
        this.health.boostMax += Math.max(0, Math.floor(Number(item.system?.quantity) || 0))
      }
    }
    hazmatSuit && hazmatSuit.system.worn ? this.radiationDC.modifiers -= hazmatSuit.system.decay : ''
    back2back ? this.damageThreshold.modifiers += 2 : ''
    back2back ? this.armorClass.modifiers += 1 : ''
    // Toughness: +1 DT per rank, 2 at most. Rank is the perk's quantity, added up in case
    // the perk was taken twice as two separate items.
    const toughnessRank = this.parent.items
      .filter((i) => i.name === 'Toughness')
      .reduce((rank, i) => rank + Math.max(1, Math.floor(Number(i.system.quantity) || 1)), 0)
    this.damageThreshold.modifiers += Math.min(toughnessRank, 2)
    radTastic ? this.radiationDC.modifiers -= 3 : ''
    radTastic ? this.penalties.radiation.ignored += 3 : this.penalties.radiation.ignored
    madeOfSternerStuff ? this.armorClass.modifiers += 1 : ''
    // Migrated off this system's old Active Effects (deleted from the compendium items) and
    // moved here to join the rest of the perk/trait automation - see
    // [[attack-dialog-bonus-tooltips]]/[[active-effect-to-modifiers-migration]] for why: several
    // of those effects targeted the whole system.damageBonus/attackBonus object instead of the
    // .modifiers leaf field, which Foundry's "Add" change mode silently no-ops on, so they were
    // not actually doing anything in play.
    bloodyMess ? this.damageBonus.modifiers += 2 : ''
    thickPlating ? this.armorClass.modifiers += 1 : ''
    thickPlating ? this.damageThreshold.modifiers += 1 : ''
    onTheGoMechanic ? this.addCarryLoadModifier('modifiers', 5, 'On-the-Go Mechanic') : ''
    hoarder ? this.addCarryLoadModifier('modifiersMax', 25, 'Hoarder') : ''
    doNoHarm ? this.damageBonus.modifiers -= 1 : ''
    // Flat, unconditional perk bonuses with no prior automation (requested Dec 1, 2026 - "flat
    // upgrades like increase to hit or damage", everything more conditional/structural left
    // alone - see [[flat-perk-automation-dec-2026]]). Each perk's other clause (Stonewall's
    // grapple-resist advantage, Can't Put Me Down's/Feel No Wounds's extra Death Save/damage-halving
    // mechanics) is a bigger feature left as a manual GM call, same precedent as Bloody Mess's
    // frighten effect and Butcher's limb-severing crit going unautomated.
    hauler ? this.addCarryLoadModifier('modifiersMax', 50, 'Hauler') : ''
    stonewall ? this.damageThreshold.modifiers += 2 : ''
    cantPutMeDown ? this.damageThreshold.modifiers += 1 : ''
    feelNoWounds ? this.damageThreshold.modifiers += 1 : ''

    if (vigilantWatch && vigilantWatch.system.wildWasteland) {
      this.combatSequence.modifiers -= 1
      this.combatSequence.formula = "2d20kl"
    }

    if (cheaperParts) {
      this.healingRate.modifiers += 2
      this.armorClass.modifiers += -1
      if (cheaperParts.system.wildWasteland) {
        this.healingRate.modifiers += this.level
        this.damageThreshold.modifiers += -2
      }
    }
    if (gifted) {
      this.addCarryLoadModifier('modifiersMax', 10, 'Gifted')
      this.combatSequence.modifiers += 1
      this.partyNerve.modifiers += 1

      if (gifted.system.wildWasteland) {
        this.addCarryLoadModifier('modifiersMax', 10, 'Gifted (Wild Wasteland)')
        this.combatSequence.modifiers += 1
        this.partyNerve.modifiers += 1
      }
    }
    if (onerousRegeneration) {
      if (onerousRegeneration.system.wildWasteland) {
        this.healingRate.modifiers += Number(this.level)
      } else {
        this.healingRate.modifiers += 2
        this.stamina.boostMax -= this.level
      }
    }
    if (denseCircuitry) {
      this.healingRate.modifiers += 2
      this.combatSequence.modifiers += -2
      if (denseCircuitry.system.wildWasteland) {
        this.healingRate.modifiers += this.level
        this.combatSequence.modifiers += -2
        this.combatSequence.formula = "2d20kl"
      }
    }

    if (fastMetabolism) {
      this.healingRate.modifiers += 2
      this.radiationDC.modifiers += 3
      if (fastMetabolism.system.wildWasteland) {
        this.healingRate.modifiers += this.level
      }
    }
    if (implantY7) {
      this.health.boostMax += 2 * this.level
      this.healingRate.modifiers += 2
    }
    if (evolution) {
      this.health.boostMax += this.level
      this.stamina.boostMax += this.level
      this.armorClass.modifiers += 1
      this.damageThreshold.modifiers += 1
    }
    if (brawny) {
      this.health.boostMax += this.level
      this.stamina.boostMax -= this.level
      if (brawny.system.wildWasteland) {
        this.health.boostMax += this.level
        this.stamina.boostMax -= this.level
      }
    }
    if (smallFrame) {
      this.stamina.boostMax += this.level
      this.health.boostMax -= this.level
      if (smallFrame.system.wildWasteland) {
        this.stamina.boostMax += this.level
        this.health.boostMax -= this.level
      }
    }

    //========= Condition Automation
    const caffeinated = searchItems(this, "Caffeinated")
    const stimulant = searchItems(this, "Stimulant")
    const superstimulant = searchItems(this, "Superstimulant")
    const hyperstimulant = searchItems(this, "Hyperstimulant")
    const blocking = searchItems(this, "Blocking")
    const slowed = searchItems(this, "Slowed")
    const anxiolytic = searchItems(this, "Anxiolytic")
    anxiolytic ? this.combatSequence.advantage += 1 : ''

    const properMaintenance = searchItems(this, "Proper Maintenance")
    let dtBoost = 0
    blocking && blocking.system.quantity > 1 ? dtBoost = 2 : ''

    //========= ARMOR AUTOMATION

      const equippedArmor = this.parent.items.find((i) => i.system.itemEquipped == true && i.type == "armor")
    if (equippedArmor !== undefined) {
      equippedArmor ? this.armorClass.armor = equippedArmor.system.armorClass.value : this.armorClass.armor = 10
      equippedArmor ? this.damageThreshold.armor = equippedArmor.system.damageThreshold.value : this.damageThreshold.armor = 0

      // Armor AC and DT decrease by armor decay halved rounded down
      let armorDecaybase = (equippedArmor.system.decay - 10) * -1
      properMaintenance && properMaintenance.system.wildWasteland ? armorDecaybase -= 2 :
        properMaintenance ? armorDecaybase -= 1 : ''
      armorDecaybase -= this.sturdyIgnoredDecayLevels ?? 0
      let armorDecay = Math.floor(armorDecaybase / 2)
      armorDecay < 0 ? armorDecay = 0 : ''
      this.armorClass.modifiers -= armorDecay
      this.damageThreshold.modifiers -= armorDecay
      if (equippedArmor.system.decay == 0 ||
        properMaintenance && equippedArmor.system.decay < 3 ||
        properMaintenance && properMaintenance.system.wildWasteland && equippedArmor.system.decay < 6) {
        equippedArmor.system.broken = true
      } else {
        equippedArmor.system.broken = false
      }
    }

    // Base Character Stat Creation
    this.critMod = Math.max(0, Math.floor((this.abilities?.['lck']?.mod ?? 0) / 2))

    // Blocking only raises DT against melee attacks, so it stays out of damageThreshold.value.
    // Actor#applyDamage adds it when the incoming damage is flagged as a melee attack.
    this.damageThreshold.blocking = blocking ? 2 + this.abilities.end.mod + dtBoost : 0
    this.penalties.hunger.value = Math.max(this.penalties.hunger.base + this.penalties.hunger.modifiers, 0)
    this.passiveSense.value = 12 + this.passiveSense.base + this.abilities.per.mod + this.passiveSense.modifiers
    this.penalties.exhaustion.value = Math.max(this.penalties.exhaustion.base + this.penalties.exhaustion.modifiers - this.penalties.exhaustion.ignored , 0)
    this.penalties.radiation.value = Math.max(this.penalties.radiation.base + this.penalties.radiation.modifiers - this.penalties.radiation.ignored, 0)
    this.penalties.dehydration.value = Math.max(this.penalties.dehydration.base + this.penalties.dehydration.modifiers, 0)
    this.penalties.fatigue.value = Math.max(this.penalties.fatigue.base + this.penalties.fatigue.modifiers, 0)
    this.penalties.hypothermia.value = Math.max(this.penalties.hypothermia.base + this.penalties.hypothermia.modifiers, 0)
    this.penalties.overheating.value = Math.max(this.penalties.overheating.base + this.penalties.overheating.modifiers, 0)
    this.radiationDC.value = (12 - this.abilities['end'].mod) + this.radiationDC.base + this.radiationDC.modifiers
    // Hammered / Wasted: "whenever you roll a d20 it is subtracted by 5" (helpers/intoxication.mjs)
    this.penalties.other.modifiers += this.intoxication?.d20Penalty ?? 0
    this.penalties.other.value = Math.max(this.penalties.other.base + this.penalties.other.modifiers, 0)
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
    this.healingRate.value = this.healingRate.base + Math.floor((this.level + this.abilities['end'].value) / 2) + this.healingRate.modifiers + this.healingRate.manualMax
    this.health.max = (1 + Math.ceil(this.level / 2)) * 5 + (Math.ceil(this.level / 2) * this.abilities['end'].mod) + this.health.boostMax + this.health.manualMax
    this.stamina.max = (1 + Math.ceil(this.level / 2)) * 5 + (Math.ceil(this.level / 2) * this.abilities['agi'].mod) + this.stamina.boostMax + this.stamina.manualMax
    this.actionPoints.max = this.abilities['agi'].mod + 10 + this.actionPoints.boostMax + this.actionPoints.manualMax
    this.actionPoints.max > 15 ? this.actionPoints.max = 15 : ''
    // Drunk (and above): 2 less AP (helpers/intoxication.mjs)
    this.actionPoints.max = Math.max(this.actionPoints.max - (this.intoxication?.apPenalty ?? 0), 0)
    slowed && this.actionPoints.max > 6 ? this.actionPoints.max = 6 : ''
    this.health.effectiveMax = this.health.max + (this.health.temp ?? 0)
    this.health.damage = this.health.max - this.health.value
    this.stamina.effectiveMax = this.stamina.max + (this.stamina.temp ?? 0)
    this.stamina.damage = this.stamina.max - this.stamina.value
    this.explosivesMastery = this.abilities['per'].mod + this.skills['explosives'].value
    this.unflipped = this.karmaCaps.filter(Boolean).length;
    this.totalKarma = this.karmaCaps.length;
    if (this.penalties.exhaustion.base == 0) {
      if (superstimulant || hyperstimulant) this.boostDice += 2
      if (stimulant) this.boostDice += 1
      if (caffeinated) this.boostDice += 1
    }

    const exhaustionRelief = (threshold) =>
      this.penalties.exhaustion.value >= threshold ? 3 : this.penalties.exhaustion.value

    if (stimulant || caffeinated) this.penaltyTotal -= exhaustionRelief(3)
    if (superstimulant) this.penaltyTotal -= exhaustionRelief(5)
    if (hyperstimulant) this.penaltyTotal -= exhaustionRelief(8)

    alertness ? this.passiveSense.value += this.abilities.per.value + this.passiveSense.modifiers : ''
    this.armorClass.value = this.armorClass.base + this.armorClass.armor + this.armorClass.modifiers
    this.damageThreshold.value = this.damageThreshold.base + this.damageThreshold.armor + this.damageThreshold.modifiers
    this.damageThreshold.value < 1 ? this.damageThreshold.value = 0 : ''
    this.armorClass.value < 10 ? this.armorClass.value = 10 : ''
    if (powerArmor && powerArmor.system.itemEquipped) {
      this.abilities.str.value = 12
      this.abilities.str.mod = 7
      powerArmor.system.load=0
    }

    this.finalizeCombatSequence()
    this.finalizeArmorUpgrades()
  }
}



