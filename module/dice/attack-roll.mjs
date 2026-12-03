import { applyDamageToActor } from '../helpers/damage-relay.mjs'
import { addDiceCount } from '../helpers/damage-formula.mjs'
import { placeExplosionOnThrower } from '../helpers/explosive-template.mjs'
import { hasAutomaticAdvantage, hasAutomaticDisadvantage, advantageDiceCount } from '../helpers/advantage.mjs'
import { evaluateManualRoll } from '../helpers/manual-roll.mjs'

function joinFormulaTerms(base, ...terms) {
  const extras = terms.filter((t) => t !== undefined && t !== null && t !== '' && t !== 0 && t !== '0')
  return extras.length ? `${base} + ${extras.join(' + ')}` : base
}

// Turns a getAttackBonusDetails()/getDamageBonusDetails() `sources` list into
// the HTML shown in the attack dialog's bonus tooltips (templates/actor/dialog/
// attack.hbs renders this with a triple-stash so the <br> tags survive).
function formatBonusTooltip(sources) {
  if (!sources.length) return 'No bonuses or penalties currently apply.'
  return sources
    .map((s) => `${s.label}: ${s.value > 0 ? '+' : ''}${s.value}`)
    .join('<br>')
}

export default class AttackRoll extends FormApplication {
  constructor(actor, weapon, options = {}, callback = () => { }) {
    super(actor, options)

    this.weapon = weapon
    this.actor = actor
    const hasKarmaCapAvailable = this.actor.hasKarmaCapAvailable()
    const properMaintenance = this.actor.items.find((i) => i.name == 'Proper Maintenance')
    const properMaintenanceWW = properMaintenance?.system?.wildWasteland
    const hasFanTheHammer = this.actor.items.find((i) => i.name == 'Fan the Hammer')
      && typeof weapon.system.description === 'string'
      && weapon.system.description.includes("Revolver")
    let decayValue = this.weapon.getDecayValue()
    let gunCondition = this.weapon.system.decay

    gunCondition == 0 ||
      properMaintenance && gunCondition <= 2 ||
      properMaintenance && properMaintenanceWW && gunCondition <= 5
      ? ui.notifications.warn(`${this.weapon.name} has decayed too much and is broken`) : ''

    // Sturdy and Proper Maintenance ignores the first levels of decay penalty
    if (properMaintenance && !properMaintenanceWW) {
      decayValue = Math.max(0, decayValue - 1)
    }
    if (this.hasSturdy() || properMaintenanceWW) {
      decayValue = Math.max(0, decayValue - 2)
    }

    const weaponUpgrades = Array.isArray(weapon.system.upgrades)
      ? weapon.system.upgrades
      : Object.values(weapon.system.upgrades ?? {})
    const hasOverclockedCapacitor = weaponUpgrades.some((u) => u.name === 'Overclocked Capacitor')
    const hasBoostedCapacitor = weaponUpgrades.some((u) => u.name === 'Boosted Capacitor')

    const hasAutomatic = typeof weapon.system.description === 'string' && weapon.system.description.includes('Automatic')
    const skillBonus = this.actor.getSkillBonus(this.weapon.system.skillBonus)
    // Details methods instead of a plain getAttackBonus()/getDamageBonus()
    // call: both reset system.*Bonus.modifiers as a side effect, so this has
    // to be the only place per dialog that reads them - grabbing the
    // breakdown here alongside the total, rather than asking for it again
    // later, means it still reflects the same one read.
    const attackBonusDetails = this.actor.getAttackBonusDetails(weapon)
    const damageBonusDetails = this.actor.getDamageBonusDetails(weapon)
    const attackBonus = attackBonusDetails.total
    const damageBonus = damageBonusDetails.total
    const abilityBonus = this.weapon.getAbilityBonus()
    const actorLuck = this.actor.getAbilityMod(CONFIG.FALLOUTZERO.abilities.lck.id)

    let advantageSeed = AttackRoll.ADV_MODE.NORMAL
    if (weapon.type === 'explosive') {
      const explosivesSkill = weapon.system.skillBonus
      const explosivesAbility = weapon.system.abilityMod
      const autoAdvantage = hasAutomaticAdvantage(this.actor, { skill: explosivesSkill, ability: explosivesAbility })
      const autoDisadvantage = hasAutomaticDisadvantage(this.actor, { skill: explosivesSkill, ability: explosivesAbility })
      advantageSeed =
        autoAdvantage && !autoDisadvantage
          ? AttackRoll.ADV_MODE.ADVANTAGE
          : autoDisadvantage && !autoAdvantage
            ? AttackRoll.ADV_MODE.DISADVANTAGE
            : AttackRoll.ADV_MODE.NORMAL
    }

    this.formDataCache = {
      weaponType: weapon.type,
      isExplosive: weapon.type === 'explosive',
      automaticAttack: false,
      consumesAp: true,
      skillBonus,
      attackBonus,
      attackBonusTooltip: formatBonusTooltip(attackBonusDetails.sources),
      damageBonus,
      damageBonusTooltip: formatBonusTooltip(damageBonusDetails.sources),
      abilityBonus,
      decayPenalty: weapon.type == "explosive" ? 0 : decayValue,
      actorLuck,
      actorPenalties: this.actor.system.penaltyTotal,
      totalBonus: skillBonus + attackBonus + abilityBonus - decayValue - this.actor.system.penaltyTotal + actorLuck,
      bonus: this.actor.system.boostDice,
      targeted: null,
      forceCritical: false,
      advantageMode: weapon.type === 'explosive' ? advantageSeed : (options.advantageMode ?? AttackRoll.ADV_MODE.NORMAL),
      apCost: this.weapon.system.apCost,
      totalApCost: this.getBaseApCost(),
      adjustedApCost: 0,
      ammoCost: 1,
      totalAmmoCost: 1,
      adjustedAmmoCost: 0,

      critical: {
        dice: this.getCriticalThreshold(),
        condition: this.weapon.system.critical.condition,
        formula: this.weapon.system.totalCriticalFormula,
        multiplier: this.weapon.system.totalCriticalMultiplier,
      },
      repeat: 1,
      fullAuto: false,
      hasOverclockedCapacitor,
      hasBoostedCapacitor,
      hasFanTheHammer,
      hasKarmaCapAvailable,
      hasAutomatic,
      overClocked: false,
      fanTheHammer: false,
      boosted: false,
      damages: this.weapon.system.damages.map((damage) => {
        return {
          ...damage,
          selectedDamageType: damage.type,
        }
      }),
    }


    if (this.formDataCache.consumesAp && !this.hasEnoughAp()) {
      ui.notifications.warn(`${this.actor.name} doesn't have enough AP to use ${this.weapon.name}.`)
    }

    this.onSubmitCallback = callback

    this._targetHooks = [
      { hook: 'targetToken', id: Hooks.on('targetToken', () => this._refreshTargetSummary()) },
      { hook: 'controlToken', id: Hooks.on('controlToken', () => this._refreshTargetSummary()) },
    ]

    this._minimizeActorSheet()
  }

