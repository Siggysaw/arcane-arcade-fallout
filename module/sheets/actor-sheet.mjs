import { FALLOUTZERO } from '../config.mjs'
import { onManageActiveEffect, prepareActiveEffectCategories } from '../helpers/effects.mjs'
import { addDiceCount } from '../helpers/damage-formula.mjs'
import SkillRoll from '../dice/skill-roll.mjs'
import { evaluateManualRoll } from '../helpers/manual-roll.mjs'
import { advantageDiceCount } from '../helpers/advantage.mjs'
import PerkListApplication from '../applications/components/perk-list.mjs'
import ChemApplication from '../applications/components/chem-application.mjs'
import { getSprintApCost } from '../helpers/movement.mjs'
import { getLinkedEffects } from '../helpers/linked-effects.mjs'

// Empowered Energy perk: bumps displayed weapon damage dice on the Combat tab per rank.
function applyEmpoweredEnergy(item, ranks) {
  if (!ranks) return
  const { description, bonusProperties } = item.system
  const isEnergyWeapon =
    (typeof description === 'string' && description.includes('Energy Weapon')) ||
    (typeof bonusProperties === 'string' && bonusProperties.includes('Energy Weapon'))
  if (!isEnergyWeapon) return
  item.system.damages = item.system.damages.map((d) => ({ ...d, formula: addDiceCount(d.formula, ranks) }))
}

/** Extends the basic ActorSheet with some very simple modifications. */
export default class FalloutZeroActorSheet extends ActorSheet {
  /** @override */
  static get defaultOptions() {
    return foundry.utils.mergeObject(super.defaultOptions, {
      classes: ['falloutzero', 'sheet', 'actor'],
      width: 850,
      height: 950,
      tabs: [
        {
          navSelector: '.sheet-tabs',
          contentSelector: '.sheet-body',
          initial: 'status',
        },
      ],
    })
  }

  /** @override */
  get template() {
    return `systems/arcane-arcade-fallout/templates/actor/actor-${this.actor.type}-sheet.hbs`
  }

  /* -------------------------------------------- */

  /** @override */
  getData() {
    // Base sheet data: actor, items, effects, and whether the sheet is editable.
    const context = super.getData()

    // Use a safe clone of the actor data for further operations.
    const actorData = context.data

    // Add the actor's data to context.data for easier access, as well as flags.
    context.system = actorData.system

    // The clone only keeps schema fields, so the derived Blocking bonus has to come from the live actor.
    const blockingDt = this.actor.system.damageThreshold?.blocking ?? 0
    context.blockingDt = blockingDt
      ? {
          bonus: blockingDt.signedString?.() ?? String(blockingDt),
          total: Math.max((this.actor.system.damageThreshold.value ?? 0) + blockingDt, 0),
        }
      : null
    context.flags = actorData.flags

    // Prepare character data and items.
    if (actorData.type == 'character') {
      this._prepareItems(context)
      this._prepareCharacterData(context)
    }

    // Prepare NPC data and items.
    if (actorData.type == 'npc') {
      this._prepareItems(context)
    }

    context.rangedWeapons = context.rangedWeapons.map((item) => {
      item.visible = context.system.showEquipped || item.system.itemEquipped;
      return item;
    });

    context.meleeWeapons = context.meleeWeapons.map((item) => {
      item.visible = context.system.showEquipped || item.system.itemEquipped;
      return item;
    });

    const VaultTec = game.settings.get(CONFIG.FALLOUTZERO.systemId, 'VaultTec')
    const Language = game.settings.get('core', 'language')
    const PlaySounds = game.settings.get(CONFIG.FALLOUTZERO.systemId, 'PlaySounds')
    const ManualGroupSneak = game.settings.get(CONFIG.FALLOUTZERO.systemId, 'GroupSneak')
    const ManualPartyNerve = game.settings.get(CONFIG.FALLOUTZERO.systemId, 'PartyNerve')
    const KeepZeroes = game.settings.get(CONFIG.FALLOUTZERO.systemId, 'KeepZeroes')

    if (actorData.system.health.value < 1 && !actorData.system.downed) {
      this.actor.update({ 'system.actionPoints.value': 4 })
      this.actor.update({ 'system.downed': true })
    }
    if (actorData.system.health.value > 0 && actorData.system.downed) {
      this.actor.update({ 'system.actionPoints.value': actorData.system.actionPoints.max })
      this.actor.update({ 'system.downed': false })
    }

    // Delete Zeroed Items
    const toDelete = [
      'junkItem',
      'material',
      'medicine',
      'miscItem',
      'foodAnddrink',
      'armorUpgrade',
      'chem',
    ]

    let zeroes = actorData.items.filter((i) => i.system.quantity == 0)
    for (let zero of zeroes) {
      let zeroID = zero._id
      if (toDelete.includes(zero.type)) {
        let item = this.actor.items.get(zeroID)
        // So GMs can't accidentally delete a player's items by opening their sheet
        !KeepZeroes && game.user.role < 3 ? item.delete() : ''
      }
    }

    // Calculate Carry Load — shared with the Carry Load breakdown dialog so they always agree.
    if (actorData.system.carryLoad) {
      const carryLoad = this.actor.getCarryLoadBreakdown()
      actorData.system.carryLoad.base = carryLoad.base
      actorData.system.carryLoad.value = carryLoad.value
      actorData.system.carryLoad.max = carryLoad.capacity.max
    }

    // Fire-and-forget; don't block getData's synchronous return
    this._syncOverloadedCondition(actorData)

    //Set Group Sneak and Party Nerve
    const characterList = game.actors.filter((entries) => entries.type === 'character')
    const activeCharacterList = characterList.filter(
      (FalloutZeroActor) => FalloutZeroActor.system.activePartymember === true,
    )
    let charismaModtotal = 0
    let groupSneaktotal = 0
    for (let character of activeCharacterList) {
      charismaModtotal += character.system.abilities.cha.mod
      groupSneaktotal +=
        character.system.skills.sneak.base +
        character.system.skills.sneak.modifiers +
        character.system.abilities.agi.mod +
        character.getAbilityMod(CONFIG.FALLOUTZERO.abilities.lck.id)
    }
    const activePlayercount = activeCharacterList.length
    let partyNerve = Math.floor(charismaModtotal / 2)
    this.actor.update({ 'system.partyNerve.base': partyNerve })
    ManualPartyNerve > 0 ? actorData.system.partyNerve.base = ManualPartyNerve : '' 
    ManualGroupSneak > 0 ? actorData.system.groupSneak.base = ManualGroupSneak : actorData.system.groupSneak.base = Math.floor(groupSneaktotal / activePlayercount)

    //Remove Imported error for Agent Fuse NPCs
    actorData.system.properties.replace("Comma", ",")

    //PowerArmor Setup
    const PowerArmor = actorData.items.filter((i) => i.type == 'powerArmor').filter((i) => i.system.itemEquipped === true)
    if (PowerArmor.length > 0) {
      const ArmorID = PowerArmor[0]._id
      this.actor.PowerArmorHealth(ArmorID)
    }
    // Add roll data for TinyMCE editors.
    context.rollData = context.actor.getRollData()

    // Prepare active effects
    context.effects = prepareActiveEffectCategories(
      // A generator that returns all effects stored on the actor
      // as well as any items
      this.actor.allApplicableEffects(),
    )

    return context
  }

