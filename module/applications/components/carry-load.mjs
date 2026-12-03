const { HandlebarsApplicationMixin, ApplicationV2 } = foundry.applications.api

/**
 * Carry Load breakdown (opened from the weight icon in the character sheet header).
 * All numbers come from Actor#getCarryLoadBreakdown(), the same function the sheet uses, so the
 * dialog total always matches the header. Re-renders live while open when the actor or its
 * items change.
 */
export default class CarryLoadApplication extends HandlebarsApplicationMixin(ApplicationV2) {
  constructor(actor, options = {}) {
    super({ ...options, id: `carry-load-${actor.id}` })
    this.actor = actor
  }

  static DEFAULT_OPTIONS = {
    classes: ['pipboy-dialog', 'carry-load-dialog'],
    position: { width: 560, height: 680 },
    window: { title: 'Carry Load', resizable: true, icon: 'fas fa-weight-hanging' },
    actions: {
      openItem: CarryLoadApplication.onOpenItem,
    },
  }

  static PARTS = {
    main: {
      template: 'systems/arcane-arcade-fallout/templates/dialog/carry-load.hbs',
      scrollable: ['.carry-load-body'],
    },
  }

  /** Opens (or brings forward) the dialog for this actor. */
  static show(actor) {
    const existing = foundry.applications.instances.get(`carry-load-${actor.id}`)
    if (existing) {
      existing.render({ force: true })
      existing.bringToFront?.()
      return existing
    }
    const app = new this(actor)
    app.render({ force: true })
    return app
  }

  get title() {
    return `Carry Load: ${this.actor.name}`
  }

  async _prepareContext() {
    const breakdown = this.actor.getCarryLoadBreakdown()
    return {
      actor: this.actor,
      ...breakdown,
      isOk: breakdown.status.key === 'ok',
      isEncumbered: breakdown.status.key === 'encumbered',
      isHeavy: breakdown.status.key === 'heavy',
      hasManualMax: breakdown.capacity.manualMax !== 0,
      uncountedCount: breakdown.uncounted.length,
    }
  }

  _onFirstRender(context, options) {
    super._onFirstRender?.(context, options)
    // Lets Actor#render (fired on actor and embedded item changes) refresh this dialog too.
    this.actor.apps[this.id] = this
  }

  _onClose(options) {
    super._onClose?.(options)
    delete this.actor.apps[this.id]
  }

  static onOpenItem(event, target) {
    const item = this.actor.items.get(target.dataset.itemId)
    item?.sheet?.render(true)
  }
}