  /** @override */
  async close(options) {
    this._targetHooks?.forEach(({ hook, id }) => Hooks.off(hook, id))
    this._targetHooks = []
    this._restoreCanvasTool()
    this._restoreActorSheet()
    return super.close(options)
  }

  _refreshTargetSummary() {
    if (this.rendered) this.render(false)
  }

  static get defaultOptions() {
    const options = super.defaultOptions

    options.classes = ['falloutzero', 'dialog', 'attack-roll']
    options.title = 'V.A.T.S'
    options.template = 'systems/arcane-arcade-fallout/templates/actor/dialog/attack.hbs'
    options.width = 'auto'
    options.height = 'auto'
    options.submitOnChange = true
    options.closeOnSubmit = false
    options.resizable = true

    return options
  }

  /* -------------------------------------------- */

  /** Advantage mode of a d20 roll. */
  static ADV_MODE = {
    NORMAL: 1,
    ADVANTAGE: 2,
    DISADVANTAGE: 3,
    HAILMARY: 4,
  }

  static TARGET_COST = {
    eyes: 5,
    head: 3,
    arm: 3,
    torso: 2,
    groin: 3,
    leg: 2,
    carried: 4,
  }

  /** Ordered die ranks a damage die can step through, low to high. */
  static DICE_RANKS = [4, 6, 8, 10, 12, 20, 100]

  async getData() {
    const data = {
      ...(await super.getData()),
      ...this.formDataCache,
    }
    data.damages = this.formDataCache.damages.map((damage) => ({
      ...damage,
      formula: this.getModifiedFormula(damage.formula),
    }))
    data.attackTargetNames = this.getAttackTargets().map((t) => t.name)
    data.areaOfEffect = this.weapon.system.areaOfEffect ?? null
    data.insufficientAp = this.formDataCache.consumesAp && !this.hasEnoughAp()
    return data
  }

  getAttackTargets() {
    return Array.from(game.user.targets)
  }

  getDice() {
    const advantageMode = Number(this.formDataCache.advantageMode)
    // Advantage rolls 2d20 + one per Outrageous Advantage level.
    const diceCount = advantageMode === AttackRoll.ADV_MODE.ADVANTAGE
      ? advantageDiceCount(this.actor)
      : advantageMode === AttackRoll.ADV_MODE.DISADVANTAGE
        ? 2
        : 1
    const diceSuffix =
      AttackRoll.ADV_MODE.ADVANTAGE === advantageMode
        ? 'kh'
        : AttackRoll.ADV_MODE.DISADVANTAGE === advantageMode
          ? 'kl'
          : ''
    return `${diceCount}d20${diceSuffix}`
  }

