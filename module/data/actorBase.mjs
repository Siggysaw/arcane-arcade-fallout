import { FALLOUTZERO } from '../config.mjs'
import { advantageDiceCount } from '../helpers/advantage.mjs'
import { getIntoxicationEffects } from '../helpers/intoxication.mjs'

export default class FalloutZeroActor extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    const fields = foundry.data.fields
    const requiredInteger = { required: true, nullable: false, integer: true }
    const schema = {}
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
    schema.biography = new fields.HTMLField()
    schema.bonusDetails = new fields.HTMLField()
    schema.skillPool = new fields.NumberField({ initial: 0 })
    schema.showEquipped = new fields.BooleanField({ initial: false })
    schema.perkPoints = new fields.NumberField({ initial: 0 })
    schema.startingSkillpoints = new fields.NumberField({ initial: 6 })
    schema.totalSkillpoints = new fields.NumberField({ initial: 0 })
    schema.explosiveMastery = new fields.NumberField({ initial: 0 })
    schema.boostDice = new fields.NumberField({ initial: 0, min: 0 })
    schema.health = new fields.SchemaField({
      value: new fields.NumberField({
        ...requiredInteger,
        initial: 10,
        min: 0
      }),
      modifiers: new fields.NumberField({
        ...requiredInteger,
        initial: 0,
      }),
      min: new fields.NumberField({
        ...requiredInteger,
        initial: 0,
      }),
      max: new fields.NumberField({
        ...requiredInteger,
        initial: 10,
      }),
      maxModifiers: new fields.NumberField({
        ...requiredInteger,
        initial: 0,
      }),
      temp: new fields.NumberField({
        ...requiredInteger,
        initial: 0,
      }),
      tooltip: new fields.NumberField({
        ...requiredInteger,
        initial: 0,
      }),
      boostMax: new fields.NumberField({
        initial: 0,
      }),
      manualMax: new fields.NumberField({
        initial: 0,
      }),
    })
    schema.stamina = new fields.SchemaField({
      value: new fields.NumberField({
        ...requiredInteger,
        min: 0,
        initial: 10,
      }),
      modifiers: new fields.NumberField({
        ...requiredInteger,
        initial: 0,
      }),
      min: new fields.NumberField({
        ...requiredInteger,
        initial: 0,
      }),
      max: new fields.NumberField({
        ...requiredInteger,
        initial: 10,
      }),
      temp: new fields.NumberField({
        ...requiredInteger,
        initial: 0,
      }),
      tooltip: new fields.NumberField({
        ...requiredInteger,
        initial: 0,
      }),
      boostMax: new fields.NumberField({
        initial: 0,
      }),
      manualMax: new fields.NumberField({
        initial: 0,
      }),
    })
    schema.actionPoints = new fields.SchemaField({
      value: new fields.NumberField({
        ...requiredInteger,
        initial: 10,
        min:0
      }),
      min: new fields.NumberField({
        ...requiredInteger,
        initial: 0,
      }),
      max: new fields.NumberField({
        ...requiredInteger,
        initial: 10,
      }),
      temp: new fields.NumberField({
        ...requiredInteger,
        initial: 0,
      }),
      boostMax: new fields.NumberField({
        initial: 0,
      }),
      recover: new fields.StringField({
        initial: 'half',
      }),
      dazed: new fields.NumberField({
        initial: 0,
      }),
      tooltip: new fields.NumberField({
        ...requiredInteger,
        initial: 0,
      }),
      manualMax: new fields.NumberField({
        initial: 0,
      }),
    })
    schema.karmaCaps = new fields.ArrayField(new fields.BooleanField(), { initial: [true] })

    // Iterate over ability names and create a new SchemaField for each.
    schema.abilities = new fields.SchemaField(
      Object.keys(FALLOUTZERO.abilities).reduce((obj, ability) => {
        obj[ability] = new fields.SchemaField({
          value: new fields.NumberField({
            ...requiredInteger,
            initial: 5,
          }),
          mod: new fields.NumberField({
            ...requiredInteger,
            initial: 0,
          }),
          base: new fields.NumberField({
            ...requiredInteger,
            initial: 0,
          }),
          modifiers: new fields.NumberField({
            ...requiredInteger,
            initial: 0,
          }),
          label: new fields.StringField({
            initial: FALLOUTZERO.abilities[ability].label,
          }),
          penalties: new fields.BooleanField({
            initial: FALLOUTZERO.abilities[ability].penalties,
          }),
          abbr: new fields.StringField({
            initial: FALLOUTZERO.abilities[ability].id,
          }),
          advantage: new fields.NumberField({
            ...requiredInteger,
            initial: 0,
          }),
          description: new fields.HTMLField({
            initial: '',
          }),
          img: new fields.StringField({
            initial: '',
          }),
        })
        return obj
      }, {}),
    )

    schema.skills = new fields.SchemaField(
      Object.keys(FALLOUTZERO.skills).reduce((obj, skill) => {
        obj[skill] = new fields.SchemaField({
          ability: new fields.ArrayField(new fields.StringField({ required: true })),
          value: new fields.NumberField({
            ...requiredInteger,
            initial: 0,
          }),
          base: new fields.NumberField({
            ...requiredInteger,
            initial: 0,
          }),
          modifiers: new fields.NumberField({
            ...requiredInteger,
            initial: 0,
          }),
          label: new fields.StringField({
            initial: FALLOUTZERO.skills[skill].label,
          }),
          id: new fields.StringField({
            initial: FALLOUTZERO.skills[skill].id,
          }),
          advantage: new fields.NumberField({
            ...requiredInteger,
            initial: 0,
          }),
          defaultAbility: new fields.StringField({
            initial: "",
          }),
        })
        return obj
      }, {}),
    )
    schema.irradiated = new fields.NumberField({ initial: 0, min: 0 })
    schema.armorClass = new fields.SchemaField({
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
        initial: 0
      }),
      armor: new fields.NumberField({
        ...requiredInteger,
        initial: 10,
      }),
    })
    schema.bonuses = new fields.SchemaField({
      allDamage: new fields.NumberField({
        ...requiredInteger,
        initial: 0,
      }),
    })

    schema.damageThreshold = new fields.SchemaField({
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
        min: 0
      }),
      armor: new fields.NumberField({
        ...requiredInteger,
        initial: 0,
      }),
    })

    schema.radiationDC = new fields.SchemaField({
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
      }),
    })

    schema.caps = new fields.NumberField({
      initial: 0,
      min: 0,
    })

    schema.dv = new fields.ArrayField(new fields.StringField(), { initial: [] })
    schema.dr = new fields.ArrayField(new fields.StringField(), { initial: [] })
    schema.di = new fields.ArrayField(new fields.StringField(), { initial: [] }) // damage immune

    return schema
  }

  /** @override Augments the actor source data with calculated/derived data. */
  prepareDerivedData() {
    super.prepareDerivedData()
    // Records every carry load / capacity bonus applied below (and in subclasses) via
    // addCarryLoadModifier(), so the Carry Load breakdown dialog can explain where the numbers
    // come from. Anything in these fields not recorded here (e.g. Active Effects) is shown there
    // as "Active effects / other".
    if (this.carryLoad) {
      this.carryLoadSources = { modifiers: [], modifiersMax: [] }
    }
    this.abilities.str.img = '/systems/arcane-arcade-fallout/assets/perk-clips/strength.webp'
    this.abilities.per.img = '/systems/arcane-arcade-fallout/assets/perk-clips/perception.webp'
    this.abilities.end.img = '/systems/arcane-arcade-fallout/assets/perk-clips/endurance.webp'
    this.abilities.cha.img = '/systems/arcane-arcade-fallout/assets/perk-clips/charisma.webp'
    this.abilities.int.img = '/systems/arcane-arcade-fallout/assets/perk-clips/intelligence.webp'
    this.abilities.agi.img = '/systems/arcane-arcade-fallout/assets/perk-clips/agility.webp'
    this.abilities.lck.img = '/systems/arcane-arcade-fallout/assets/perk-clips/luck.webp'

    if (this.type == "npc") {
      this.health.effectiveMax = this.health.max + (this.health.temp ?? 0)
      this.health.damage = this.health.max - this.health.value
      this.stamina.effectiveMax = this.stamina.max + (this.stamina.temp ?? 0)
      this.stamina.damage = this.stamina.max - this.stamina.value
    }
    this.caps = Math.floor(this.caps)
    this.xp = Math.floor(this.xp)
    this.partyNerve.value = this.partyNerve.base + this.partyNerve.modifiers

    this.applyArmorUpgrades()
    this.applyPowerArmorUpgrades()
    this.applyIntoxication()
  }

  /**
   * Buzzed / Drunk / Hammered / Wasted, hardcoded (helpers/intoxication.mjs) instead of Active Effects.
   * Applies the advantage counters and, for characters, the stamina bonus (stamina.max is computed
   * later in data/character.mjs from boostMax). The AP and d20 penalties are applied where AP max and
   * penaltyTotal are computed (data/character.mjs, data/npc.mjs) using this.intoxication.
   */
  applyIntoxication() {
    const fx = getIntoxicationEffects(this.parent)
    this.intoxication = fx
    if (!fx.level) return
    for (const [ability, value] of Object.entries(fx.abilityAdvantage)) {
      if (this.abilities?.[ability]) this.abilities[ability].advantage += value
    }
    for (const [skill, value] of Object.entries(fx.skillAdvantage)) {
      if (this.skills?.[skill]) this.skills[skill].advantage += value
    }
    if (this.parent?.type === 'character') this.stamina.boostMax += fx.staminaBonus
  }

  /**
   * Adds to carryLoad.modifiers / carryLoad.modifiersMax and records the source for the Carry
   * Load breakdown dialog. Use this instead of `this.carryLoad.x += n` so the dialog stays in sync.
   * @param {'modifiers'|'modifiersMax'} field
   * @param {number} amount
   * @param {string} label  shown in the dialog, e.g. "Hoarder"
   */
  addCarryLoadModifier(field, amount, label) {
    if (!this.carryLoad || !amount) return
    this.carryLoad[field] += amount
    this.carryLoadSources?.[field]?.push({ label, amount })
  }

  applyArmorUpgrades() {
    const equippedArmor = this.parent?.items?.find(
      (i) => i.type === 'armor' && i.system.itemEquipped === true,
    )
    const slots = equippedArmor?.system?.upgrade?.slots ?? []

    const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

    const tierOfUpgrade = (baseName) => {
      const pattern = new RegExp(`^${escapeRegExp(baseName)}\\s+(?:Rank\\s+)?(\\d+)$`, 'i')
      return slots.reduce((highest, slot) => {
        const normalized = (slot?.name ?? '').replace(/\s+/g, ' ').trim()
        const match = pattern.exec(normalized)
        return match ? Math.max(highest, Number(match[1])) : highest
      }, 0)
    }

    const fittedTier = tierOfUpgrade('Fitted')
    this.fittedTier = fittedTier
    if (fittedTier >= 2) {
      this.stamina.boostMax += this.level ?? 0
    }
    const hardenedTier = tierOfUpgrade('Hardened')
    if (hardenedTier >= 1) {
      this.armorClass.modifiers += [0, 1, 2, 3][hardenedTier]
    }

    const reinforcedTier = tierOfUpgrade('Reinforced')
    if (reinforcedTier >= 1) {
      this.damageThreshold.modifiers += [0, 1, 2, 4][reinforcedTier]
    }

    const leadLinedTier = tierOfUpgrade('Lead Lined')
    if (leadLinedTier >= 1) {
      this.radiationDC.modifiers -= [0, 2, 4, 6][leadLinedTier]
    }

    const pocketedTier = tierOfUpgrade('Pocketed')
    if (pocketedTier >= 1 && this.carryLoad) {
      this.addCarryLoadModifier('modifiersMax', [0, 10, 25, 50][pocketedTier], `Pocketed armor upgrade (rank ${pocketedTier})`)
    }

    const camouflageTier = tierOfUpgrade('Camouflage')
    if (camouflageTier >= 1 && this.skills?.sneak) {
      this.skills.sneak.advantage += 1
    }

    const lightTier = tierOfUpgrade('Light')
    if (lightTier >= 1) {
      this.damageThreshold.modifiers -= 1
      if (equippedArmor) {
        const sourceLoad = equippedArmor._source.system.load
        const totalLoadReduction = lightTier >= 2 ? 15 : 5
        const actualLoadReduction = Math.min(totalLoadReduction, Math.max(0, sourceLoad - 3))
        equippedArmor.system.load = sourceLoad - actualLoadReduction

        const sourceStrReq = equippedArmor._source.system.strReq.value
        equippedArmor.system.strReq.value = Math.max(0, sourceStrReq - 1)
      }
    }

    this.insulatedTier = tierOfUpgrade('Insulated')
    this.sturdyIgnoredDecayLevels = [0, 2, 4, 4][tierOfUpgrade('Sturdy')]
    this.strengthenedTier = tierOfUpgrade('Strengthened')
  }

  applyPowerArmorUpgrades() {
    const equippedPowerArmor = this.parent?.items?.find(
      (i) => i.type === 'powerArmor' && i.system.itemEquipped === true,
    )
    const paSlots = equippedPowerArmor?.system?.upgrade?.slots ?? []

    const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const tierOfPowerArmorUpgrade = (baseName) => {
      const pattern = new RegExp(`^${escapeRegExp(baseName)}\\s+(?:Rank\\s+)?(\\d+)$`, 'i')
      return paSlots.reduce((highest, slot) => {
        const normalized = (slot?.name ?? '').replace(/\s+/g, ' ').trim()
        const match = pattern.exec(normalized)
        return match ? Math.max(highest, Number(match[1])) : highest
      }, 0)
    }

    const sensorArrayTier = tierOfPowerArmorUpgrade('Sensor Array')
    if (sensorArrayTier >= 1 && this.passiveSense) {
      this.passiveSense.modifiers += [0, 5, 10, 20][sensorArrayTier]
    }

    const calibratedShocksTier = tierOfPowerArmorUpgrade('Calibrated Shocks')
    if (calibratedShocksTier >= 1 && this.carryLoad) {
      this.addCarryLoadModifier('modifiersMax', [0, 15, 30, 50][calibratedShocksTier], `Calibrated Shocks power armor upgrade (rank ${calibratedShocksTier})`)
    }

    this.prismShieldingTier = tierOfPowerArmorUpgrade('Prism Shielding')
    this.explosiveShieldingTier = tierOfPowerArmorUpgrade('Explosive Shielding')
    this.vatsMatrixOverlayTier = tierOfPowerArmorUpgrade('Vats Matrix Overlay')
    this.emergencyProtocolsTier = tierOfPowerArmorUpgrade('Emergency Protocols')
  }

  finalizeArmorUpgrades() {
    if ((this.insulatedTier ?? 0) === 1 && this.actionPoints) {
      this.actionPoints.max = Math.max(6, this.actionPoints.max - 1)
    }
  }

  finalizeCombatSequence() {
    if (!this.combatSequence) return

    if ((this.fittedTier ?? 0) >= 3) {
      if (this.combatSequence.advantage > 0) {
        this.combatSequence.modifiers += 5
      } else {
        this.combatSequence.advantage += 1
      }
    }

    // Advantage rolls 2d20 + one per Outrageous Advantage level.
    this.combatSequence.advantage > 0 ? this.combatSequence.formula = `${advantageDiceCount(this.parent)}d20kh` :
      this.combatSequence.advantage < 0 ? this.combatSequence.formula = "2d20kl" : ''
  }
}