  // Calculate Encumberance
  async _syncOverloadedCondition(actorData) {
    if (this._syncingLoadCondition) return
    this._syncingLoadCondition = true

    try {
      const load = actorData.system.carryLoad.value
      const max = actorData.system.carryLoad.max

      const checkEncumberance = this.actor.items.filter((i) => i.name == 'Encumbered')
      const checkHeavyEncumberance = this.actor.items.filter((i) => i.name == 'Heavily Encumbered')

      const isEncumbered = load > max && load < (max * 2)
      const isHeavilyEncumbered = load >= (max * 2)

      // Encumbered
      if (isEncumbered && this.actor.type=="character") {
        if (checkEncumberance.length === 0) {
          const conditionItem = await fromUuid("Compendium.arcane-arcade-fallout.conditions.Item.xpklIlYiHUKTwJsg")
          if (conditionItem) {
            await this.actor.createEmbeddedDocuments("Item", [conditionItem.toObject()])
          }
        }
      } else {
        if (checkEncumberance.length > 0) {
          const idsToDelete = checkEncumberance
            .map((i) => i.id)
            .filter((id) => id && this.actor.items.get(id))
          if (idsToDelete.length) {
            await this.actor.deleteEmbeddedDocuments("Item", idsToDelete)
          }
        }
      }

      // Heavily Encumbered
      if (isHeavilyEncumbered && this.actor.type=="character") {
        if (checkHeavyEncumberance.length === 0) {
          const conditionItem = await fromUuid("Compendium.arcane-arcade-fallout.conditions.Item.h6UQkBsBLIi7AvZ2")
          if (conditionItem) {
            await this.actor.createEmbeddedDocuments("Item", [conditionItem.toObject()])
          }
        }
      } else {
        if (checkHeavyEncumberance.length > 0) {
          const idsToDelete = checkHeavyEncumberance
            .map((i) => i.id)
            .filter((id) => id && this.actor.items.get(id))
          if (idsToDelete.length) {
            await this.actor.deleteEmbeddedDocuments("Item", idsToDelete)
          }
        }
      }
    } catch (err) {
      console.warn("Failed to sync load condition:", err)
    } finally {
      this._syncingLoadCondition = false
    }
  }

  /** Organizes and classifies Items for Character sheets. */
  _prepareCharacterData() { }

  /**
   * Re-orders backpack rows per section (data-sort-group) using this._backpackSort.
   * Default (no entry) is the rendered order, which is A–Z.
   * @param {HTMLElement} root
   * @param {string} [onlyGroup]  limit to one section
   */
  _applyBackpackSort(root, onlyGroup) {
    if (!root) return
    const headers = root.querySelectorAll('.backpack-tab .labels[data-sort-group]')
    for (const header of headers) {
      const group = header.dataset.sortGroup
      if (onlyGroup && group !== onlyGroup) continue
      const rows = [...root.querySelectorAll(`.backpack-tab .backpack-row[data-sort-group="${group}"]`)]
      if (!rows.length) continue
      // Remember the A–Z render order once per render so "default" can be restored.
      rows.forEach((row, i) => { row.dataset.sortIndex ??= String(i) })

      const state = this._backpackSort?.[group]
      const byIndex = (a, b) => Number(a.dataset.sortIndex) - Number(b.dataset.sortIndex)
      let sorted
      if (!state) {
        sorted = [...rows].sort(byIndex)
      } else {
        const value = (row) => Number(row.dataset[state.key === 'cost' ? 'sortCost' : 'sortLoad']) || 0
        const sign = state.dir === 'asc' ? 1 : -1
        sorted = [...rows].sort((a, b) => sign * (value(a) - value(b)) || byIndex(a, b))
      }
      // A section's rows are contiguous siblings (querySelectorAll returns them in DOM order),
      // so re-insert them, in the new order, right where the section's first row was.
      const parent = rows[0].parentElement
      let ref = rows[0].previousSibling
      for (const row of sorted) {
        parent.insertBefore(row, ref ? ref.nextSibling : parent.firstChild)
        ref = row
      }

      for (const cell of header.querySelectorAll('[data-sort-key]')) {
        const active = state && cell.dataset.sortKey === state.key
        cell.classList.toggle('sort-active', !!active)
        cell.querySelector('.sort-indicator')?.remove()
        if (active) {
          const arrow = document.createElement('i')
          arrow.className = `sort-indicator fas fa-caret-${state.dir === 'asc' ? 'up' : 'down'}`
          cell.append(arrow)
        }
      }
    }
  }