  renderTargetedDialog() {
    const dlg = new Dialog(
      {
        title: `Choose target`,
        content: {},
        buttons: {
          close: {
            label: 'Close',
          },
        },
        render: (html) => {
          const buttons = html[0].querySelectorAll('button')
          buttons.forEach((button) => {
            button.addEventListener('click', (e) => {
              var audio = new Audio('systems/arcane-arcade-fallout/assets/sounds/vats/ui_vats_selecttargetpart.wav');
              audio.play();
              const targetedAp = this.getTargetedApCost(e.target.name)
              this.formDataCache.targeted = {
                target: e.target.name,
                cost: targetedAp,
              }
              this.formDataCache.totalApCost = this.getBaseApCost() + targetedAp
              this.render()
              dlg.close()
            })
          })
        },
      },
      {
        template: 'systems/arcane-arcade-fallout/templates/actor/dialog/targeted-attack.hbs',
        width: 500,
        height: 500,
        resizable: true,
      },
    ).render(true)
  }

  activateListeners($html) {
    const form = $html[0]
    form.addEventListener('change', (e) => {
      Object.assign(this.formDataCache, this._getSubmitData())
      this.render()
    })

    form.querySelectorAll('[data-toggle-override]').forEach((toggleButton) => {
      toggleButton.addEventListener('click', (e) => {
        const { toggleOverride } = e.currentTarget.dataset
        if (toggleOverride === 'ap') {
          this.formDataCache.overrideAp = !this.formDataCache.overrideAp
        } else if (toggleOverride === 'ammo') {
          this.formDataCache.overrideAmmo = !this.formDataCache.overrideAmmo
        }
        this.render()
      })
    })

    form.addEventListener('change', (e) => {
      Object.assign(this.formDataCache, this._getSubmitData())
      this.render()
    })

    form.querySelectorAll('[data-override-ap]').forEach((overrideButton) => {
      overrideButton.addEventListener('click', (e) => {
        const { overrideAp } = e.currentTarget.dataset
        if (overrideAp === 'inc') {
          this.formDataCache.adjustedApCost++
        } else if (overrideAp === 'dec' && this.formDataCache.adjustedApCost > 0) {
          this.formDataCache.adjustedApCost--
        }
        this.render()
      })
    })
    form.querySelectorAll('[data-override-ammo]').forEach((overrideButton) => {
      overrideButton.addEventListener('click', (e) => {
        const { overrideAmmo } = e.currentTarget.dataset
        if (overrideAmmo === 'inc') {
          this.formDataCache.adjustedAmmoCost++
        } else if (overrideAmmo === 'dec' && this.formDataCache.adjustedAmmoCost > 0) {
          this.formDataCache.adjustedAmmoCost--
        }
        this.render()
      })
    })

    const addTarget = form.querySelector('[data-add-target]')
    addTarget?.addEventListener('click', () => this.renderTargetedDialog())

    const removeTarget = form.querySelector('[data-remove-target]')
    removeTarget?.addEventListener('click', () => {
      this.formDataCache.targeted = null
      this.formDataCache.totalApCost = this.getBaseApCost()
      this.render()
    })

    const selectTargets = form.querySelector('[data-select-targets]')
    selectTargets?.addEventListener('click', () => this._onSelectTargets())

    const placeExplosion = form.querySelector('[data-place-explosion]')
    placeExplosion?.addEventListener('click', () => this._onPlaceExplosion())

    const closeButton = form.querySelector('[data-close]')
    closeButton?.addEventListener('click', this.close())
  }

  _onSelectTargets() {
    this._activateTargetTool()
    ui.notifications.info(`Target tool active - click token(s) on the canvas to target them, then roll here.`)
  }

  _activateTargetTool() {
    try {
      canvas.tokens?.activate({ tool: 'target' })
    } catch (err) {
      console.warn('AttackRoll: could not switch the canvas to the target tool automatically.', err)
    }
  }

  _minimizeActorSheet() {
    const sheet = this.actor.sheet
    if (!sheet?.rendered) return
    sheet._falloutzeroAttackMinimizeCount = (sheet._falloutzeroAttackMinimizeCount ?? 0) + 1
    if (sheet._falloutzeroAttackMinimizeCount > 1) return
    try {
      sheet._falloutzeroSavedPosition = foundry.utils.deepClone(sheet.position)
      sheet.minimize()
    } catch (err) {
      console.warn('AttackRoll: could not minimize the actor sheet.', err)
    }
  }

