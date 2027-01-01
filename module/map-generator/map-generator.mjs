/**
 * Map Generator: the window.
 *
 * Fills a scene with walls, doors, lights and floor tiles that form a maze or a building.
 * Everything it creates is tagged, so rebuilding or removing a map never touches the GM's own work.
 */

import {
  LIGHT_STYLES,
  ROOM_SIZES,
  HALL_STYLES,
  ROOM_SHAPES,
  ROOM_DOORS,
  CLOSETS,
  ROOM_GAPS,
  CONDITIONS,
  styleOf,
  generateFloors,
  layOut,
  makeRandom,
  shuffle,
} from './layout.mjs'
import {
  fetchImage,
  fitStairs,
  trimStrip,
  paintArt,
  paintStairs,
  toUrl,
  niceName,
  saveArt,
  saveTiles,
  saveStairs,
} from './art.mjs'
import { chooseImages, closeImageBrowser } from './image-browser.mjs'

const { ApplicationV2, DialogV2 } = foundry.applications.api

const APP_ID = 'map-generator'
const FLAG = 'mazeGenerator' // under flags.world; keep the key, maps already built use it
const MAX_CELLS = 10000
const WALL_WARNING = 2500
const MAX_FLOOR_TILES = 4000 // most separate floor tiles one scene should hold
const LIGHT_WARNING = 250
const SURPRISE = 'surprise'
// Never picked by surprise: the first is a pick of its own, the second would leave the map dark.
const NO_SURPRISE = { direction: ['auto'], lights: ['none'] }
const SLIDER = [10, 100] // grid squares the scene size sliders cover