  /** Organizes and classifies Items for Character sheets. */
  _prepareItems(context) {
    // Initialize containers.
    const gear = []
    const features = []
    const perks = []
    const armors = []
    const powerArmors = []
    const rangedWeapons = []
    const meleeWeapons = []
    const medicines = []
    const foodAnddrinks = []
    const ammos = []
    const junk = []
    const traits = []
    const chems = []
    const explosives = []
    const materials = []
    const miscItems = []
    const backgrounds = []
    const races = []
    const conditions = []
    const properties = []
    const upgrades = []
    const armorUpgrades = []

    // Empowered Energy: looked up once per render rather than per weapon -
    // see applyEmpoweredEnergy() above for what this does with it.
    const empoweredEnergyRanks = this.actor.items.find((it) => it.name === 'Empowered Energy')?.system?.quantity ?? 0

    // Iterate through items, allocating to containers
    for (let i of context.items) {
      i.img = i.img || Item.DEFAULT_ICON
      if (i.type === 'item') {
        gear.push(i)
      } else if (i.type === 'feature') {
        features.push(i)
      } else if (i.type === 'perk') {
        // Flags whether the Rooted Condition is active, for actor-perks.hbs's toggle button.
        if (i.name === 'Rooted') {
          i.rootedConditionActive = this.actor.items.some((it) => it.name === 'Rooted Condition')
        }
        // Flags whether the Blocking condition is active, same pattern as Rooted above.
        if (i.name === 'Made of Sterner Stuff') {
          i.blockingConditionActive = this.actor.items.some((it) => it.name === 'Blocking')
        }
        perks.push(i)
      } else if (i.type === 'armor') {
        armors.push(i)
      } else if (i.type === 'powerArmor') {
        powerArmors.push(i)
      } else if (i.type === 'rangedWeapon') {
        applyEmpoweredEnergy(i, empoweredEnergyRanks)
        rangedWeapons.push(i)
      } else if (i.type === 'meleeWeapon') {
        applyEmpoweredEnergy(i, empoweredEnergyRanks)
        meleeWeapons.push(i)
      } else if (i.type === 'medicine') {
        i.linkedEffects = getLinkedEffects(i.system.description)
        medicines.push(i)
      } else if (i.type === 'foodAnddrink') {
        i.linkedEffects = getLinkedEffects(i.system.description)
        foodAnddrinks.push(i)
      } else if (i.type === 'ammo') {
        ammos.push(i)
      } else if (i.type === 'junkItem') {
        junk.push(i)
      } else if (i.type === 'trait') {
        traits.push(i)
      } else if (i.type === 'chem') {
        i.linkedEffects = getLinkedEffects(i.system.description)
        chems.push(i)
      } else if (i.type === 'explosive') {
        explosives.push(i)
      } else if (i.type === 'material') {
        materials.push(i)
      } else if (i.type === 'miscItem') {
        miscItems.push(i)
      } else if (i.type === 'background') {
        backgrounds.push(i)
      } else if (i.type === 'race') {
        races.push(i)
      } else if (i.type === 'condition') {
        conditions.push(i)
      } else if (i.type === 'property') {
        properties.push(i)
      } else if (i.type === 'weaponUpgrade') {
        upgrades.push(i)
      } else if (i.type === 'armorUpgrade') {
        if (!i.system.equipped) {
          armorUpgrades.push(i)
        }
      }
    }

    // Assign and return
    context.armorUpgrades = armorUpgrades.sort((a, b) => a.name.localeCompare(b.name))
    context.upgrades = upgrades
    context.gear = gear.sort((a, b) => a.name.localeCompare(b.name))
    context.features = features
    context.perks = perks.sort((a, b) => a.name.localeCompare(b.name))
    context.armors = armors.sort((a, b) => a.name.localeCompare(b.name))
    context.powerArmors = powerArmors.sort((a, b) => a.name.localeCompare(b.name))
    context.medicines = medicines.sort((a, b) => a.name.localeCompare(b.name))
    context.foodAnddrinks = foodAnddrinks.sort((a, b) => a.name.localeCompare(b.name))
    context.ammos = ammos.sort((a, b) => a.name.localeCompare(b.name))
    context.rangedWeapons = rangedWeapons.sort((a, b) => a.name.localeCompare(b.name))
    context.meleeWeapons = meleeWeapons.sort((a, b) => a.name.localeCompare(b.name))
    context.junk = junk.sort((a, b) => a.name.localeCompare(b.name))
    context.materials = materials.sort((a, b) => a.name.localeCompare(b.name))
    context.traits = traits
    context.chems = chems.sort((a, b) => a.name.localeCompare(b.name))
    context.races = races
    context.conditions = conditions
    context.properties = properties
    context.backgrounds = backgrounds
    context.explosives = explosives.sort((a, b) => a.name.localeCompare(b.name)).map((weapon) => {
      weapon.system.thrown = this.actor.system.abilities['str'].value * weapon.system.range.short
      return weapon
    })
    context.miscItems = miscItems.sort((a, b) => a.name.localeCompare(b.name))
    context.rangedWeapons = rangedWeapons.map((weapon) => {
      if (!weapon.system.ammo.assigned) {
        this.actor.updateEmbeddedDocuments('Item', [
          { _id: weapon._id, 'system.ammo.assigned': weapon.system.ammo.type },
        ])
      }
      weapon.ammos = ammos.filter((ammo) => ammo.name === weapon.system.ammo.assigned)

      if (this.actor.type != 'npc') {
        weapon.system.range.short =
          Number(this.actor.system.abilities['per'].value * (weapon.system.range.short + weapon.system.range.shortModifiers))
        weapon.system.range.long =
          Number(this.actor.system.abilities['per'].value * (weapon.system.range.long + weapon.system.range.longModifiers))
      }

      // Normalize weapon.system.upgrades to an array regardless of whether
      // it's stored as an ArrayField or a keyed/TypedObjectField
      const weaponUpgrades = Array.isArray(weapon.system.upgrades)
        ? weapon.system.upgrades
        : Object.values(weapon.system.upgrades ?? {})

      // A slot only counts as "attached" when it actually has an id - some
      // weapons carry a pre-authored name/description in an unfilled slot
      // (e.g. flavor text describing a possible upgrade), so matching on
      // name alone can report an upgrade as attached when it isn't.
      const hasUpgrade = (id, name) =>
        weaponUpgrades.some((u) => u.id && (u.id === id || u.name === name))

      // Improved Rifling: +50% range, rounded down
      if (hasUpgrade('xhcMsfGAUDODb21A', 'Improved Rifling')) {
        weapon.system.range.short = Math.floor(weapon.system.range.short * 1.5)
        weapon.system.range.long = Math.floor(weapon.system.range.long * 1.5)
      }
      if (hasUpgrade("HvUWkZc98gVrrcD0", 'Infrared Scope')) {
        weapon.system.range.long = Math.floor(weapon.system.range.long * 3)
      }
      if (hasUpgrade("93x1B0s4pS2DYddd", 'Scope')) {
        weapon.system.range.short = Math.floor(weapon.system.range.short * 2)
        weapon.system.range.long = Math.floor(weapon.system.range.long * 4)
      }

      // Increased Clip Size: +3 max ammo capacity modifier (display copy only; reload adds the same +3).
      // Must use Increased Clip Size's own id — this used to reuse Improved Rifling's id by mistake.
      if (hasUpgrade('rkxB8mwE7dmAbkz5', 'Increased Clip Size')) {
        weapon.system.ammo.capacity.maxModifier += 3
      }
      weapon.hasScope = hasUpgrade("93x1B0s4pS2DYddd", 'Scope')
      return weapon
    })
    context.canAddCaps = this.actor.system.karmaCaps.length < FALLOUTZERO.maxKarmaCaps
    context.canRemoveCaps = this.actor.system.karmaCaps.length > 1

    if (this.actor.type == "character") {
      this.actor.update({ 'prototypeToken.actorLink': true })
    }

    const DR_DV_FA_ICON_FALLBACK = {}
    const DR_DV_STATE_LABELS = { vulnerable: 'Vulnerable', neutral: 'Neutral', resist: 'Resist', immune: 'Immune' }
    context.drdv = Object.values(FALLOUTZERO.damageTypes).map((type) => {
      const state = this.actor.system.dv.includes(type.id)
        ? 'vulnerable'
        : this.actor.system.di.includes(type.id)
          ? 'immune'
          : this.actor.system.dr.includes(type.id)
            ? 'resist'
            : 'neutral'
      return {
        id: type.id,
        label: type.label,
        faIcon: DR_DV_FA_ICON_FALLBACK[type.id] ?? null,
        state,
        stateLabel: DR_DV_STATE_LABELS[state],
      }
    })
  }