  _restoreActorSheet() {
    const sheet = this.actor.sheet
    if (!sheet?._falloutzeroAttackMinimizeCount) return
    sheet._falloutzeroAttackMinimizeCount -= 1
    if (sheet._falloutzeroAttackMinimizeCount > 0) return
    const savedPosition = sheet._falloutzeroSavedPosition
    delete sheet._falloutzeroSavedPosition
    try {
      Promise.resolve(sheet.maximize()).then(() => {
        if (savedPosition) sheet.setPosition(savedPosition)
      })
    } catch (err) {
      console.warn('AttackRoll: could not restore the actor sheet.', err)
    }
  }

  _restoreCanvasTool() {
    try {
      canvas.tokens?.activate({ tool: 'select' })
    } catch (err) {
      // Best-effort only - nothing to do if this fails.
    }
  }

  async _onPlaceExplosion() {
    const originToken = this.actor.getActiveTokens()[0] ?? null
    const aoe = this.weapon.system.areaOfEffect ?? { full: 0, half: null }
    const created = await placeExplosionOnThrower(originToken, aoe)
    if (!created) {
      ui.notifications.warn(
        `${this.weapon.name} has no Area of Effect radius set, or there's no token on the canvas to center it on.`,
      )
      return
    }
    this._explosiveTemplateId = created.id
    this._activateTemplateTool()
  }

  _activateTemplateTool() {
    try {
      canvas.templates?.activate({ tool: 'circle' })
    } catch (err) {
      console.warn('AttackRoll: could not switch the canvas to the template tool automatically.', err)
    }
  }

  getBaseApCost() {
    return this.weapon.system.totalApCost ?? this.weapon.system.apCost ?? 0
  }

  getTargetedApCost(target) {
    let deadEye = this.actor.items.find((i) => i.name == 'Deadeye')
    target == 'head' && deadEye ? attackBonus += 2 * deadEye.system.quantity : ''
    const isMelee = this.weapon.type === 'meleeWeapon'
    let apCost = AttackRoll.TARGET_COST?.[target] ?? 0
    const triggerDiscipline = this.actor.items.find((i) => i.name == 'Trigger Discipline')
    if (triggerDiscipline) {
      apCost -= 1
      triggerDiscipline.system.wildWasteland ? apCost -= 1 : ''
    }
    if (isMelee) {
      apCost -= 2
    }

    const vatsMatrixOverlayTier = this.actor.system.vatsMatrixOverlayTier ?? 0
    if (vatsMatrixOverlayTier >= 1) {
      apCost -= [0, 1, 2, 2][vatsMatrixOverlayTier]
    }
    return apCost > 0 ? apCost : 1
  }

  getTargetedDamage(formula) {
    let newDice
    const [diceCount, ...rest] = formula
    switch (this.formDataCache.targeted?.target) {
      case 'head':
        return `${Number(diceCount) + 1}${rest.join('')}`
      case 'arm':
      case 'leg':
        newDice = Number(diceCount) - 1
        newDice < 1 ? newDice = 1 : ''
        return `${newDice}${rest.join('')}`
      case 'carried':
        return 0
      default:
        return formula
    }
  }

  // True if `text` appears in the weapon's description or bonusProperties.
  hasProperty(text) {
    const { description, bonusProperties } = this.weapon.system
    const inDescription = typeof description === 'string' && description.includes(text)
    const inBonusProperties = typeof bonusProperties === 'string' && bonusProperties.includes(text)
    return inDescription || inBonusProperties
  }

  hasBonusProperty(text) {
    const { bonusProperties } = this.weapon.system
    return typeof bonusProperties === 'string' && bonusProperties.includes(text)
  }

  hasDestructive() {
    return this.hasProperty('Destructive')
  }

  hasWeighted() {
    return this.hasProperty('Weighted')
  }

  hasSturdy() {
    return this.hasProperty('Sturdy')
  }

  hasUpgraded() {
    return this.hasProperty('Upgraded')
  }

  stepFormula(formula, steps) {
    if (!formula) return formula
    const ranks = AttackRoll.DICE_RANKS
    return formula.replace(/(\d+)d(\d+)/gi, (match, diceCount, dieSize) => {
      const currentIndex = ranks.indexOf(Number(dieSize))
      const baseIndex = currentIndex === -1 ? 0 : currentIndex
      const newIndex = Math.min(Math.max(baseIndex + steps, 0), ranks.length - 1)
      return `${diceCount}d${ranks[newIndex]}`
    })
  }

  applyDestructive(formula) {
    const qualifies = this.hasDestructive() || this.hasWeighted()
    if (!qualifies || !formula) return formula
    return formula.replace(/(\d+)d(\d+)(?!min)/gi, (match, diceCount, dieSize) => `${diceCount}d${dieSize}min2`)
  }

