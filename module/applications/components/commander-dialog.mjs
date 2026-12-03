const { HandlebarsApplicationMixin, ApplicationV2 } = foundry.applications.api;

// Commander perk: lets the commander spend 3 AP to hand an in-combat ally an
// immediate, out-of-turn action with 6 AP. The revert-on-next-turn half of
// this feature (restoring the ally's AP and returning to the commander's
// turn) lives in registerHooks.mjs's 'updateCombat' listener, since it has
// to react to whatever advances combat next, not just this dialog's submit.
export default class CommanderDialog extends HandlebarsApplicationMixin(ApplicationV2) {
    constructor(commanderActor, targets, options = {}) {
        super(options)
        this.commanderActor = commanderActor
        this.targets = targets
        this.chosenActorId = targets[0]?.id ?? ''
    }

    static DEFAULT_OPTIONS = {
        tag: 'form',
        form: {
            handler: CommanderDialog.myFormHandler,
            submitOnChange: false,
            closeOnSubmit: true,
        },
        window: {
            title: 'Command Which Ally?',
            resizable: true,
        },
        position: { width: 320 },
    }

    static PARTS = {
        main: {
            template: 'systems/arcane-arcade-fallout/templates/dialog/commander-dialog.hbs',
        },
    }

    async _prepareContext() {
        return {
            targets: this.targets,
        }
    }

    _onRender() {
        this.element.querySelector('[data-target-select]')?.addEventListener('change', (event) => {
            this.chosenActorId = event.target.value
        })
    }

    static async myFormHandler() {
        const commander = this.commanderActor
        const target = game.actors.get(this.chosenActorId)
        if (!target) {
            ui.notifications.warn('No ally selected to command.')
            return
        }

        const combat = game.combat
        if (!combat) {
            ui.notifications.warn('There is no active combat to command into.')
            return
        }

        const commanderCombatant = combat.combatants.find((c) => c.actor?.id === commander.id)
        const targetCombatant = combat.combatants.find((c) => c.actor?.id === target.id)
        if (!commanderCombatant) {
            ui.notifications.warn(`${commander.name} is not in the current combat.`)
            return
        }
        if (!targetCombatant) {
            ui.notifications.warn(`${target.name} is not in the current combat.`)
            return
        }

        const targetIndex = combat.turns.findIndex((c) => c.id === targetCombatant.id)
        if (targetIndex === -1) {
            ui.notifications.warn(`${target.name} could not be found in the turn order.`)
            return
        }

        // Spend the commander's own AP last, only once we know the command can
        // actually go through - mirrors the Rooted toggle's "check/spend AP
        // before touching anything else" order.
        const canAfford = await commander.applyApCost(3)
        if (!canAfford) return

        const originalAp = target.system.actionPoints.value
        const commanderTurn = combat.turn

        // Flag lives on the Combat document (shared, world-visible state) so
        // the updateCombat listener in registerHooks.mjs can find it
        // regardless of which client advances the turn next.
        await combat.update({
            turn: targetIndex,
            [`flags.${game.system.id}.commanderCommand`]: {
                commanderTurn,
                commandedCombatantId: targetCombatant.id,
                commandedActorId: target.id,
                originalAp,
            },
        })

        await target.update({ 'system.actionPoints.value': 6 })

        ui.notifications.info(`${commander.name} commands ${target.name} into action!`)
    }
}