  /* -------------------------------------------- */
  /** @override */
  activateListeners(html) {
    super.activateListeners(html)

    // context list
    const itemContextMenu = [
      {
        name: 'View',
        icon: '<i class="fas fa-edit"></i>',
        condition: (element) => element.closest('.context-menu').data('item-id'),
        callback: (element) => {
          const itemId = element.closest('.context-menu').data('item-id')
          const item = this.actor.items.get(itemId)
          item.sheet.render(true)
        },
      },
      {
        name: 'Swap Ammo',
        icon: '<i class="fas fa-swap"></i>',
        condition: (element) => {
          const itemId = element.closest('.context-menu').data('item-id')
          const item = this.actor.items.get(itemId)
          if (item.type == 'rangedWeapon' || item.type == 'meleeWeapon' && item.system.ammo.assigned) {
            return true
          }
        },
        callback: (element) => {
          const itemId = element.closest('.context-menu').data('item-id')
          this.actor.ammoswap(itemId)
        },
      },
      {
        name: 'Attack',
        icon: '<i class="fa fa-solid fa-crosshairs"></i>',
        condition: (element) => {
          const itemId = element.closest('.context-menu').data('item-id')
          const item = this.actor.items.get(itemId)
          if (item.type == 'rangedWeapon' || item.type == 'meleeWeapon' && item.system.ammo.assigned || item.type=='explosive' && item.system.quantity > 0) {
            return true
          }
        },
        callback: (element) => {
          const weaponId = element.closest('.context-menu').data('item-id')
          const advantageMode = '1'
          const weapon = this.actor.items.get(weaponId)

          weapon.rollAttack({ advantageMode })
        },
      },
      {
        name: '3AP Stow/Equip',
        icon: '',
        condition: (element) => {
          const itemId = element.closest('.context-menu').data('item-id')
          const item = this.actor.items.get(itemId)
          if (
            item.type === 'rangedWeapon' ||
            item.type === 'meleeWeapon' ||
            item.type === 'armor' ||
            item.type === 'powerArmor'
          ) {
            return true
          }
        },
        callback: (element) => {
          const itemId = element.closest('.context-menu').data('item-id')
          const item = this.actor.items.get(itemId)
          let cost = 3
          item.type == "powerArmor" ? cost = 6 : cost = cost
          if (this.actor.applyApCost(cost)) {
            if (item.system.itemEquipped) {
              this.actor.unEquipArmor(item.uuid)
            } else {
              this.actor.equipArmor(item.uuid)
            }
          }
        },
      },
      {
        name: 'Attach/Detach upgrade',
        icon: '',
        condition: (element) => {
          const itemId = element.closest('.context-menu').data('item-id')
          const item = this.actor.items.get(itemId)
          if (
            item.type === 'armor' ||
            item.type === 'powerArmor'
          ) {
            return true
          }
        },
        callback: (element) => {
          const itemId = element.closest('.context-menu').data('item-id')
          new game.falloutzero.applications.components.SelectUpgrade(this.actor, itemId).render(true)
        },
      },
      {
        name: 'Repair',
        icon: '<i class="fa-solid fa-wrench"></i>',
        condition: (element) => {
          const itemId = element.closest('.context-menu').data('item-id')
          const item = this.actor.items.get(itemId)
          return item?.isRepairable
        },
        callback: (element) => {
          const itemId = element.closest('.context-menu').data('item-id')
          new game.falloutzero.applications.components.RepairBench(this.actor, itemId).render(true)
        },
      },
      {
        name: 'Eat/Drink',
        icon: '<i class="fas fa-drumstick-bite"></i>',
        condition: (element) => {
          const itemId = element.closest('.context-menu').data('item-id')
          const item = this.actor.items.get(itemId)
          if (item.type == 'foodAnddrink' && item.system.quantity > 0) {
            return true
          }
        },
        callback: (element) => {
          const itemId = element.closest('.context-menu').data('item-id')
          const item = this.actor.items.get(itemId)
          this.actor.lowerInventory(itemId)
        },
      },
      {
        name: 'Use on Self',
        icon: '[4AP] ',
        condition: (element) => {
          const itemId = element.closest('.context-menu').data('item-id')
          const item = this.actor.items.get(itemId)
          if ((item.type == 'chem'|| item.type =='medicine') && item.system.quantity > 0 && (this.actor.system.actionPoints.value > 3 || !this.actor.inCombat)) {
            return true
          }
        },
        callback: (element) => {
          const itemId = element.closest('.context-menu').data('item-id')
          const item = this.actor.items.get(itemId)
          this.actor.applyApCost(4) ? this.actor.lowerInventory(itemId) : console.log("Failed To Apply Cost")
        },
      },
      {
        name: 'Use on Others',
        icon: '[GM] ',
        condition: (element) => {
          const itemId = element.closest('.context-menu').data('item-id')
          const item = this.actor.items.get(itemId)
          if (game.user.role > 2 && (item.type == 'chem' || item.type =='medicine') && item.system.quantity > 0 && (this.actor.system.actionPoints.value > 3 || !this.actor.inCombat)) {
            return true
          }
        },
        callback: (element) => {
          const itemId = element.closest('.context-menu').data('item-id')
          const item = this.actor.items.get(itemId)
          new game.falloutzero.applications.components.ChemApplication(game.actors.filter((actor) => actor.type === "character"), itemId, this.actor).render(true)
        },
      },
      {
        name: 'Send to Chat',
        icon: '<i class="fa-solid fa-comment"></i>',
        condition: (element) => {
          const itemId = element.closest('.context-menu').data('item-id')
          const item = this.actor.items.get(itemId)
          if (item.system.description && item.system.description.length > 0) {
            return true
          }
        },
        callback: (element) => {
          const itemId = element.closest('.context-menu').data('item-id')
          const item = this.actor.items.get(itemId)
          let theContent = item.system.description
          if (item.type == 'explosive') {
            theContent = item.system.properties
          }
          let chatData = {
            author: game.user._id,
            speaker: ChatMessage.getSpeaker(),
            flavor: `${item.name} description :`,
            content: theContent,
          }
          ChatMessage.create(chatData, {})
        },
      },
      {
        name: 'Break Down',
        icon: '<i class="fa-solid fa-screwdriver-wrench"></i>',
        condition: (element) => {
          const itemId = element.closest('.context-menu').data('item-id')
          const item = this.actor.items.get(itemId)
          if (
            (item.type == 'junkItem' ||
              item.type == 'rangedWeapon' ||
              item.type == 'meleeWeapon' ||
              item.type == 'armor' ||
              item.type == 'powerArmor') &&
            item.system.quantity > 0
          ) {
            return true
          }
          if (item.type == 'ammo' && item.system.quantity > 4) {
            return true
          }
        },
        callback: (element) => {
          const itemId = element.closest('.context-menu').data('item-id')
          const item = this.actor.items.get(itemId)
          this.actor.checkConvert(itemId)
        },
      },
      {
        name: 'Delete',
        icon: '<i class="fas fa-trash"></i>',
        condition: (element) => element.closest('.context-menu').data('item-id'),
        callback: (element) => {
          const itemId = element.closest('.context-menu').data('item-id')
          const item = this.actor.items.get(itemId)
          if (item.type == 'background') {
            return new Dialog({
              title: `Delete background ${item.name}`,
              content: 'Delete starting equipment from background as well?',
              buttons: {
                close: {
                  icon: '<i class="fas fa-times"></i>',
                  label: 'No',
                  callback: () => item.delete(),
                },
                continue: {
                  icon: '<i class="fas fa-chevron-right"></i>',
                  label: 'Yes',
                  callback: () => {
                    item.delete()
                    this._deleteGrantedItems(item)
                  },
                },
              },
              default: 'close',
            }).render(true)
          } else {
            this.actor.deleteEmbeddedDocuments('Item', [itemId])
          }
        },
      },
    ]

    const combatContextMenu = [
      {
        name: 'Move 5 Ft (1 AP)',
        icon: '<i class=""></i>',
        title: 'Move 1 Square',
        condition: (element) => element.closest('.combat-menu'),
        callback: (element) => {
          this.actor.applyApCost(1)
        },
      },
      {
        // Savage Sprint perk: sprinting costs 3 AP instead of 5
        name: `Sprint 50 Ft In a Line (${getSprintApCost(this.actor)} AP)`,
        icon: '<i class=""></i>',
        condition: (element) => element.closest('.combat-menu'),
        callback: (element) => {
          this.actor.applyApCost(getSprintApCost(this.actor))
        },
      }, {
        name: 'Use Med/Chem (4 AP)',
        icon: '<i class=""></i>',
        condition: (element) => element.closest('.combat-menu'),
        callback: (element) => {
          this.actor.applyApCost(4)
        },
      },
      {
        name: 'Grapple (3 AP)',
        icon: '<i class=""></i>',
        condition: (element) => element.closest('.combat-menu'),
        callback: (element) => {
          this.actor.applyApCost(3)
        },
      }, {
        name: 'Block (3 AP)',
        icon: '<i class=""></i>',
        condition: (element) => element.closest('.combat-menu'),
        callback: (element) => {
          this.actor.applyApCost(3)
        },
      },
      {
        name: 'Escape Grapple (5 AP)',
        icon: '<i class=""></i>',
        condition: (element) => element.closest('.combat-menu'),
        callback: (element) => {
          this.actor.applyApCost(5)
        },
      },
      {
        name: 'Help (6 AP)',
        icon: '<i class=""></i>',
        condition: (element) => element.closest('.combat-menu'),
        callback: (element) => {
          this.actor.applyApCost(6)
        },
      },
      {
        name: 'Unarmed Strike (3 AP)',
        icon: '<i class=""></i>',
        condition: (element) => element.closest('.combat-menu'),
        callback: (element) => {
          this.actor.applyApCost(3)
        },
      },
      {
        name: 'Hide (6 AP)',
        icon: '<i class=""></i>',
        condition: (element) => element.closest('.combat-menu'),
        callback: (element) => {
          this.actor.applyApCost(6)
        },
      },
      {
        name: 'Interact With Object (3 AP)',
        icon: '<i class=""></i>',
        condition: (element) => element.closest('.combat-menu'),
        callback: (element) => {
          this.actor.applyApCost(3)
        },
      },
      {
        name: 'Search (3 AP)',
        icon: '<i class=""></i>',
        condition: (element) => element.closest('.combat-menu'),
        callback: (element) => {
          this.actor.applyApCost(3)
        },
      },
      {
        name: 'Shove (4 AP)',
        icon: '<i class=""></i>',
        condition: (element) => element.closest('.combat-menu'),
        callback: (element) => {
          this.actor.applyApCost(4)
        },
      },
      {
        name: 'Dodge (6 AP)',
        icon: '<i class=""></i>',
        condition: (element) => element.closest('.combat-menu'),
        callback: (element) => {
          this.actor.applyApCost(6)
        },
      },
      {
        name: 'Stand Up (5 AP)',
        icon: '<i class=""></i>',
        condition: (element) => element.closest('.combat-menu'),
        callback: (element) => {
          this.actor.applyApCost(5)
        },
      },
      {
        name: 'Ready (+2 AP)',
        icon: '<i class=""></i>',
        condition: (element) => element.closest('.combat-menu'),
        callback: (element) => {
          this.actor.applyApCost(2)
        },
      },
      {
        name: 'Take Cover (3 AP)',
        icon: '<i class=""></i>',
        condition: (element) => element.closest('.combat-menu'),
        callback: (element) => {
          this.actor.applyApCost(3)
        },
      }
    ]

    new ContextMenu(html, '.context-menu', itemContextMenu, { eventName: 'click', _expandUp: true })
    new ContextMenu(html, '.combat-menu', combatContextMenu, { eventName: 'click', _expandUp: true })

    //Death Saves
    html.on('click', '[data-rolldeathsave]', (ev) => {
      this.actor.deathSave()
    })
    html.on('click', '[data-save1]', (ev) => {
      this.actor.update({ 'system.saveSuccesses.first': !this.actor.system.saveSuccesses.first })
    })
    html.on('click', '[data-save2]', (ev) => {
      this.actor.update({ 'system.saveSuccesses.second': !this.actor.system.saveSuccesses.second })
    })
    html.on('click', '[data-save3]', (ev) => {
      this.actor.update({ 'system.saveSuccesses.third': !this.actor.system.saveSuccesses.third })
    })
    html.on('click', '[data-fail1]', (ev) => {
      this.actor.update({ 'system.saveFailures.first': !this.actor.system.saveFailures.first })
    })
    html.on('click', '[data-fail2]', (ev) => {
      this.actor.update({ 'system.saveFailures.second': !this.actor.system.saveFailures.second })
    })
    html.on('click', '[data-fail3]', (ev) => {
      this.actor.update({ 'system.saveFailures.third': !this.actor.system.saveFailures.third })
    })

    //==============Audio Triggers
    const pipboySFX = game.settings.get(CONFIG.FALLOUTZERO.systemId, 'PlaySounds')

    //MUTE and UNMUTE
    html.on('click', '[data-audioToggle]', (ev) => {
      const PlaySounds = game.settings.get(CONFIG.FALLOUTZERO.systemId, 'PlaySounds')
      game.settings.set('arcane-arcade-fallout', 'PlaySounds', !PlaySounds)
      this.render(true)
    })
    //SPECIAL and SKILLS
    html.on('click', '[data-pipboyselect]', (ev) => {
      let randomNum = Math.floor(Math.random() * 2) + 1
      var audio = new Audio(`/systems/arcane-arcade-fallout/assets/sounds/ui/select_pipboy_${randomNum}.mp3`);
      if (game.settings.get(CONFIG.FALLOUTZERO.systemId, 'PlaySounds')) {
        audio.play()
      }
    })
    //TABS
    html.on('click', '[data-tabs]', (ev) => {
      let randomNum = Math.floor(Math.random() * 3) + 1
      var audio = new Audio(`/systems/arcane-arcade-fallout/assets/sounds/ui/change-tab_pipboy_${randomNum}.mp3`);
      if (game.settings.get(CONFIG.FALLOUTZERO.systemId, 'PlaySounds')) {
        audio.play()
      }
    })

    html.on('mouseenter', '.rollable, .item', (ev) => {
      if (!game.settings.get(CONFIG.FALLOUTZERO.systemId, 'PlaySounds')) return
      var audio = new Audio(`/systems/arcane-arcade-fallout/assets/10-sfx/ui_menu_focus.wav`);
      audio.play()
    })

    //===============END Audio Triggers

    //===============Visual Toggle
    html.on('click', '[data-pipboyEffectsToggle]', (ev) => {
      const Effects = game.settings.get(CONFIG.FALLOUTZERO.systemId, 'PipBoyEffects')
      game.settings.set('arcane-arcade-fallout', 'PipBoyEffects', !Effects)
      this.render(true)
    })

    // Add Blocking Condition
    html.on('click', '[data-block]', async (ev) => {
      const weaponId = ev.currentTarget.dataset.weaponId
      const weapon = this.actor.items.get(weaponId)
      this.actor.blockingMelee(weaponId)
    })

    // Efficient Munitions mode toggle (true = Crafting Doubled, false = Efficient Rounds)
    html.on('change', '[data-efficient-munitions-mode]', (ev) => {
      const itemId = ev.currentTarget.dataset.itemId
      const item = this.actor.items.get(itemId)
      item.update({ 'system.efficientMunitions': ev.target.value === 'true' })
    })

    // Rooted perk toggle: adds the Rooted Condition for 4 AP, removes it for 3 AP.
    html.on('click', '[data-rooted-toggle]', async (ev) => {
      const existingCondition = this.actor.items.find((i) => i.name === 'Rooted Condition')

      if (existingCondition) {
        const canAfford = await this.actor.applyApCost(3)
        if (canAfford) {
          await this.actor.deleteEmbeddedDocuments('Item', [existingCondition.id])
        }
      } else {
        const canAfford = await this.actor.applyApCost(4)
        if (canAfford) {
          const conditionItem = await fromUuid('Compendium.arcane-arcade-fallout.conditions.Item.M9C418Z2zSMk2bLT')
          if (conditionItem) {
            await this.actor.createEmbeddedDocuments('Item', [conditionItem.toObject()])
          }
        }
      }
    })

    // Made of Sterner Stuff toggle: adds the Blocking condition for AP, removes it free.
    html.on('click', '[data-block-toggle]', async (ev) => {
      const existingCondition = this.actor.items.find((i) => i.name === 'Blocking')

      if (existingCondition) {
        await this.actor.deleteEmbeddedDocuments('Item', [existingCondition.id])
      } else {
        const canAfford = await this.actor.applyApCost(3)
        if (canAfford) {
          const conditionItem = await fromUuid('Compendium.arcane-arcade-fallout.conditions.Item.hfCqus38oNRoSpVu')
          if (conditionItem) {
            await this.actor.createEmbeddedDocuments('Item', [conditionItem.toObject()])
          }
        }
      }
    })

    // Commander perk: open a dialog to pick an in-combat ally to command.
    // The dialog (CommanderDialog) handles the AP cost, the AP grant, and the
    // turn jump; the revert-on-next-turn half lives in registerHooks.mjs.
    html.on('click', '[data-commander-command]', (ev) => {
      const combat = game.combat
      if (!combat) {
        ui.notifications.warn('There is no active combat to command into.')
        return
      }

      const targets = combat.combatants
        .filter((c) => c.actor && c.actor.type === 'character' && c.actor.id !== this.actor.id)
        .map((c) => c.actor)

      if (!targets.length) {
        ui.notifications.warn('No other player characters are in the current combat.')
        return
      }

      new game.falloutzero.applications.components.CommanderDialog(this.actor, targets).render(true)
    })

    //show rule information
    html.on('click', '[data-condition]', (ev) => {
      const condition = ev.currentTarget.dataset.condition
    })

    //show Combat Action Information
    html.on('click', '[data-combatActions]', (ev) => {
      this.actor.openDialog("/templates/dialog/combat-actions.hbs", "Combat Actions")
    })

    const DRDV_STATE_ORDER = ['vulnerable', 'neutral', 'resist', 'immune']
    const DRDV_STATE_FIELD = { vulnerable: 'dv', resist: 'dr', immune: 'di' } // neutral -> none
    const cycleDrDv = (typeId, direction) => {
      const dr = this.actor.system.dr ?? []
      const dv = this.actor.system.dv ?? []
      const di = this.actor.system.di ?? []
      const currentState = dv.includes(typeId) ? 'vulnerable' : di.includes(typeId) ? 'immune' : dr.includes(typeId) ? 'resist' : 'neutral'
      const nextIndex = (DRDV_STATE_ORDER.indexOf(currentState) + direction + DRDV_STATE_ORDER.length) % DRDV_STATE_ORDER.length
      const nextState = DRDV_STATE_ORDER[nextIndex]
      const newDr = dr.filter((id) => id !== typeId)
      const newDv = dv.filter((id) => id !== typeId)
      const newDi = di.filter((id) => id !== typeId)
      const targetField = DRDV_STATE_FIELD[nextState]
      if (targetField === 'dr') newDr.push(typeId)
      if (targetField === 'dv') newDv.push(typeId)
      if (targetField === 'di') newDi.push(typeId)
      this.actor.update({ 'system.dr': newDr, 'system.dv': newDv, 'system.di': newDi })
    }
    html.on('click', '[data-drdv-chip]', (ev) => {
      cycleDrDv(ev.currentTarget.dataset.typeId, 1)
    })
    html.on('contextmenu', '[data-drdv-chip]', (ev) => {
      ev.preventDefault()
      cycleDrDv(ev.currentTarget.dataset.typeId, -1)
    })

    // Actor Rest Buttons
    html.on('click', '[data-rest]', (ev) => {
      const rest = ev.currentTarget.dataset.rest
      this.actor.restRecovery(rest)
    })

    // View Perks Button
    html.on('click', '[data-view-perks]', async (ev) => {
      const perkApp = new PerkListApplication()
      await perkApp.init()
      perkApp.render(true)
    })

    // Custom Roll Button
    html.on('click', '[data-custom-roll]', (ev) => {
      this.actor.customRoll()
    })
    // Ability Roll Button
    html.on('click', '[data-abilityroll]', (ev) => {
      let ability = ev.currentTarget.dataset.abilityroll
      let special = this.actor.system.abilities[ability]
      new game.falloutzero.applications.components.AbilityRoll(this.actor,special).render(true)
      console.log("special from actor-sheet.mjs ",special)
    })

    // Toggle Edit Mode
    html.on('click', '[data-editToggle]', (ev) => {
      this.actor.update({ 'system.editToggle': !this.actor.system.editToggle })
    })
    // Toggle Sheet Mode
    html.on('click', '[data-showEquipped]', (ev) => {
      this.actor.update({ 'system.showEquipped': !this.actor.system.showEquipped })
    })

    // Toggle Active Party Member
    html.on('click', '[data-activeCheck]', (ev) => {
      this.actor.update({ 'system.activePartymember': !this.actor.system.activePartymember })
    })

    // Toggle Equipped Items
    html.on('click', '[data-equipToggle]', (ev) => {
      const itemId = ev.currentTarget.dataset.itemId
      const item = this.actor.items.get(itemId)
      let cost = 3
      item.type == "powerArmor" ? cost = 6 : ''
      const quickDraw = this.actor.items.find((i) => i.name == 'Quick Draw')
      quickDraw ? cost = cost - 2 : ''

      if (item.type === 'armor') {
        return item.system.itemEquipped ? this.actor.unEquipArmor(item.uuid) : this.actor.equipArmor(item.uuid)
      }

      if (this.actor.applyApCost(cost)) {
        item.update({ 'system.itemEquipped': !item.system.itemEquipped })
        item.update({ 'system.worn': !item.system.worn })
      }
    })

    // Consume an Item
    html.on('click', '[data-lowerInventory]', (ev) => {
      const item = ev.currentTarget.dataset.lowerinventory
      this.actor.lowerInventory(item)
    })
    // Carry Load Breakdown
    html.on('click', '[data-inspect-carryload]', (ev) => {
      this.actor.inspectCarryload()
    })

    // Backpack: click a section's cost / load header to sort high→low, again for low→high,
    // a third time (or click Name) to go back to A–Z. Sort state survives sheet re-renders.
    html.on('click', '.backpack-tab .labels [data-sort-key]', (ev) => {
      ev.preventDefault()
      ev.stopPropagation()
      const header = ev.currentTarget.closest('[data-sort-group]')
      const group = header?.dataset.sortGroup
      if (!group) return
      const key = ev.currentTarget.dataset.sortKey
      this._backpackSort ??= {}
      const current = this._backpackSort[group]
      if (key === 'name' || (current?.key === key && current.dir === 'asc')) {
        delete this._backpackSort[group]
      } else if (current?.key === key) {
        this._backpackSort[group] = { key, dir: 'asc' }
      } else {
        this._backpackSort[group] = { key, dir: 'desc' }
      }
      this._applyBackpackSort(html[0], group)
    })
    this._applyBackpackSort(html[0])

    // Chem / medicine linked effects (Psychosis, Psycho Addict, ...): click opens the linked item.
    html.on('click', '.linked-effects [data-linked-uuid]', async (ev) => {
      ev.preventDefault()
      ev.stopPropagation()
      const doc = await fromUuid(ev.currentTarget.dataset.linkedUuid)
      doc?.sheet?.render(true)
    })
    // Links without a useful tooltip of their own get the linked item's description on first hover.
    html.on('pointerenter', '.linked-effects [data-needs-tooltip]', async (ev) => {
      const el = ev.currentTarget
      el.removeAttribute('data-needs-tooltip')
      const doc = await fromUuid(el.dataset.linkedUuid)
      const description = doc?.system?.description
      if (description) el.dataset.tooltip = `<strong>${doc.name}</strong><br />${description}`
    })

    // Limb Clicked On
    html.on('click', '[data-limb]', (ev) => {
      const limb = ev.currentTarget.dataset.limb
      this.actor.limbcondition(limb)
    })

    //notes popout
    html.on('click', '[data-opentab]', (ev) => {
      this.actor.opennotes()
    })

    //on change of luck ability
    html.on('change', '[data-set-lck]', (ev) => {
      const newLck = Number(ev.target.value)
      const currentLck = this.actor.system.abilities.lck.value
      if (currentLck === 9 && newLck === 10) {
        this.actor.addCap()
      } else if (currentLck === 10 && newLck === 9) {
        this.actor.removeCap()
      }
    })
    //add to an item quantity
    html.on('click', '[data-itemaddition]', (ev) => {
      const item = ev.currentTarget.dataset.item
      this.actor.itemaddition(item)
    })
    //subtract from an item quantity
    html.on('click', '[data-itemsubtraction]', (ev) => {
      const item = ev.currentTarget.dataset.item
      this.actor.itemsubtraction(item)
    })
    //add to a field quantity
    html.on('click', '[data-added]', (ev) => {
      const field = ev.currentTarget.dataset.field
      const fieldvalue = ev.currentTarget.dataset.fieldvalue
      this.actor.fieldaddition(field, fieldvalue)
    })
    //subtract from a field quantity
    html.on('click', '[data-subtracted]', (ev) => {
      const field = ev.currentTarget.dataset.field
      const fieldvalue = ev.currentTarget.dataset.fieldvalue
      this.actor.fieldsubtraction(field, fieldvalue)
    })
    //Set Expanded
    html.on('click', '[data-expandtoggle]', (ev) => {
      const item = ev.currentTarget.dataset.itemid
      this.actor.expandtoggle(item)
    })
    //Set Expanded
    html.on('click', '[data-combatExpand]', (ev) => {
      this.actor.combatexpandetoggle()
    })
    //ap use
    html.on('click', '[data-ap-used]', (ev) => {
      const apused = ev.currentTarget.dataset.apused
      console.log(apused)
      this.actor.applyApCost(apused)
    })
    //health update
    html.on('click', '[data-health]', (ev) => {
      const health = ev.currentTarget.dataset.health
      this.actor.healthupdate(health)
    })
    //stamina update
    html.on('click', '[data-stamina]', (ev) => {
      const stamina = ev.currentTarget.dataset.stamina
      this.actor.staminaupdate(stamina)
    })
    //action points +/- functionality
    html.on('click', '[data-action]', (ev) => {
      const action = ev.currentTarget.dataset.action
      this.actor.actionupdate(action)
    })
    //general action points update
    html.on('click', '[data-apusage]', (ev) => {
      const cost = ev.currentTarget.dataset.apusage
      this.actor.applyApCost(cost)
    })

    //ap refill
    html.on('click', '[data-refill-ap]', () => {
      this.actor.refillAp()
    })

    //ap recycle
    html.on('click', '[data-recycle-ap]', () => {
      this.actor.recycleAp()
    })
    //Level Up!
    html.on('click', '[data-leveledup]', () => {
      this.actor.levelUp()
    })

    //Any other stat updated
    html.on('click', '[data-statSubtraction]', (ev) => {
      const stat = ev.currentTarget.dataset.stat
      const statType = ev.currentTarget.dataset.type
      const statField = ev.currentTarget.dataset.field
      this.actor.statSubtraction(stat, statType, statField)
    })

    html.on('click', '[data-statAddition]', (ev) => {
      const stat = ev.currentTarget.dataset.stat
      const statType = ev.currentTarget.dataset.type
      const statField = ev.currentTarget.dataset.field
      this.actor.statAddition(stat, statType, statField)
    })
    //Add Cap
    html.on('click', '[data-add-cap]', () => {
      this.actor.addCap()
    })
    //Remove Cap
    html.on('click', '[data-remove-cap]', () => {
      this.actor.removeCap()
    })
    //Monster loot roll
    html.on('click', '[data-npc-loot]', () => {
      this.actor.npcLoot()
    })
    //Room loot roll
    html.on('click', '[data-pc-loot]', () => {
      if (game.user.role > 3) {
        this.actor.roomLoot()
      } else {
        alert('Nice try, Player')
      }
    })

    // weapon roll
    html.on('click', '[data-weapon-roll]', async (ev) => {
      const weaponId = ev.currentTarget.dataset.weaponId
      const advantageMode = ev.currentTarget.dataset.disadvantage ? '2' : '1'
      const weapon = this.actor.items.get(weaponId)
      let audio = new Audio(`/systems/arcane-arcade-fallout/assets/10-sfx/ui_pipboy_select.wav`);
      pipboySFX ? audio.play() : ''

      weapon.rollAttack({ advantageMode })
    })

    // skill roll

    html.on('click', '[data-skill-roll]', async (ev) => {
      const skillKey = ev.currentTarget.dataset.skillRoll
      const roll = await new SkillRoll(this.actor, skillKey, () => { })
      roll.render(true)
    })

    // Render the item sheet for viewing/editing prior to the editable check.
    html.on('click', '[data-edit]', (ev) => {
      const itemId = ev.currentTarget.dataset.itemId
      const item = this.actor.items.get(itemId)
      item.sheet.render(true)
    })

    // Equip or unequip item
    html.on('click', '[data-equip]', (ev) => {
      const itemId = ev.currentTarget.dataset.itemId
      const item = this.actor.items.get(itemId)
      item.update({ 'system.itemEquipped': !item.system.itemEquipped })
    })

    // Send an item's description to Chat.
    html.on('click', '[data-sendToChat]', (ev) => {
      const itemId = ev.currentTarget.dataset.itemId
      const item = this.actor.items.get(itemId)
      let theContent = item.system.description
      if (item.type == 'explosive') {
        theContent = item.system.properties
      }
      let chatData = {
        author: game.user._id,
        speaker: ChatMessage.getSpeaker(),
        flavor: `${item.name} description :`,
        content: theContent,
      }
      ChatMessage.create(chatData, {})
    })

    // handles weapon reload
    html.on('click', '[data-reload]', (ev) => {
      const weaponId = ev.currentTarget.dataset.weaponId
      this.actor.reload(weaponId)
    })

    // handles changing ammo on weapon
    html.on('click', '[data-ammoswap]', (ev) => {
      const weaponId = ev.currentTarget.dataset.weaponId
      this.actor.ammoswap(weaponId)
    })
    html.on('click', '[data-ammochosen]', (ev) => {
      const weaponId = ev.currentTarget.dataset.weaponId
      const ammochoice = ev.currentTarget.dataset.ammochoice
      this.actor.setammo(weaponId)
    })
    // handles changing skill on weapon
    html.on('change', '[data-set-skill]', (ev) => {
      const weaponId = ev.currentTarget.dataset.weaponId
      this.actor.updateEmbeddedDocuments('Item', [
        { _id: weaponId, 'system.skillBonus': ev.target.value },
      ])
    })

    // handles changing ability on weapon
    html.on('change', '[data-set-ability]', (ev) => {
      const weaponId = ev.currentTarget.dataset.weaponId
      this.actor.updateEmbeddedDocuments('Item', [
        { _id: weaponId, 'system.abilityMod': ev.target.value },
      ])
    })

    // Updates Weapon Decay
    html.on('change', '[data-set-decay]', (ev) => {
      const weaponId = ev.currentTarget.dataset.weaponId
      this.actor.updateEmbeddedDocuments('Item', [
        { _id: weaponId, 'system.decay': ev.target.value },
      ])
    })
    // Updates Weapon Decay
    html.on('click', '[data-add-decay]', (ev) => {
      const weaponId = ev.currentTarget.dataset.weaponId
      let newDecay = Number(ev.target.dataset.fieldvalue) + 1
      //console.log(newDecay)
      this.actor.updateEmbeddedDocuments('Item', [{ _id: weaponId, 'system.decay': newDecay }])
    })
    // Updates Weapon Decay
    html.on('click', '[data-reduce-decay]', (ev) => {
      const weaponId = ev.currentTarget.dataset.weaponId
      let newDecay = Number(ev.target.dataset.fieldvalue) - 1
      //console.log(newDecay)
      this.actor.updateEmbeddedDocuments('Item', [{ _id: weaponId, 'system.decay': newDecay }])
    })

    // Updates Armor DP
    html.on('change', '[data-set-defense]', (ev) => {
      const item = ev.currentTarget.dataset.itemId
      this.actor.updateEmbeddedDocuments('Item', [
        { _id: item, 'system.defensePoint.value': ev.target.value },
      ])
    })

    // Updates Expand Item Field
    html.on('change', '[data-set-itemOpen]', (ev) => {
      const weaponId = ev.currentTarget.dataset.weaponId
      this.actor.updateEmbeddedDocuments('Item', [
        { _id: weaponId, 'system.itemOpen': ev.target.value },
      ])
    })
    // Updates Power Armor HP
    html.on('change', '[data-powerarmorhp]', (ev) => {
      const armorId = ev.currentTarget.dataset.powerarmorhp
      this.actor.updateEmbeddedDocuments('Item', [
        { _id: armorId, 'system.armorHP.value': ev.target.value },
      ])
    })

    //Sort Junk items
    html.on('click', '[sortJunk]', () => {
      this.actor.sortTable('junkTable')
    })

    //Sort Materials
    html.on('click', '[sortMat]', () => {
      this.actor.sortTable('matsTable')
    })

    // -------------------------------------------------------------
    // Everything below here is only needed if the sheet is editable
    if (!this.isEditable) return

    // Add Inventory Item
    html.on('click', '.item-create', this._onItemCreate.bind(this))

    // Delete Inventory Item
    html.on('click', '.item-delete', (ev) => {
      const li = $(ev.currentTarget).parents('.item')
      const item = this.actor.items.get(li.data('itemId'))

      switch (item.type) {
        case 'trait':
          this._onItemDeleteTrait(item)
          break
        case 'perk':
          this._onItemDeletePerk(item)
          break
        case 'background':
          return new Dialog({
            title: `Delete background ${item.name}`,
            content: 'Delete starting equipment from background as well?',
            buttons: {
              close: {
                icon: '<i class="fas fa-times"></i>',
                label: 'No',
                callback: () => item.delete(),
              },
              continue: {
                icon: '<i class="fas fa-chevron-right"></i>',
                label: 'Yes',
                callback: () => {
                  item.delete()
                  this._deleteGrantedItems(item)
                },
              },
            },
            default: 'close',
          }).render(true)
      }

      item.delete()
      li.slideUp(200, () => this.render(false))
    })

    // Active Effect management
    html.on('click', '.effect-control', (ev) => {
      const row = ev.currentTarget.closest('li')
      const document =
        row.dataset.parentId === this.actor.id
          ? this.actor
          : this.actor.items.get(row.dataset.parentId)
      onManageActiveEffect(ev, document)
    })

    // Rollable abilities.
    html.on('click', '[data-rollable]', this._onRoll.bind(this))
    html.on('click', '[data-roll-save]', this._onRollSave.bind(this))

    html.on('click', '[data-crafting-bench]', async () => {
      const bench = new game.falloutzero.applications.components.CraftingBench(this.actor)
      await bench.init()
      bench.render(true)
    })

    // Drag events for macros.
    if (this.actor.isOwner) {
      let handler = (ev) => this._onDragStart(ev)
      html.find('li.item').each((i, li) => {
        if (li.classList.contains('inventory-header')) return
        li.setAttribute('draggable', true)
        li.addEventListener('dragstart', handler, false)
      })
    }
  }