  getModifiedFormula(formula) {
    let result = formula
    if (this.hasBonusProperty('DMG Dice Up')) result = this.stepFormula(result, 1)
    if (this.hasBonusProperty('DMG Die Down')) result = this.stepFormula(result, -1)
    result = addDiceCount(result, this.getEmpoweredEnergyRanks())
    return this.applyDestructive(result)
  }


  getEmpoweredEnergyRanks() {
    if (!this.hasProperty('Energy Weapon')) return 0
    const empoweredEnergy = this.actor.items.find((i) => i.name === 'Empowered Energy')
    return empoweredEnergy?.system?.quantity ?? 0
  }

  getFlavor(target, hit, diceRoll) {
    let flavor = ''
    if (this.weapon.type === 'explosive') {
      const explosive = this.weapon.name 
      diceRoll < 2 ? flavor = `KABOOM! ${explosive} EXPLODED IN YOUR HAND!` :
        diceRoll == 2 ? flavor = `KABOOM! ${explosive} detonated halfway to the target!` :
          diceRoll > 2 && diceRoll < 15 ? flavor = `KABOOM! ${explosive} will detonate at the start of your next turn!` :
            flavor = `KABOOM! ${explosive} detonates at the end of your turn!`
    return flavor
    } else {
      flavor = hit ? `BOOM! Attack hits with ${this.weapon.name}` : `BOOM! Attack with ${this.weapon.name}`
    }

    if (!target) {
      return flavor
    }

    if (target === 'carried') {
      flavor += ` aiming for the carried item`
    } else {
      flavor += ` aiming for the ${target}`
    }

    return flavor
  }

  /** Notifies the Automated Animations module of this attack via the aa.workflow hook. */
  triggerAutomatedAnimation(hit, hitTargets) {
    const sourceToken = this.actor.getActiveTokens()[0]
    if (!sourceToken) return
    Hooks.callAll('aa.workflow', sourceToken, this.weapon, {
      targets: this.getAttackTargets(),
      hitTargets: hitTargets ?? [],
      hit: hit === true,
    })
  }

  /** Returns this weapon's critical threshold, adjusted for the actor's crit mod. */
  getCriticalThreshold() {
    let critMod = this.actor.system.critMod ?? 0
    this.weapon.system.description.includes("shotgun") ?
      critMod += Math.floor(this.actor.system.abilities.lck.mod / 2) : critMod
    return this.weapon.system.critical.diceFinal - (critMod)
  }

  /** Returns each targeted token's AC and whether this roll hits it. */
  getTargetHitResults(roll, isCritical) {
    return this.getAttackTargets().map((token) => {
      const ac = token.actor?.system?.armorClass?.value ?? 10
      return { token, ac, hit: isCritical || roll.total >= ac }
    })
  }

  /** Applies an already-rolled damage message's damage to each given token. */
  async applyDamageToHitTokens(damageMessage, hitTokens) {
    const damages = damageMessage?.applicationDamages
    if (!damages) return

    for (const token of hitTokens) {
      if (!token.actor) continue
      await applyDamageToActor(token.actor, damages, { multiplier: 1 })
    }
  }

  getFinalApCost() {
    this.formDataCache.automaticAttack ? this.formDataCache.totalApCost = 0 : ''
    if (this.formDataCache.overrideAp) {
      return this.formDataCache.adjustedApCost
    }

    return this.formDataCache.totalApCost
  }

  /** Read-only check: can the actor currently afford this weapon's AP cost? */
  hasEnoughAp() {
    if (!this.actor.inCombat) return true
    const cost = Number(this.getFinalApCost())
    const safeCost = Number.isFinite(cost) ? cost : 0
    return Number(this.actor.system.actionPoints.value) - safeCost >= 0
  }

  getFinalAmmoCost() {
    if (this.formDataCache.overrideAmmo) {
      return this.formDataCache.adjustedAmmoCost
    }
    return this.formDataCache.overClocked ? 3 : this.formDataCache.boosted ? 2 : 1
  }

  /** Combines all damage formulas with the targeted adjustment. */
  getCombinedDamageFormula() {
    return this.weapon.system.damages.reduce((total, damage, index) => {
      const formula = this.getModifiedFormula(damage.formula)
      if (index === 0) {
        total += this.getTargetedDamage(formula)
      } else {
        total += `+ ${this.getTargetedDamage(formula)}`
      }
      return total
    }, '')
  }