const NEW_FLAG = 'mapGeneratorScene' // the scene was made here, so its first level may be renamed
const FLOOR_HEIGHT = 2 // grid squares from one floor to the next
const RETURN_KEY = 'map-generator.return'
// Added by the Fallout system's faulty-light.mjs. Without it, Foundry's own flicker is used.
const FAULTY = 'faultyLight'
const hasFaulty = () => !!CONFIG.Canvas?.lightAnimations?.[FAULTY]
const escapeText = (text) => String(text).replace(/[&<>"]/g, (ch) => `&#${ch.charCodeAt(0)};`)

const isMazeDoc = (doc) => !!doc.flags?.world?.[FLAG]
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

function backgroundPath(scene, level) {
  const src = level?.background?.src ?? (scene.levels ? null : scene.background?.src)
  return src && !/\.(webm|mp4|m4v|ogv)(\?|$)/i.test(src) ? src : null
}

/** After a resize Foundry redraws the canvas on its own; wait for that to settle. */
async function waitForCanvas(scene) {
  await new Promise((resolve) => setTimeout(resolve, 250))
  for (let i = 0; i < 100; i++) {
    if (canvas.scene !== scene || (canvas.ready && !canvas.loading)) return
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
}

async function createInBatches(scene, type, data) {
  for (let i = 0; i < data.length; i += 500) {
    await scene.createEmbeddedDocuments(type, data.slice(i, i + 500))
  }
}

/** The map generator window, tied to one scene. Open it with MapGenerator.start(). */
export default class MapGenerator extends ApplicationV2 {
  static DEFAULT_OPTIONS = {
    id: APP_ID,
    window: { title: 'Map Generator', icon: 'fa-solid fa-dungeon', resizable: false },
    position: { width: 920, height: 'auto' },
    actions: {
      reroll() {
        this.reroll()
      },
      build() {
        return this.build()
      },
      clear() {
        return this.clear()
      },
      showFloor(event, target) {
        this.floor = Number(target.dataset.floor)
        this.showFloorTabs()
        this.draw()
      },
      browseImages(event, target) {
        return this.browseImages(target.dataset.kind, target.dataset.label)
      },
      dropImage(event, target) {
        const { kind, path } = target.dataset
        this.settings[kind] = this.settings[kind].filter((p) => p !== path)
        this.showThumbs()
        this.refresh()
      },
    },
  }

  constructor(scene, level, options = {}) {
    super(options)
    this.scene = scene
    const remembered = scene.flags?.world?.[FLAG] ?? {}
    // The first floor goes on the level being viewed. If that is a floor this window added
    // earlier, go back to the one it started from.
    this.level =
      (level && isMazeDoc(level) && scene.levels.get(remembered.baseLevel)) || level || null
    // Scene levels arrived in v14. Scenes where the GM has already set up several levels keep
    // them: this window then only fills the one being viewed.
    const others = scene.levels?.filter((l) => !isMazeDoc(l) && l.id !== this.level?.id) ?? []
    this.canStack = !!scene.levels && !!this.level && !others.length
    // Only multi-level scenes need walls and lights pinned to a level.
    this.multiLevel = (scene.levels?.size ?? 0) > 1 && !!level
    this.floors = [] // one { maze, plan } per floor, first floor first
    this.floor = 0 // the one shown in the preview
    this.grid = scene.grid.size
    const squares = (px) => Math.max(1, Math.round(px / this.grid))
    this.original = { width: squares(scene.width), height: squares(scene.height) }
    this.images = new Map() // path -> loaded image, or null while loading or if broken
    this.strips = new Map() // wall path -> trimmed strip
    this.choices = {} // dropdowns as the GM left them; settings holds what they came out as
    this.settings = {
      style: 'building',
      roomSize: 'medium',
      roomShapes: 'lots',
      hallStyle: 'mixed',
      closets: 'some',
      roomGaps: 'some',
      roomDoors: 'doors',
      goal: 'across',
      direction: 'auto',
      entrances: 1,
      exits: 1,
      complexity: 5,
      corridor: 2,
      levels: 1,
      levelWay: 'up',
      stairways: 1,
      border: 0,
      floors: [],
      walls: [],
      stairArt: [],
      rotateFloors: false,
      tileMode: 'separate',
      clearings: 'few',
      openings: 'gap',
      lights: 'normal',
      lightStyle: 'fluorescent',
      condition: 'abandoned',
      dark: true,
      seed: Math.floor(Math.random() * 1e9),
      ...remembered,
      ...this.original,
    }
  }

  /** The floor on show in the preview. */
  get maze() {
    return this.floors[this.floor]?.maze ?? null
  }

  get plan() {
    return this.floors[this.floor]?.plan ?? null
  }

  /** Names players see when stairs ask whether to change floor. */
  floorName(i) {
    if (!i) return 'Ground Floor'
    return this.settings.levelWay === 'down' ? `Sublevel ${i}` : `Floor ${i + 1}`
  }

  /** Ask which scene to work on, then open the generator for it. */
  static async start() {
    if (!game.user.isGM) return ui.notifications.warn('Only a GM can generate a map.')
    const current = canvas.scene
    const buttons = [{ action: 'new', label: 'New scene', icon: 'fa-solid fa-plus', default: true }]
    if (current)
      buttons.push({ action: 'current', label: 'Edit current scene', icon: 'fa-solid fa-map' })
    const choice = await DialogV2.wait({
      classes: ['map-generator-dialog'],
      window: { title: 'Map Generator', icon: 'fa-solid fa-dungeon' },
      position: { width: 460 },
      content: `<p>Create a new scene for this map, or edit the scene you are on?</p>${
        current ? `<p>Current scene: <strong>${escapeText(current.name)}</strong></p>` : ''
      }`,
      buttons,
      rejectClose: false,
    })
    if (choice === 'current') return MapGenerator.open(current, canvas.level)
    if (choice === 'new') return MapGenerator.createScene()
  }

  /** Make an empty scene, show it to the GM only, and open the generator on it. */
  static async createScene() {
    const taken = new Set(game.scenes.map((s) => s.name))
    let name = 'New Map'
    for (let i = 2; taken.has(name); i++) name = `New Map ${i}`
    const scene = await Scene.implementation.create({
      name,
      width: 4000,
      height: 3000,
      grid: { size: 100 },
      flags: { world: { [NEW_FLAG]: true } },
    })
    if (!scene) return
    await scene.view()
    await waitForCanvas(scene)
    return MapGenerator.open(scene, canvas.scene === scene ? canvas.level : null)
  }

  static async open(scene, level) {
    await foundry.applications.instances.get(APP_ID)?.close({ animate: false })
    const app = new MapGenerator(scene, level)
    await app.render({ force: true })
    return app
  }

  get title() {
    const level = this.multiLevel ? ` (${this.level.name})` : ''
    return `Map Generator: ${this.scene.name}${level}`
  }

  async _renderHTML() {
    const s = this.settings
    const images = (kind, label) => `
      <div class="mz-files"><span>${label}</span>
        <button type="button" class="mz-pick" data-action="browseImages" data-kind="${kind}" data-label="${label}" aria-label="Browse ${label.toLowerCase()} images">Browse</button>
      </div>
      <div class="mz-thumbs" data-thumbs="${kind}"></div>`
    const number = (name, label, min, max) =>
      `<label class="mz-row"><span>${label}</span><input type="number" name="${name}" value="${s[name]}" min="${min}" max="${max}" step="1"></label>`
    // The slider covers everyday sizes; the box next to the label takes any size.
    const size = (name, label) => `
      <div class="mz-size">
        ${number(name, label, 3, 500)}
        <input type="range" data-slider="${name}" value="${s[name]}" min="${Math.min(SLIDER[0], s[name])}" max="${Math.max(SLIDER[1], s[name])}" step="1" aria-label="${label}">
      </div>`
    const select = (name, label, options) =>
      `<label class="mz-row"><span>${label}</span><select name="${name}">${Object.entries({
        // Hallways have a surprise of their own, which also checks what fits.
        ...(name === 'hallStyle' ? {} : { [SURPRISE]: 'Surprise me' }),
        ...options,
      })
        .map(
          ([v, text]) => `<option value="${v}"${v === s[name] ? ' selected' : ''}>${text}</option>`,
        )
        .join('')}</select><small data-picked="${name}"></small></label>`
    const check = (name, label, on) =>
      `<label class="mz-check"><input type="checkbox" name="${name}"${on ? ' checked' : ''}><span>${label}</span></label>`

    const root = document.createElement('div')
    root.className = 'mz'
    root.innerHTML = `
<label class="mz-name"><span>Scene name</span><input type="text" data-scene-name value="${escapeText(this.scene.name)}" maxlength="120" autocomplete="off"></label>
<div class="mz-form">
  <h4>Map size, in grid squares</h4>
  ${size('width', 'Scene width')}
  ${size('height', 'Scene height')}
  ${number('corridor', 'Hallway width', 1, 20)}
  ${number('border', 'Empty border', 0, 50)}
  <p class="mz-note" data-size-note></p>
  <h4>Layout</h4>
  ${select('style', 'Style', { building: 'Building', maze: 'Maze' })}
  ${select('goal', 'Solution', { across: 'Across the map', center: 'Center of the map' })}
  ${select('direction', 'Travel direction', { auto: 'Longest side', left: 'Left to right', right: 'Right to left', top: 'Top to bottom', bottom: 'Bottom to top' })}
  ${number('entrances', 'Entrances', 1, 12)}
  ${number('exits', 'Exits', 0, 12)}
  <p class="mz-note" data-goal-note></p>
  <label class="mz-row"><span>Complexity: <b data-complexity></b></span><input type="range" name="complexity" min="1" max="10" step="1" value="${s.complexity}"></label>
  ${select('roomSize', 'Room size', Object.fromEntries(Object.entries(ROOM_SIZES).map(([k, v]) => [k, v.label])))}
  ${select('roomShapes', 'Room shapes', Object.fromEntries(Object.entries(ROOM_SHAPES).map(([k, v]) => [k, v.label])))}
  ${select('closets', 'Closets and side rooms', Object.fromEntries(Object.entries(CLOSETS).map(([k, v]) => [k, v.label])))}
  ${select('roomGaps', 'Room spacing', Object.fromEntries(Object.entries(ROOM_GAPS).map(([k, v]) => [k, v.label])))}
  ${select('hallStyle', 'Hallways', HALL_STYLES)}
  ${select('roomDoors', 'Room doors', Object.fromEntries(Object.entries(ROOM_DOORS).map(([k, v]) => [k, v.label])))}
  ${select('clearings', 'Combat clearings', { none: 'None', few: 'A few', some: 'Some', many: 'Many' })}
  ${select('openings', 'Entrances and exits', { gap: 'Open gaps', door: 'Closed doors', locked: 'Locked doors' })}
  <h4 data-stack>Levels</h4>
  ${number('levels', 'Number of floors', 1, 6)}
  ${select('levelWay', 'Floors go', { up: 'Up', down: 'Down' })}
  ${number('stairways', 'Stairs between floors', 1, 3)}
  <p class="mz-note" data-stack data-level-note></p>
  <h4>Floor and walls</h4>
  ${images('floors', 'Floor')}
  ${check('rotateFloors', 'Randomly rotate floor tiles', s.rotateFloors)}
  ${images('walls', 'Wall')}
  <div data-stack>${images('stairArt', 'Stairs')}</div>
  ${select('tileMode', 'Place as', { separate: 'Editable tiles', single: 'One image' })}
  <p class="mz-note">Multiple images supported</p>
  <h4>Lights</h4>
  ${select('lights', 'Amount', { none: 'None', sparse: 'Sparse', normal: 'Normal', bright: 'Bright' })}
  ${select('lightStyle', 'Style', Object.fromEntries(Object.entries(LIGHT_STYLES).map(([k, v]) => [k, v.label])))}
  ${select('condition', 'Condition', Object.fromEntries(Object.entries(CONDITIONS).map(([k, v]) => [k, v.label])))}
  <p class="mz-note" data-light-note></p>
  ${check('dark', 'Make the scene fully dark', s.dark)}
  <p class="mz-note" data-dark-note></p>
</div>
<div class="mz-view">
  <div class="mz-floors" role="group" aria-label="Floor shown in the preview" hidden></div>
  <div class="mz-stage"><canvas></canvas></div>
  <div class="mz-bar">
    <span class="mz-key" style="--key:#6fdc6f">Entrance</span>
    <span class="mz-key" style="--key:#ff9f43">Exit</span>
    <span class="mz-key" style="--key:#ffd166">Center goal</span>
    <span class="mz-key" data-stair-key style="--key:#6db7ff">Stairs</span>
    <span>Dashed ring: flickering</span>
    <span>X: burnt out</span>
    ${check('showRoute', 'Show solution', true)}
    ${check('showLights', 'Show lights', true)}
  </div>
  <p class="mz-status" role="status"></p>
  <div class="mz-buttons">
    <button type="button" data-action="reroll"><i class="fa-solid fa-dice"></i> Reroll</button>
    <button type="button" class="main" data-action="build"><i class="fa-solid fa-hammer"></i> Build This Map</button>
    <button type="button" data-action="clear"><i class="fa-solid fa-trash"></i> Remove Map</button>
  </div>
</div>`
    return root
  }

  _replaceHTML(result, content) {
    content.replaceChildren(result)
  }

  _onRender(context, options) {
    super._onRender?.(context, options)
    const root = this.element.querySelector('.mz')
    this.root = root
    this.showThumbs()
    root
      .querySelector('[data-scene-name]')
      .addEventListener('change', (event) => this.renameScene(event.target))
    root.addEventListener('input', (event) => {
      if ('sceneName' in event.target.dataset) return
      this.matchSlider(event.target)
      clearTimeout(this.timer)
      this.timer = setTimeout(() => this.refresh(), 80)
    })
    const src = backgroundPath(this.scene, this.level)
    if (src) {
      const image = new Image()
      image.onload = () => {
        this.image = image
        this.draw()
      }
      image.src = toUrl(src)
    }
    this.refresh()
  }

  _onClose(options) {
    clearTimeout(this.timer)
    closeImageBrowser()
    super._onClose?.(options)
  }

  showThumbs() {
    for (const box of this.root.querySelectorAll('[data-thumbs]')) {
      const kind = box.dataset.thumbs
      box.replaceChildren(
        ...this.settings[kind].map((path) => {
          const button = document.createElement('button')
          button.type = 'button'
          Object.assign(button.dataset, { action: 'dropImage', kind, path })
          button.title = `Remove ${niceName(path)}`
          button.setAttribute('aria-label', button.title)
          const image = document.createElement('img')
          image.crossOrigin = 'anonymous' // so the map itself can use the same download
          image.src = toUrl(path)
          image.alt = ''
          button.append(image)
          return button
        }),
      )
    }
  }

  /** Choose the images for one list. Ones already in Foundry are used where they are. */
  async browseImages(kind, label) {
    if (this.busy) return
    const chosen = await chooseImages({ kind, label, chosen: this.settings[kind] })
    if (!chosen || this.busy || !this.root?.isConnected) return
    this.settings[kind] = chosen
    this.showThumbs()
    this.refresh()
  }

  /** Saved as soon as the GM leaves the field, whether or not a map gets built. */
  async renameScene(input) {
    const name = input.value.trim()
    if (!name || name === this.scene.name) {
      input.value = this.scene.name
      return
    }
    try {
      await this.scene.update({ name })
      if (this.window?.title) this.window.title.textContent = this.title
    } catch (err) {
      console.error('Map Generator |', err)
      input.value = this.scene.name
      this.say(`The scene couldn't be renamed: ${err.message}`, true)
    }
  }

  field(name) {
    return this.root.querySelector(`[name="${name}"]`)
  }

  /** Keep a size slider and its number box showing the same value. */
  matchSlider(changed) {
    if (changed.dataset.slider) {
      this.field(changed.dataset.slider).value = changed.value
      return
    }
    const slider = this.root.querySelector(`[data-slider="${changed.name}"]`)
    const value = Number(changed.value)
    if (!slider || !value) return
    // Make room for a typed size outside the slider's range.
    slider.min = Math.max(3, Math.min(SLIDER[0], value))
    slider.max = Math.min(500, Math.max(SLIDER[1], value))
    slider.value = value
  }

  /**
   * What "Surprise me" stands for in one dropdown. Each dropdown has its own dice, thrown again
   * only by Reroll, so changing one setting never changes the others.
   */
  surprise({ name, options }) {
    const values = [...options]
      .map((option) => option.value)
      .filter((value) => value !== SURPRISE && !NO_SURPRISE[name]?.includes(value))
    const salt = [...name].reduce((sum, ch) => (sum * 31 + ch.charCodeAt(0)) % 1e9, 7)
    return values[Math.floor(makeRandom(this.settings.seed + salt)() * values.length)]
  }

  /** Show what each "Surprise me" came out as. */
  showPicked() {
    for (const note of this.root.querySelectorAll('[data-picked]')) {
      const list = this.field(note.dataset.picked)
      const value = this.settings[list.name]
      const show = list.value === SURPRISE && !list.disabled
      note.textContent = show
        ? `Picked: ${[...list.options].find((option) => option.value === value)?.text ?? value}`
        : ''
    }
  }

  readSettings() {
    const s = this.settings
    for (const el of this.root.querySelectorAll('.mz-form [name]')) {
      if (el.type === 'checkbox') s[el.name] = el.checked
      else if (el.type === 'number' || el.type === 'range') {
        const value = Math.round(Number(el.value))
        const min = el.name === 'exits' ? (s.goal === 'across' ? 1 : 0) : Number(el.min)
        s[el.name] = Math.min(Number(el.max), Math.max(min, Number.isFinite(value) ? value : min))
      } else {
        this.choices[el.name] = el.value
        s[el.name] = el.value === SURPRISE ? this.surprise(el) : el.value
      }
    }
    return s
  }

  get resized() {
    return (
      this.settings.width !== this.original.width || this.settings.height !== this.original.height
    )
  }

  /** Scene pixel size: untouched unless the user typed a different size. */
  get pixelSize() {
    const { width, height } = this.settings
    return {
      width: width === this.original.width ? this.scene.width : width * this.grid,
      height: height === this.original.height ? this.scene.height : height * this.grid,
    }
  }

  mazeRect(x, y) {
    const inset = this.settings.border * this.grid
    const { width, height } = this.pixelSize
    return { x: x + inset, y: y + inset, width: width - inset * 2, height: height - inset * 2 }
  }

  /** Recalculate the maze from the current settings and redraw the preview. */
  refresh() {
    if (!this.root?.isConnected) return
    const s = this.readSettings()
    const across = s.goal === 'across'
    this.field('direction').disabled = !across
    this.field('exits').min = across ? 1 : 0
    this.field('lightStyle').disabled = s.lights === 'none'
    this.field('rotateFloors').disabled = !s.floors.length
    this.field('tileMode').disabled = !s.floors.length && !s.walls.length
    const fire = s.lightStyle === 'fire'
    this.field('condition').disabled = s.lights === 'none' || fire
    this.root.querySelector('[data-light-note]').textContent =
      s.lights === 'none'
        ? ''
        : fire
          ? 'Firelight always flickers gently.'
          : s.condition === 'working'
            ? 'Every light works.'
            : `Some lights flicker and some are burnt out. Burnt-out ones are placed switched off.${hasFaulty() ? '' : " Using Foundry's built-in flicker."}`
    const level = this.scene.environment?.darknessLevel ?? this.scene.darkness ?? 0
    this.root.querySelector('[data-dark-note]').textContent =
      !s.dark && level < 0.5
        ? 'This scene is as bright as daylight, so lights you or tokens add will barely show.'
        : ''
    this.root.querySelector('[data-complexity]').textContent = s.complexity
    this.root.querySelector('[data-goal-note]').textContent = across
      ? 'Entrances and exits sit on opposite sides.'
      : 'The goal is a chamber in the middle. Exits are extra ways out; 0 is fine.'
    this.root.querySelector('[data-size-note]').textContent = this.resized
      ? 'Building will resize the scene. The background image stretches to fit, and existing tokens and tiles stay where they are.'
      : s.border
        ? 'The border leaves room outside the walls for tokens to gather.'
        : "The map fills the whole scene. Tokens outside its edge can't see creatures inside, so add a border of 3 or more if players start outside."

    const stacked = this.canStack && s.levels > 1
    for (const el of this.root.querySelectorAll('[data-stack]')) el.hidden = !this.canStack
    this.field('levels').closest('label').hidden = !this.canStack
    this.field('levelWay').closest('label').hidden = !stacked
    this.field('stairways').closest('label').hidden = !stacked
    this.root.querySelector('[data-stair-key]').hidden = !stacked
    this.root.querySelector('[data-level-note]').textContent = stacked
      ? `Entrances are on the first floor. The ${across ? 'exit' : 'center goal'} is on the last.`
      : ''

    const rect = this.mazeRect(0, 0)
    const building = s.style === 'building'
    // Only show the settings that this style uses.
    for (const [name, on] of [
      ['roomSize', building],
      ['roomShapes', building],
      ['closets', building],
      ['roomGaps', building],
      ['hallStyle', building && across],
      ['roomDoors', building],
      ['clearings', !building],
    ]) {
      this.field(name).closest('label').hidden = !on
    }
    const unit = building ? 1 : s.corridor // grid squares per cell
    const least = building ? 8 : 3
    const cols = Math.floor(rect.width / this.grid / unit + 1e-6)
    const rows = Math.floor(rect.height / this.grid / unit + 1e-6)
    const levels = stacked ? s.levels : 1
    const squares = levels * (rect.width / this.grid) * (rect.height / this.grid)
    // A surprise shouldn't pick something that can't be built.
    if (this.choices.tileMode === SURPRISE && s.floors.length && squares > MAX_FLOOR_TILES)
      s.tileMode = 'single'
    this.showPicked()
    this.floors = []
    if (building && (cols < least || rows < least)) {
      this.say('A building needs at least 8 by 8 squares inside the border.', true)
    } else if (cols < least || rows < least) {
      this.say(
        'That leaves no room for a map. Use narrower corridors, a smaller border or a bigger scene.',
        true,
      )
    } else if (cols * rows > MAX_CELLS) {
      this.say(
        `That would be ${(cols * rows).toLocaleString()} cells, which could freeze Foundry. Use wider corridors or a smaller scene.`,
        true,
      )
    } else if (s.tileMode === 'separate' && s.floors.length && squares > MAX_FLOOR_TILES) {
      this.say(
        `That would need more than ${MAX_FLOOR_TILES.toLocaleString()} floor tiles, which could freeze Foundry. Set "Place as" to "One image", or use fewer floors or a smaller scene.`,
        true,
      )
    } else {
      const d = this.scene.dimensions
      this.origin = { x: d.sceneX, y: d.sceneY }
      try {
        this.floors = generateFloors({
          ...s,
          levels,
          cols,
          rows,
          corridor: unit,
          hall: Math.min(s.corridor, 6),
        }).map((maze) => ({
          maze,
          plan: layOut(maze, this.mazeRect(d.sceneX, d.sceneY), this.grid),
        }))
        this.say(this.summary(unit))
      } catch (err) {
        console.error('Map Generator |', err)
        this.say(`That layout didn't work out: ${err.message}. Try Reroll or a bigger scene.`, true)
      }
    }
    this.showFloorTabs()
    this.updateButtons()
    this.draw()
  }

  /** One line about the whole map, all floors together. */
  summary(unit) {
    const s = this.settings
    const total = (count) => this.floors.reduce((sum, floor) => sum + count(floor), 0)
    const steps = Math.round(total(({ maze }) => maze.routeCells) * unit)
    const placed = this.floors[0].maze.openings.filter((p) => p.kind === 'entrance').length
    const exits = this.floors.at(-1).maze.openings.filter((p) => p.kind === 'exit').length
    const walls = total(({ plan }) => plan.walls.length)
    const lights = total(({ plan }) => plan.lights.length)
    const rooms = total(({ maze }) => maze.areas?.filter((a) => !a.hall && !a.solid).length ?? 0)
    const parts = [this.floors.every(({ maze }) => maze.solvable) ? 'Solvable.' : 'Not solvable.']
    if (this.floors.length > 1) parts.push(`${this.floors.length} floors.`)
    if (rooms) parts.push(`${plural(rooms, 'room')}.`)
    parts.push(
      `The shortest route is about ${steps} squares.`,
      `Uses ${plural(walls, 'wall')} and ${plural(lights, 'light')}${this.lightSummary()}.`,
    )
    if (placed < s.entrances || exits < s.exits)
      parts.push(
        `Only ${plural(placed, 'entrance')} and ${plural(exits, 'exit')} fit at this size.`,
      )
    if (walls > WALL_WARNING || lights > LIGHT_WARNING)
      parts.push('That is a lot for slower computers; wider hallways or fewer lights will help.')
    return parts.join(' ')
  }

  /** Buttons for choosing which floor the preview shows. */
  showFloorTabs() {
    const box = this.root.querySelector('.mz-floors')
    if (this.floor >= this.floors.length) this.floor = 0
    box.hidden = this.floors.length < 2
    box.replaceChildren(
      ...(box.hidden ? [] : this.floors).map((_, i) => {
        const button = document.createElement('button')
        button.type = 'button'
        Object.assign(button.dataset, { action: 'showFloor', floor: i })
        button.textContent = this.floorName(i)
        button.setAttribute('aria-pressed', String(i === this.floor))
        return button
      }),
    )
  }

  loadImage(path) {
    if (!this.images.has(path)) {
      this.images.set(path, null)
      const done = fetchImage(path).then((image) => {
        if (image) {
          this.images.set(path, image)
          this.draw()
          return
        }
        console.warn(`Map Generator | Couldn't load ${path}`)
        this.say(`${niceName(path)} couldn't be loaded. Remove it, or try another image.`, true)
      })
      this.loading = Promise.all([this.loading, done])
    }
    return this.images.get(path)
  }

  /** The chosen floor and wall images, or null when none are chosen or loaded yet. */
  getArt(seed = this.maze?.seed) {
    const s = this.settings
    const floors = s.floors.map((f) => this.loadImage(f)).filter(Boolean)
    const strips = s.walls
      .filter((f) => this.loadImage(f))
      .map((f) => {
        if (!this.strips.has(f)) this.strips.set(f, trimStrip(this.images.get(f)))
        return this.strips.get(f)
      })
    return floors.length || strips.length ? { floors, strips, seed, rotate: s.rotateFloors } : null
  }

  /**
   * The image for one end of a flight of stairs, as { path, image }, or null for the built-in
   * picture. Both ends of a flight always get the same one, and images are never turned.
   */
  stairImage(index, { to, x, y }) {
    const paths = this.settings.stairArt
    if (!paths.length) return null
    const lower = Math.min(index, to)
    const flights = this.floors.flatMap(({ plan }, i) =>
      plan.stairs.filter((k) => k.to > i).map((k) => ({ ...k, from: i })),
    )
    const n = flights.findIndex((k) => k.from === lower && k.x === x && k.y === y)
    // Every image is used once before any repeats.
    const order = shuffle([...paths], makeRandom(this.settings.seed + 9))
    const path = order[Math.max(0, n) % order.length]
    return { path, image: this.loadImage(path) }
  }

  lightSummary() {
    const lights = this.floors.flatMap(({ plan }) => plan.lights)
    const count = (state) => lights.filter((l) => l.state === state).length
    const parts = [
      [count('flicker'), 'flickering'],
      [count('dead'), 'burnt out'],
    ].filter(([n]) => n)
    return parts.length ? ` (${parts.map(([n, word]) => `${n} ${word}`).join(', ')})` : ''
  }

  updateButtons() {
    if (!this.root?.isConnected) return
    const button = (name) => this.root.querySelector(`[data-action="${name}"]`)
    button('build').disabled = this.busy || !this.plan
    button('reroll').disabled = !!this.busy
    button('clear').disabled =
      this.busy ||
      !['walls', 'lights', 'tiles', 'regions', 'levels'].some((name) =>
        this.scene[name]?.some(isMazeDoc),
      )
  }

  say(text, bad = false) {
    const el = this.root?.querySelector('.mz-status')
    if (!el) return
    el.textContent = text
    el.classList.toggle('bad', bad)
  }

  reroll() {
    this.settings.seed = Math.floor(Math.random() * 1e9)
    this.refresh()
  }

  draw() {
    if (!this.root?.isConnected) return
    const view = this.root.querySelector('canvas')
    const stage = view.parentElement
    const { width, height } = this.pixelSize
    const scale = Math.min((stage.clientWidth - 24) / width, (stage.clientHeight - 24) / height)
    const ratio = window.devicePixelRatio || 1
    const w = Math.max(1, width * scale)
    const h = Math.max(1, height * scale)
    const pad = 8
    view.width = Math.round((w + pad * 2) * ratio)
    view.height = Math.round((h + pad * 2) * ratio)
    view.style.width = `${w + pad * 2}px`
    view.style.height = `${h + pad * 2}px`
    const g = view.getContext('2d')
    g.scale(ratio, ratio)
    g.translate(pad, pad)
    g.fillStyle = '#1d2117'
    g.fillRect(0, 0, w, h)
    if (this.image && !this.floor) {
      g.globalAlpha = 0.45
      g.drawImage(this.image, 0, 0, w, h)
      g.globalAlpha = 1
    }
    if (!this.plan) return
    const X = (x) => (x - this.origin.x) * scale
    const Y = (y) => (y - this.origin.y) * scale
    const { walls, solids, openings, lights, routes, chamber } = this.plan

    const art = this.getArt()
    if (art) {
      g.save()
      g.translate(-this.origin.x * scale, -this.origin.y * scale)
      paintArt(g, this.plan, art, this.grid, scale)
      g.restore()
    }
    {
      // Solid ground between rooms.
      g.fillStyle = '#0b0c08'
      const { xs, ys, roomOf, solidRoom } = this.plan
      roomOf?.forEach((room, cell) => {
        if (!solidRoom[room]) return
        const c = cell % (xs.length - 1)
        const r = Math.floor(cell / (xs.length - 1))
        g.fillRect(X(xs[c]), Y(ys[r]), X(xs[c + 1]) - X(xs[c]) + 0.5, Y(ys[r + 1]) - Y(ys[r]) + 0.5)
      })
    }
    if (chamber) {
      g.fillStyle = 'rgba(255, 209, 102, 0.35)'
      g.fillRect(
        X(chamber.x),
        Y(chamber.y),
        X(chamber.x2) - X(chamber.x),
        Y(chamber.y2) - Y(chamber.y),
      )
    }
    if (this.field('showLights').checked) {
      for (const l of lights) {
        const { color } = styleOf(this.settings.lightStyle, l.tint)
        const r = Math.max(4, this.grid * scale * 1.5)
        if (l.state !== 'steady') {
          // Dashed ring = flickering, small cross = burnt out.
          const k = Math.max(3, r * 0.35)
          g.strokeStyle = l.state === 'dead' ? '#a3a89a' : color
          g.lineWidth = 1.5
          g.setLineDash(l.state === 'dead' ? [] : [3, 2])
          g.beginPath()
          if (l.state === 'dead') {
            g.moveTo(X(l.x) - k, Y(l.y) - k)
            g.lineTo(X(l.x) + k, Y(l.y) + k)
            g.moveTo(X(l.x) + k, Y(l.y) - k)
            g.lineTo(X(l.x) - k, Y(l.y) + k)
          } else g.arc(X(l.x), Y(l.y), k * 1.7, 0, Math.PI * 2)
          g.stroke()
          g.setLineDash([])
          if (l.state === 'dead') continue
        }
        const glow = g.createRadialGradient(X(l.x), Y(l.y), 0, X(l.x), Y(l.y), r)
        glow.addColorStop(0, `${color}cc`)
        glow.addColorStop(1, `${color}00`)
        g.fillStyle = glow
        g.fillRect(X(l.x) - r, Y(l.y) - r, r * 2, r * 2)
      }
    }
    if (this.field('showRoute').checked) {
      g.lineWidth = 2
      g.lineJoin = g.lineCap = 'round'
      for (const route of routes) {
        g.strokeStyle = route.kind === 'exit' ? '#ff9f43' : '#6fdc6f'
        g.beginPath()
        for (const p of route.points) g.lineTo(X(p.x), Y(p.y))
        g.stroke()
      }
    }
    g.fillStyle = '#8f927f'
    if (!art) {
      for (const [x1, y1, x2, y2] of solids) g.fillRect(X(x1), Y(y1), X(x2) - X(x1), Y(y2) - Y(y1))
      for (const { line, corner } of this.plan.cuts) {
        g.beginPath()
        for (const [x, y] of [corner, ...line]) g.lineTo(X(x), Y(y))
        g.fill()
      }
    }
    g.strokeStyle = '#f7f3e3'
    g.lineWidth = 1
    g.lineCap = 'square'
    g.beginPath()
    if (!art?.strips.length)
      for (const [x1, y1, x2, y2] of walls) {
        g.moveTo(X(x1), Y(y1))
        g.lineTo(X(x2), Y(y2))
      }
    g.stroke()

    // Inside doors.
    g.strokeStyle = '#d08a4a'
    g.lineWidth = 3
    g.lineCap = 'butt'
    g.beginPath()
    for (const {
      c: [x1, y1, x2, y2],
      missing,
    } of this.plan.doors) {
      if (missing) continue
      g.moveTo(X(x1), Y(y1))
      g.lineTo(X(x2), Y(y2))
    }
    g.stroke()

    for (const spot of this.plan.stairs) {
      const { x, y, width: w1, height: h1, to } = spot
      const up = to > this.floor === (this.settings.levelWay !== 'down')
      this.steps ??= { up: paintStairs(96, true), down: paintStairs(96, false) }
      const own = this.stairImage(this.floor, spot)?.image
      if (own) {
        const box = fitStairs(own, spot)
        g.drawImage(own, X(box.x), Y(box.y), box.width * scale, box.height * scale)
      } else g.drawImage(this.steps[up ? 'up' : 'down'], X(x), Y(y), w1 * scale, h1 * scale)
      g.strokeStyle = '#6db7ff'
      g.lineWidth = 2
      g.strokeRect(X(x), Y(y), w1 * scale, h1 * scale)
    }

    // Arrows point into the maze at entrances and out of it at exits.
    for (const p of openings) {
      const [x1, y1, x2, y2] = p.c
      const inward = { left: 0, top: Math.PI / 2, right: Math.PI, bottom: -Math.PI / 2 }[p.side]
      const size = Math.max(6, Math.min(11, this.grid * scale))
      g.save()
      g.translate((X(x1) + X(x2)) / 2, (Y(y1) + Y(y2)) / 2)
      g.rotate(inward)
      if (p.kind === 'exit') g.rotate(Math.PI)
      g.fillStyle = p.kind === 'exit' ? '#ff9f43' : '#6fdc6f'
      g.strokeStyle = '#0a0c07'
      g.lineWidth = 1
      g.beginPath()
      g.moveTo(size * 0.8, 0)
      g.lineTo(-size * 0.7, size * 0.8)
      g.lineTo(-size * 0.7, -size * 0.8)
      g.closePath()
      g.fill()
      g.stroke()
      g.restore()
    }
  }

  /** Levels this map covers: the first floor plus any floors added here earlier. */
  get ownLevels() {
    const added = this.scene.levels?.filter(isMazeDoc).map((l) => l.id) ?? []
    return new Set([this.level?.id, ...(this.canStack ? added : [])])
  }

  /** Documents on the levels this map covers. */
  existing(collection) {
    const own = this.ownLevels
    return (
      collection?.filter(
        (doc) => !this.multiLevel || !doc.levels?.size || [...doc.levels].some((id) => own.has(id)),
      ) ?? []
    )
  }

  /** Decide what to delete. Resolves to null when the user backs out. */
  async askAboutExisting() {
    const walls = this.existing(this.scene.walls)
    const lights = this.existing(this.scene.lights)
    const oldWalls = walls.filter(isMazeDoc)
    const oldTiles = this.existing(this.scene.tiles).filter(isMazeDoc)
    const oldLights = lights.filter(isMazeDoc)
    const otherLights = lights.filter((l) => !isMazeDoc(l))
    if (!walls.length) return { walls: [], lights: oldLights, tiles: oldTiles }

    const mixed = oldWalls.length > 0 && oldWalls.length < walls.length
    const where = this.multiLevel && !this.canStack ? 'This level' : 'This scene'
    const buttons = [
      {
        action: 'erase',
        label: 'Erase walls and regenerate',
        icon: 'fa-solid fa-eraser',
        default: true,
        callback: (event, button) =>
          button.form?.elements.otherLights?.checked ? 'eraseLights' : 'erase',
      },
    ]
    if (mixed)
      buttons.push({ action: 'maze', label: 'Replace old map only', icon: 'fa-solid fa-rotate' })
    if (!oldWalls.length && walls.length)
      buttons.push({ action: 'keep', label: 'Keep walls and add map', icon: 'fa-solid fa-plus' })
    buttons.push({ action: 'cancel', label: 'Cancel', icon: 'fa-solid fa-xmark' })

    const choice = await DialogV2.wait({
      classes: ['map-generator-dialog'],
      window: { title: 'Scene already has walls' },
      position: { width: 520 },
      content: `
        <p>${where} already has ${plural(walls.length, 'wall')}${oldWalls.length ? `, ${oldWalls.length} from an earlier map` : ''}. Erase the walls and regenerate?</p>
        ${oldTiles.length > 1 ? '<p>Generated floor and wall tiles are replaced, including any you edited.</p>' : ''}
        ${this.multiLevel && !this.canStack ? '<p>Walls shared with other levels are included.</p>' : ''}
        ${!oldWalls.length && walls.length ? '<p>If you keep them, they could block the route through the map.</p>' : ''}
        ${otherLights.length ? `<label style="display:flex;gap:6px;align-items:center"><input type="checkbox" name="otherLights"> Also erase ${plural(otherLights.length, 'light')} that didn't come from the generator</label>` : ''}`,
      buttons,
      rejectClose: false,
    })
    if (choice === 'erase') return { walls, lights: oldLights, tiles: oldTiles }
    if (choice === 'eraseLights') return { walls, lights, tiles: oldTiles }
    if (choice === 'maze') return { walls: oldWalls, lights: oldLights, tiles: oldTiles }
    if (choice === 'keep') return { walls: [], lights: oldLights, tiles: oldTiles }
    return null
  }

  async build() {
    clearTimeout(this.timer)
    if (this.busy) return
    await this.renameScene(this.root.querySelector('[data-scene-name]'))
    this.refresh() // pick up anything typed in the last moment
    if (!this.plan) return
    this.busy = true
    this.updateButtons()
    let message = null
    let failed = false
    try {
      message = await this.place()
    } catch (err) {
      console.error('Map Generator |', err)
      failed = true
      message = `The map wasn't finished (${err.message}). Use Remove Map to clear any leftovers.`
    }
    this.busy = false
    this.refresh()
    if (message) this.say(message, failed)
  }

  async place() {
    const { scene } = this
    const s = { ...this.settings }
    const count = this.floors.length
    const remove = await this.askAboutExisting()
    if (!remove) return null
    remove.regions = this.existing(scene.regions).filter(isMazeDoc)
    const old = Object.fromEntries(
      Object.entries(remove).map(([k, docs]) => [k, docs.map((d) => d.id)]),
    )
    this.say('Building...')

    const update = {}
    if (this.resized) Object.assign(update, this.pixelSize)
    if (s.dark) {
      update['environment.darknessLevel'] = 1
      update['environment.globalLight.enabled'] = false
    }
    const { width, height, ...remembered } = s
    update[`flags.world.${FLAG}`] = {
      ...remembered,
      ...this.choices,
      baseLevel: this.level?.id ?? null,
    }
    const redraws = this.resized
    await scene.update(update)
    if (redraws) await waitForCanvas(scene)
    this.original = { width, height }

    // Padding can shift the map when the size changes, so measure again before placing.
    const d = scene.dimensions
    this.origin = { x: d.sceneX, y: d.sceneY }
    const rect = this.mazeRect(d.sceneX, d.sceneY)
    for (const floor of this.floors) floor.plan = layOut(floor.maze, rect, this.grid)

    if (count > 1) s.stairArt.forEach((f) => this.loadImage(f))
    await this.loading // full-size images may still be on their way
    const art = this.getArt()
    if (
      (art?.floors.length ?? 0) < s.floors.length ||
      (count > 1 && s.stairArt.some((f) => !this.loadImage(f))) ||
      (art?.strips.length ?? 0) < s.walls.length
    ) {
      throw new Error("an image couldn't be loaded; remove it from the list and try again")
    }

    const steps = count > 1 && !s.stairArt.length ? await saveStairs() : null
    const { levels, spare } = await this.prepareLevels(count)
    const made = { Tile: [], Wall: [], AmbientLight: [], Region: [] }
    for (const [index, level] of levels.entries()) {
      const { tiles, walls, lights } = await this.floorData(index, level, s, steps)
      made.Tile.push(...tiles)
      made.Wall.push(...walls)
      made.AmbientLight.push(...lights)
      made.Region.push(...this.stairRegions(index, levels))
    }

    // Create first and erase second: if anything fails, the old walls are still there.
    this.say('Building...')
    for (const [type, data] of Object.entries(made)) await createInBatches(scene, type, data)
    if (old.tiles.length) await scene.deleteEmbeddedDocuments('Tile', old.tiles)
    if (old.walls.length) await scene.deleteEmbeddedDocuments('Wall', old.walls)
    if (old.lights.length) await scene.deleteEmbeddedDocuments('AmbientLight', old.lights)
    if (old.regions.length) await scene.deleteEmbeddedDocuments('Region', old.regions)
    await this.removeLevels(spare)
    this.draw()
    // Everything is saved by now. New lights only work after a reload, and players looking at
    // this scene need it as well.
    if (game.users.some((u) => u.active && !u.isSelf && u.viewedScene === scene.id))
      game.socket.emit('reload')
    // A reload lands on the active scene, so leave a note to come back to this one.
    try {
      sessionStorage.setItem(RETURN_KEY, scene.id)
    } catch {
      /* storage is optional */
    }
    setTimeout(() => window.location.reload(), 500)
    return 'Built. Reloading Foundry... Open the generator again to reroll with these settings.'
  }

  /**
   * Give every floor a scene level. The first floor keeps the level it is on; floors from an
   * earlier build are reused. Levels no longer needed come back as spare.
   */
  async prepareLevels(count) {
    const { scene } = this
    const added = this.canStack
      ? scene.levels.filter((l) => isMazeDoc(l) && l.id !== this.level.id)
      : []
    if (count < 2) return { levels: [this.level], spare: added }
    const down = this.settings.levelWay === 'down'
    const height = FLOOR_HEIGHT * scene.grid.distance
    const now = this.level.elevation?.bottom
    const ground = Number.isFinite(now) ? now : 0
    const range = (i) => {
      const bottom = ground + (down ? -i : i) * height
      return { bottom, top: bottom + height }
    }
    const changes = [{ _id: this.level.id, elevation: range(0) }]
    if (scene.flags?.world?.[NEW_FLAG]) changes[0].name = this.floorName(0)
    const reused = added.slice(0, count - 1)
    reused.forEach((l, i) =>
      changes.push({ _id: l.id, name: this.floorName(i + 1), elevation: range(i + 1) }),
    )
    await scene.updateEmbeddedDocuments('Level', changes)
    const missing = []
    for (let i = reused.length + 1; i < count; i++) {
      missing.push({
        name: this.floorName(i),
        elevation: range(i),
        flags: { world: { [FLAG]: true } },
      })
    }
    const created = missing.length ? await scene.createEmbeddedDocuments('Level', missing) : []
    this.multiLevel = true
    return { levels: [this.level, ...reused, ...created], spare: added.slice(count - 1) }
  }

  /** Delete floors that are no longer used, unless the GM has put something of their own there. */
  async removeLevels(levels) {
    const { scene } = this
    const kinds = ['tokens', 'walls', 'lights', 'tiles', 'regions', 'drawings', 'notes', 'sounds']
    const empty = levels.filter(
      ({ id }) =>
        !kinds.some((kind) =>
          scene[kind]?.some((doc) => doc.level === id || doc.levels?.has?.(id)),
        ),
    )
    if (empty.length)
      await scene.deleteEmbeddedDocuments(
        'Level',
        empty.map((l) => l.id),
      )
    this.multiLevel = (scene.levels?.size ?? 0) > 1 && !!this.level
    return levels.length - empty.length
  }

  /** Stairs up from one floor: a region that offers to move tokens between its two levels. */
  stairRegions(index, levels) {
    return this.floors[index].plan.stairs
      .filter(({ to }) => to > index)
      .map(({ to, x, y, width, height }) => ({
        name: `Stairs: ${this.floorName(index)} to ${this.floorName(to)}`,
        color: '#6db7ff',
        shapes: [{ type: 'rectangle', x, y, width, height, rotation: 0, anchorX: 0, anchorY: 0 }],
        elevation: { bottom: null, top: null },
        levels: [levels[index].id, levels[to].id],
        behaviors: [{ type: 'changeLevel', name: 'Change level', system: { movementActions: [] } }],
        flags: { world: { [FLAG]: true } },
      }))
  }

  /** Everything that goes on one floor. */
  async floorData(index, level, s, steps) {
    const { scene } = this
    const { maze, plan } = this.floors[index]
    const art = this.getArt(maze.seed)
    const tag = (documentName) => {
      const data = { flags: { world: { [FLAG]: true } } }
      const fields = CONFIG[documentName].documentClass.schema?.fields ?? {}
      if (this.multiLevel && 'levels' in fields) data.levels = [level.id]
      return data
    }
    // No restriction values given = Foundry's own standard wall. With wall art, sight and light
    // use the terrain setting: they pass the near face, show the art, and stop at the far face.
    const terrain = (CONST.EDGE_SENSE_TYPES ?? CONST.WALL_SENSE_TYPES).LIMITED
    const seen = art?.strips.length ? { sight: terrain, light: terrain } : {}
    const walls = plan.walls.map((c) => ({ c, ...seen, ...tag('Wall') }))
    for (const { c, missing } of plan.doors) {
      if (!missing)
        walls.push({
          c,
          door: CONST.WALL_DOOR_TYPES.DOOR,
          ds: CONST.WALL_DOOR_STATES.CLOSED,
          ...tag('Wall'),
        })
    }
    if (s.openings !== 'gap') {
      const ds =
        s.openings === 'locked' ? CONST.WALL_DOOR_STATES.LOCKED : CONST.WALL_DOOR_STATES.CLOSED
      for (const p of plan.openings)
        walls.push({ c: p.c, door: CONST.WALL_DOOR_TYPES.DOOR, ds, ...tag('Wall') })
    }
    const perSquare = scene.grid.distance
    const elevation = this.multiLevel ? level.elevation?.bottom : null
    const lights = plan.lights.map((l) => {
      const reach = Math.max(5, l.squares + 2)
      const style = styleOf(s.lightStyle, l.tint)
      let animation = { ...style.animation }
      if (l.state !== 'steady') {
        // Each light gets its own rhythm.
        const pace = Math.round(l.vary * 4)
        animation = hasFaulty()
          ? { type: FAULTY, speed: 3 + pace, intensity: 3 + pace }
          : { type: 'torch', speed: 6 + pace, intensity: 6 + pace }
      }
      return {
        x: l.x,
        y: l.y,
        hidden: l.state === 'dead',
        ...(Number.isFinite(elevation) ? { elevation } : {}),
        config: {
          dim: reach * perSquare,
          bright: (reach / 2) * perSquare,
          color: style.color,
          alpha: 0.35,
          animation,
        },
        ...tag('AmbientLight'),
      }
    })

    let tiles = []
    const separate = s.tileMode === 'separate'
    const pieces = []
    if (art) {
      this.say(
        `Painting ${this.floors.length > 1 ? this.floorName(index) : 'the floor and walls'}...`,
      )
      const saved = separate
        ? await saveTiles(
            plan,
            art,
            {
              floors: s.floors.map(niceName),
              walls: s.walls.map(niceName),
            },
            this.grid,
          )
        : await saveArt(`${scene.id}${this.multiLevel ? `-${level.id}` : ''}`, plan, art, this.grid)
      pieces.push(...saved)
    }
    for (const spot of plan.stairs) {
      const { to, ...box } = spot
      const own = this.stairImage(index, spot)
      const up = to > index === (s.levelWay !== 'down')
      const name = `Stairs to ${this.floorName(to)}`
      if (own) pieces.push({ ...fitStairs(own.image, box), name, src: own.path, sort: -940 })
      else pieces.push({ ...box, name, src: steps[up ? 'up' : 'down'], sort: -940 })
    }
    if (pieces.length) {
      const named = 'name' in (CONFIG.Tile.documentClass.schema?.fields ?? {})
      const base = tag('Tile')
      // From v14 on, a tile's x and y mark its center; before that, its top-left corner.
      const centered = game.release.generation >= 14
      tiles = pieces.map(({ src, x, y, width, height, name, rotation = 0, sort = -1000 }) => ({
        x: centered ? Math.round(x + width / 2) : x,
        y: centered ? Math.round(y + height / 2) : y,
        width,
        height,
        texture: { src, anchorX: 0.5, anchorY: 0.5 },
        locked: !separate,
        rotation,
        sort,
        ...(named && name ? { name } : {}),
        ...(Number.isFinite(elevation) ? { elevation } : {}),
        ...base,
      }))
    }
    return { tiles, walls, lights }
  }

  async clear() {
    if (this.busy) return
    const { scene } = this
    const mine = (name) =>
      this.existing(scene[name])
        .filter(isMazeDoc)
        .map((d) => d.id)
    const found = {
      Tile: mine('tiles'),
      Wall: mine('walls'),
      AmbientLight: mine('lights'),
      Region: mine('regions'),
    }
    const levels = this.canStack
      ? scene.levels.filter((l) => isMazeDoc(l) && l.id !== this.level.id)
      : []
    if (!levels.length && Object.values(found).every((ids) => !ids.length))
      return this.say('There is no generated map here to remove.')
    this.busy = true
    this.updateButtons()
    try {
      for (const [type, ids] of Object.entries(found)) {
        if (ids.length) await scene.deleteEmbeddedDocuments(type, ids)
      }
      const kept = levels.length ? await this.removeLevels(levels) : 0
      const parts = [
        `Removed ${plural(found.Wall.length, 'wall')} and ${plural(found.AmbientLight.length, 'light')}.`,
        'The generated floor is gone too. Your own walls, lights and tiles were left alone.',
      ]
      if (kept) parts.push(`${plural(kept, 'floor')} stayed because something of yours is on it.`)
      this.say(parts.join(' '))
    } catch (err) {
      console.error('Map Generator |', err)
      this.say(`Couldn't remove everything: ${err.message}`, true)
    }
    this.busy = false
    this.updateButtons()
  }
}

// After the reload that follows a build, take the GM back to the scene they were building.
Hooks.once('ready', () => {
  let id = null
  try {
    id = sessionStorage.getItem(RETURN_KEY)
    sessionStorage.removeItem(RETURN_KEY)
  } catch {
    /* storage is optional */
  }
  const scene = id && game.user.isGM ? game.scenes.get(id) : null
  if (scene && canvas.scene !== scene) scene.view()
})