  _deleteGrantedItems(item) {
    item.system.grantedItems.forEach((itemId) => {
      const item = this.actor.items.get(itemId)
      if (!item) return
      item.delete()
    })
  }

  /** Creates a new owned Item using initial data defined in the HTML dataset. */
  async _onItemCreate(event) {
    event.preventDefault()
    const header = event.currentTarget
    // Get the type of item to create.
    const type = header.dataset.type
    // Grab any data associated with this control.
    const data = duplicate(header.dataset)
    // Initialize a default name.
    const name = `New ${type.capitalize()}`
    // Prepare the item object.
    const itemData = {
      name: name,
      type: type,
      system: data,
    }
    // Remove the type from the dataset since it's in the itemData.type prop.
    delete itemData.system['type']

    // Finally, create the item!
    return await Item.create(itemData, { parent: this.actor })
  }

  static QUANTITY_DIALOG_EXCLUDED_TYPES = ['race','background','perk','trait','weaponUpgrade','armorUpgrade','condition','property']

  // Labels matching the 'DropItemMinimumRole' setting's choices, for the
  // warning shown to a user below the configured role.
  static DROP_ITEM_ROLE_LABELS = {
    1: 'Players',
    2: 'Trusted Players',
    3: 'Assistant GMs',
    4: 'The Gamemaster',
  }