  getFinalCritical() {
    const baseCritFormula = this.weapon.system.totalCriticalFormula
    const baseCritMultiplier = this.weapon.system.totalCriticalMultiplier
    const bonusProperties = this.weapon.system.bonusProperties

    let finalCritFormula = baseCritFormula
    let finalCritMultiplier = baseCritMultiplier

    if (this.actor.type != "npc") {
      const finesse = this.actor.items.find((i) => i.name == 'Finesse')
      if (finesse) {
        const critBonus = finesse.system.wildWasteland ? 2 : 1
        if (baseCritFormula) {
          const [diceCount, diceSize] = baseCritFormula.split('d')
          finalCritFormula = `${Number(diceCount) + critBonus}d${diceSize}`
        }
        if (baseCritMultiplier > 1) {
          finalCritMultiplier = baseCritMultiplier + critBonus
        }
      }
      if (bonusProperties.includes("Double Crit DMG")) {
        finalCritMultiplier *= 2
      }
    }

    finalCritFormula = this.applyDestructive(finalCritFormula)

    return { formula: finalCritFormula, multiplier: finalCritMultiplier }
  }

  async performRoll() {
    if (this.formDataCache.consumesAp) {
      const canAfford = await this.actor.applyApCost(this.getFinalApCost())
      if (!canAfford) return
    }

    if (this.weapon.system.ammo.assigned) {
      const canAfford = this.weapon.applyAmmoCost(this.getFinalAmmoCost())
      if (!canAfford) return
    }

    if (this.weapon.type == "explosive") {
      let Qty = this.weapon.system.quantity
      Qty = Qty - 1
      await this.weapon.update({ 'system.quantity': Qty })
    }

    let {
      automaticAttack,
      skillBonus,
      attackBonus,
      damageBonus,
      abilityBonus,
      decayPenalty,
      actorLuck,
      actorPenalties,
      bonus,
      bonusdamage,
      fullAuto,
      overClocked,
      boosted,
    } = this.formDataCache

    if (overClocked) damageBonus += 4
    if (boosted) damageBonus += 2

    // Generate damage rolls
    automaticAttack ? abilityBonus = 0 : ''
    const damageRolls = this.formDataCache.damages.map((damage) => {
      const baseFormula = this.getModifiedFormula(damage.formula)
      const withBonuses = joinFormulaTerms(baseFormula, damageBonus, bonusdamage)
      return {
        type: damage.selectedDamageType,
        weapon: this.weaponType,
        formula: this.formDataCache.targeted ? this.getTargetedDamage(withBonuses) : withBonuses,
      }
    })

    const finalCritical = this.getFinalCritical()
    const criticalRolls = this.formDataCache.damages.map((damage, index) => {
      const baseFormula = this.getTargetedDamage(this.getModifiedFormula(damage.formula))
      const multiplied = index === 0
        ? joinFormulaTerms(baseFormula, finalCritical.formula, abilityBonus)
        : baseFormula
      return {
        type: damage.selectedDamageType,
        weapon: this.weaponType,
        formula: `(${multiplied}) * ${finalCritical.multiplier || 1}`,
      }
    })
    if (this.weapon.system.autoHit) {
      const isCritical = this.formDataCache.forceCritical === true

      const message = await getDocumentClass('ChatMessage').create({
        speaker: ChatMessage.getSpeaker({ actor: this.actor }),
        flavor: `${this.weapon.name} hits automatically!`,
        rollMode: game.settings.get('core', 'rollMode'),
        'flags.falloutzero': {
          type: 'attack',
          itemId: this.weapon.id,
          targeted: this.formDataCache.targeted,
          damage: {
            rolls: damageRolls,
            damageBonus,
            isCritical,
            criticalCondition: this.weapon.system.critical.condition,
            critical: `(${joinFormulaTerms(this.getCombinedDamageFormula(), finalCritical.formula, abilityBonus)}) * ${finalCritical.multiplier || 1}`,
            criticalRolls,
          },
        },
      })

      this.triggerAutomatedAnimation(true, this.getAttackTargets())

      const autoHitDamageMessage = isCritical
        ? await message._onRollCriticalDamage()
        : await message._onRollDamage()

      await this.applyDamageToHitTokens(autoHitDamageMessage, this.getAttackTargets())
      return message
    }
    if (this.weapon.type === 'explosive') {
      const armDC = Number(this.weapon.system.armDC)
      if (Number.isFinite(armDC) && armDC > 0) {
        return this.performPlacedExplosiveArm({ armDC, skillBonus, abilityBonus, damageBonus, damageRolls })
      }
    }

    // Roll to hit
    const rollBonusTotal = Number(skillBonus + attackBonus + abilityBonus + actorLuck + Number(bonus) - actorPenalties - decayPenalty)

    const roll = new Roll(
      `${this.getDice()} + ${rollBonusTotal}`,
      this.actor.getRollData(),
    )

    await evaluateManualRoll(roll, {
      actor: this.actor,
      title: `${this.actor.name}: ${this.weapon.name} ${this.weapon.type === 'explosive' ? 'Throw' : 'Attack'}`,
      flavor: this.weapon.type === 'explosive' ? `Throwing ${this.weapon.name}.` : `Attack roll to hit with ${this.weapon.name}.`,
    })

    if (this.weapon.type === 'explosive') {
      const flavor = this.getFlavor(null, null, roll.total) || ''
      const attackMessage = await roll.toMessage({
        speaker: ChatMessage.getSpeaker({ actor: this.actor }),
        flavor,
        rollMode: game.settings.get('core', 'rollMode'),
        'flags.falloutzero': {
          type: 'attack',
          itemId: this.weapon.id,
          abilityBonus,
          damage: {
            rolls: damageRolls,
            damageBonus,
          },
        },
      })

      if (roll.total <= 1 && !this._explosiveTemplateId) {
        const originToken = this.actor.getActiveTokens()[0] ?? null
        const aoe = this.weapon.system.areaOfEffect ?? { full: 0, half: null }
        await placeExplosionOnThrower(originToken, aoe)
      }

      return roll
    }

    const naturalCritical = roll.dice[0].total >= this.getCriticalThreshold()
    const hitResults = this.getTargetHitResults(roll, naturalCritical)
    const hitSummary = hitResults.length
      ? `<div class="hit-results">${hitResults
          .map((r) => `<div>${r.hit ? 'Hits' : 'Misses'} ${r.token.name}</div>`)
          .join('')}</div>`
      : ''
    const anyHit = hitResults.length ? hitResults.some((r) => r.hit) : null

    const attackTooltip = `
    <div>
      <div>Skill bonus: ${skillBonus}</div>
      <div>Perks bonus: ${attackBonus}</div>
      <div>Ability bonus: ${abilityBonus}</div>
      <div>Luck bonus: ${actorLuck}</div>
      ${bonus ? `<div>Other bonus: ${bonus}</div>` : ''}
      <div>Penalties total: ${actorPenalties}</div>
      <div>Weapon decay: ${decayPenalty}</div>
      <hr />
      <div>Bonus Total: ${rollBonusTotal}</div>
    </div>
  `

    // Display roll-to-hit chat message
    const attackMessage = await roll.toMessage({
      speaker: ChatMessage.getSpeaker({ actor: this.actor }),
      flavor: (this.getFlavor(this.formDataCache.targeted?.target, anyHit, roll.total) || '') + hitSummary,
      rollMode: game.settings.get('core', 'rollMode'),
      'flags.falloutzero': {
        type: 'attack',
        itemId: this.weapon.id,
        tooltip: attackTooltip,
        abilityBonus,
        targeted: this.formDataCache.targeted,
        hit: anyHit,
        damage: {
          rolls: damageRolls,
          damageBonus,
          isCritical: naturalCritical,
          forceCritical: this.formDataCache.forceCritical === true,
          criticalCondition: this.weapon.system.critical.condition,
          critical: `(${joinFormulaTerms(this.getCombinedDamageFormula(), finalCritical.formula, abilityBonus)}) * ${finalCritical.multiplier || 1}`,
          criticalRolls,
        },
      },
    })

    const hitTokens = hitResults.filter((r) => r.hit).map((r) => r.token)
    this.triggerAutomatedAnimation(anyHit, hitTokens)
    const rollsCriticalDamage = naturalCritical || this.formDataCache.forceCritical === true
    if (hitTokens.length) {
      const damageMessage = rollsCriticalDamage
        ? await attackMessage._onRollCriticalDamage()
        : await attackMessage._onRollDamage()
      await this.applyDamageToHitTokens(damageMessage, hitTokens)
    }

    return roll
  }

  /**
   * Arms a placed explosive (armDC > 0), per the rulebook's "Arming a Placed
   * Explosive" rule: succeed an explosives skill check at DC 10 + the item's
   * Arm DC bonus, or it detonates immediately on whoever's arming it.
   * Automatic success - no roll at all - when the actor's explosives skill
   * bonus already meets or beats the Arm DC bonus outright.
   *
   * Replaces the thrown-explosive detonation-timing roll entirely for these
   * items. Everything downstream of that - the blast template, and the
   * manual "Roll damage" / "Apply" once the GM decides it's triggered - is
   * unchanged and shared with thrown explosives: success or failure, the
   * explosive still just sits there (armed, or already gone off) until the
   * GM rolls and applies its damage, same as this system already does for
   * every other explosive and weapon.
   */
  async performPlacedExplosiveArm({ armDC, skillBonus, abilityBonus, damageBonus, damageRolls }) {
    const dc = 10 + armDC
    // The rulebook's "explosives skill bonus" here includes the item's own
    // ability modifier (abilityBonus - Perception by default, but whatever
    // this item's system.abilityMod is set to - it's GM-editable per item),
    // same as every other skill-adjacent roll bonus in this system is a
    // skill-bonus-plus-ability-mod combination, not the bare skill bonus.
    const abilityLabel = CONFIG.FALLOUTZERO.abilities[this.weapon.system.abilityMod]?.label ?? this.weapon.system.abilityMod
    const explosivesCheckBonus = skillBonus + abilityBonus
    const messageData = {
      speaker: ChatMessage.getSpeaker({ actor: this.actor }),
      rollMode: game.settings.get('core', 'rollMode'),
      'flags.falloutzero': {
        type: 'attack',
        itemId: this.weapon.id,
        abilityBonus,
        damage: {
          rolls: damageRolls,
          damageBonus,
        },
      },
    }

    let message
    if (explosivesCheckBonus >= armDC) {
      // Automatic success - the rulebook's own shortcut, not derived from
      // the roll math below (a 1d20+explosivesCheckBonus roll could still
      // miss DC 10+armDC even when explosivesCheckBonus >= armDC; this is a
      // stated exception).
      messageData.flavor =
        `${this.weapon.name} is armed! Explosives skill bonus ${explosivesCheckBonus} (${skillBonus} skill + ${abilityBonus} ` +
        `${abilityLabel}) automatically meets or beats this placed explosive's Arm DC bonus of ${armDC} - no roll needed.`
      message = await getDocumentClass('ChatMessage').create(messageData)
    } else {
      const diceFormula = this.getDice()
      const roll = new Roll(`${diceFormula} + ${explosivesCheckBonus}`, this.actor.getRollData())
      await evaluateManualRoll(roll, {
        actor: this.actor,
        title: `${this.actor.name}: Arm ${this.weapon.name}`,
        flavor: `Explosives check to arm ${this.weapon.name} (DC ${dc}).`,
      })
      const success = roll.total >= dc
      messageData.flavor = success
        ? `${this.weapon.name} arming check: rolled a total of ${roll.total} (${diceFormula} + ${skillBonus} skill + ${abilityBonus} ${abilityLabel}) vs DC ${dc} (10 + ${armDC} Arm DC bonus). Success - the explosive is armed!`
        : `${this.weapon.name} arming check: rolled a total of ${roll.total} (${diceFormula} + ${skillBonus} skill + ${abilityBonus} ${abilityLabel}) vs DC ${dc} (10 + ${armDC} Arm DC bonus). Failure - it detonates immediately!`
      message = await roll.toMessage(messageData)
    }

    // Place the blast template on the armer either way - success leaves it
    // armed where they placed it, failure means it just went off on them -
    // same as the existing thrown-explosive "exploded in your hand" case,
    // the GM rolls and applies damage from the template manually either way.
    if (!this._explosiveTemplateId) {
      const originToken = this.actor.getActiveTokens()[0] ?? null
      const aoe = this.weapon.system.areaOfEffect ?? { full: 0, half: null }
      await placeExplosionOnThrower(originToken, aoe)
    }

    return message
  }