  async _onDropItemCreate(itemData) {
    const minimumRole = game.settings.get(CONFIG.FALLOUTZERO.systemId, 'DropItemMinimumRole')
    if (game.user.role < minimumRole) {
      const whoCan = FalloutZeroActorSheet.DROP_ITEM_ROLE_LABELS[minimumRole] ?? 'The Gamemaster'
      return ui.notifications.warn(`${whoCan} can add items to a sheet this way - ask them to give you ${itemData.name}.`)
    }
    switch (itemData.type) {
      case 'trait':
        this._onDropItemCreateTrait(itemData)
        return
      case 'background':
        if (!this.actor.getRaceType()) {
          return ui.notifications.warn('First add race to actor')
        }
        this._onDropItemCreateBackgroundGrants(itemData)
        return
      default:
        if (FalloutZeroActorSheet.QUANTITY_DIALOG_EXCLUDED_TYPES.includes(itemData.type)) {
          this._onDropItemCreateImmediate(itemData)
        } else {
          this._onDropItemCreateWithQuantity(itemData)
        }
        return
    }
  }


  _onDropItemCreateImmediate(itemData) {
    if (itemData.system.itemEquipped) {
      itemData.system.itemEquipped = false
    }
    super._onDropItemCreate(itemData)

    // Make it Double grants an extra Karma Cap, same mechanism as the Gifted
    // trait's addCap()/removeCap() pair below - perks go through this
    // immediate-create path (they're in QUANTITY_DIALOG_EXCLUDED_TYPES),
    // traits go through _onDropItemCreateTrait, so this needed its own hook
    // rather than reusing Gifted's.
    if (itemData.name === 'Make it Double') {
      this.actor.addCap()
    }
  }