  async _updateObject(event, formData) {
    Object.assign(this.formDataCache, formData)

    if (event.type !== 'submit') {
      this.render()
      return
    }

    if (this.formDataCache.consumesAp && !this.hasEnoughAp()) {
      this.close()
      return
    }

    if (this.formDataCache.fanTheHammer) {
      if (!this.actor.hasKarmaCapAvailable()) {
        ui.notifications.warn('No Karma Caps available to Fan The Hammer!')
        this.formDataCache.fanTheHammer = false
        this.render()
        return
      }
      if (this.actor.system.actionPoints.value < 10) {
        ui.notifications.warn('Not enough AP to Fan The Hammer!')
        this.formDataCache.fanTheHammer = false
        this.render()
        return
      }
      this.actor.flipLastKarmaCap()
      this.formDataCache.fullAuto = true
      this.formDataCache.overrideAp = true
      this.formDataCache.adjustedApCost = 10
    }

    let repeat = this.formDataCache.repeat || 1
    this.formDataCache.fullAuto ? repeat = 20 : ''

    for (let i = 0; i < repeat; i++) {
      let actionPoints = this.actor.system.actionPoints.value
      let APCost = this.getFinalApCost()
      let ammoAvailable = this.weapon.system.ammo.capacity.value
      let fireStatus = true

      if (actionPoints < APCost) {
        ui.notifications.notify("AP Depleted")
        fireStatus = false
        i = 999
      }
      if (ammoAvailable < 1 && this.weapon.type == "rangedWeapon") {
        ui.notifications.notify("Ammo Depleted")
        fireStatus = false
        i = 999
      }
      if (fireStatus == true) {
        await this.performRoll()
      }

      if (this.formDataCache.fanTheHammer && i === 0) {
        this.formDataCache.adjustedApCost = 0
      }
    }

    let blocking = this.actor.items.find((i) => i.name == "Blocking")
    blocking ? blocking.delete() : ''
    this.onSubmitCallback()
    this.close()
  }
}