  async _onDropItemCreateWithQuantity(itemData) {
    const startingQuantity = Number(itemData.system?.quantity) > 0 ? Math.floor(Number(itemData.system.quantity)) : 1
    const sliderMax = Math.max(startingQuantity, 100)

    const content = await renderTemplate('systems/arcane-arcade-fallout/templates/actor/dialog/give-ammo.hbs', {
      name: itemData.name,
      img: itemData.img,
      quantity: startingQuantity,
      max: sliderMax,
    })

    new Dialog(
      {
        title: `Give ${itemData.name}`,
        content,
        buttons: {
          give: {
            icon: '<i class="fas fa-check"></i>',
            label: 'Give',
            callback: (html) => {
              const rawValue = Number(html[0].querySelector('[name="quantity"]')?.value)
              const finalQuantity = Number.isFinite(rawValue) && rawValue > 0 ? Math.floor(rawValue) : 1
              if (itemData.system.itemEquipped) {
                itemData.system.itemEquipped = false
              }
              itemData.system.quantity = finalQuantity
              super._onDropItemCreate(itemData)
            },
          },
          cancel: {
            icon: '<i class="fas fa-times"></i>',
            label: 'Cancel',
          },
        },
        default: 'give',
        render: (html) => {
          const numberInput = html[0].querySelector('[name="quantity"]')
          const rangeInput = html[0].querySelector('[name="quantitySlider"]')
          const clampToNumberInput = () => {
            const value = Math.max(0, Math.floor(Number(numberInput.value) || 0))
            rangeInput.value = Math.min(Number(rangeInput.max), value)
          }
          numberInput.addEventListener('input', clampToNumberInput)
          rangeInput.addEventListener('input', () => {
            numberInput.value = rangeInput.value
          })
          numberInput.focus()
          numberInput.select()
        },
      },
      {
        classes: ['dialog', 'give-ammo-dialog-app'],
        width: 450,
      },
    ).render(true)
  }

  /** Handles the final creation of dropped background Item data on the Actor. */
  async _onDropItemCreateBackgroundGrants(itemData) {
    const race = this.actor.getRaceType()
    const itemsToGrant = [
      ...itemData.system.races['allRaces'].grants,
      ...itemData.system.races[race].grants,
    ]
    const createdIds = await Promise.all(
      itemsToGrant
        .map(async (grant) => {
          try {
            const newItem = await fromUuid(grant.key)
            const itemClone = newItem.clone()
            const createdItems = await super._onDropItemCreate(itemClone)
            await createdItems[0].update({ 'system.quantity': grant.quantity })
            return createdItems[0].id
          } catch (error) {
            ui.notifications.warn(`error creating item from ${grant.name}`)
            console.error(`error creating item from ${grant.name}`, error)
            return false
          }
        })
        .filter(Boolean),
    )
    itemData.system.grantedItems = [...createdIds]
    super._onDropItemCreate(itemData)
  }

  /** Handles the final creation of dropped trait Item data on the Actor. */
  _onDropItemCreateTrait(itemData) {
    // If trait already exists
    if (this.actor.items.contents.some((item) => item.name === itemData.name)) {
      return ui.notifications.warn('Trait already exists on actor')
    }

    // Else add trait
    super._onDropItemCreate(itemData)

    // If trait is gifted, add cap
    if (itemData.name === 'Gifted') {
      this.actor.addCap()
    }
  }

  _onItemDeleteTrait(itemData) {
    if (itemData.name === 'Gifted') {
      this.actor.removeCap()
    }
  }

  _onItemDeletePerk(itemData) {
    if (itemData.name === 'Make it Double') {
      this.actor.removeCap()
    }
  }

  /** Handles clickable rolls. */
  async _onRoll(event) {
    event.preventDefault()
    const element = event.currentTarget
    const dataset = element.dataset

    // Handle item rolls.
    if (dataset.rollType) {
      if (dataset.rollType == 'item') {
        const itemId = element.closest('.item').dataset.itemId
        const item = this.actor.items.get(itemId)
        if (item) return item.roll()
      }
    }

    // Handle rolls that supply the formula directly.
    if (dataset.roll) {
      let label = dataset.label || ''
      if (typeof dataset.advantage != 'undefined' && !dataset.roll.includes('2d20')) {
        if (Number(dataset.advantage) > 0) {
          dataset.roll = dataset.roll.split('d20').join(`${advantageDiceCount(this.actor)}d20kh`)
        }
        if (Number(dataset.advantage) < 0) {
          dataset.roll = dataset.roll.split('d20').join('2d20kl')
        }
      }
      let roll = new Roll(dataset.roll, this.actor.getRollData())
      await evaluateManualRoll(roll, { actor: this.actor, title: `${this.actor.name}: ${label || 'Roll'}`, flavor: label })
      roll.toMessage({
        speaker: ChatMessage.getSpeaker({ actor: this.actor }),
        flavor: label,
        rollMode: game.settings.get('core', 'rollMode'),
      })
      return roll
    }
  }

  async _onRollSave(event) {
    const element = event.currentTarget
    const dataset = element.dataset
    const saveDC = dataset.rollSave
    const saveType = dataset.saveType

    this.actor.rollSave({
      formula: '1d20',
      saveDC,
      type: saveType,
    })
  }
}
