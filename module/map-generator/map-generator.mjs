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
  CONDITIONS,
  styleOf,
  generateMaze,
  layOut,
} from './layout.mjs'
import { trimStrip, paintArt, toUrl, uploadImages, niceName, saveArt, saveTiles } from './art.mjs'

const { ApplicationV2, DialogV2 } = foundry.applications.api

const APP_ID = 'map-generator'
const FLAG = 'mazeGenerator' // under flags.world; the macro version used the same key
const MAX_CELLS = 10000
const WALL_WARNING = 2500
const MAX_FLOOR_TILES = 4000 // most separate floor tiles one scene should hold
const LIGHT_WARNING = 250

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
    // Only multi-level scenes (v14) need walls and lights pinned to the level being viewed.
    this.level = level ?? null
    this.multiLevel = (scene.levels?.size ?? 0) > 1 && !!level
    this.grid = scene.grid.size
    const squares = (px) => Math.max(1, Math.round(px / this.grid))
    this.original = { width: squares(scene.width), height: squares(scene.height) }
    this.images = new Map() // path -> loaded image, or null while loading or if broken
    this.strips = new Map() // wall path -> trimmed strip
    this.settings = {
      style: 'building',
      roomSize: 'medium',
      roomShapes: 'lots',
      hallStyle: 'mixed',
      roomDoors: 'doors',
      goal: 'across',
      direction: 'auto',
      entrances: 1,
      exits: 1,
      complexity: 5,
      corridor: 2,
      border: 0,
      floors: [],
      walls: [],
      rotateFloors: false,
      tileMode: 'separate',
      clearings: 'few',
      openings: 'gap',
      lights: 'normal',
      lightStyle: 'fluorescent',
      condition: 'abandoned',
      dark: true,
      seed: Math.floor(Math.random() * 1e9),
      ...(scene.flags?.world?.[FLAG] ?? {}),
      ...this.original,
    }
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
        <label class="mz-pick">Add images<input type="file" multiple accept=".png,.webp,.jpg,.jpeg" data-pick="${kind}" aria-label="Add ${label.toLowerCase()} images"></label>
      </div>
      <div class="mz-thumbs" data-thumbs="${kind}"></div>`
    const number = (name, label, min, max) =>
      `<label class="mz-row"><span>${label}</span><input type="number" name="${name}" value="${s[name]}" min="${min}" max="${max}" step="1"></label>`
    const select = (name, label, options) =>
      `<label class="mz-row"><span>${label}</span><select name="${name}">${Object.entries(options)
        .map(
          ([v, text]) => `<option value="${v}"${v === s[name] ? ' selected' : ''}>${text}</option>`,
        )
        .join('')}</select></label>`
    const check = (name, label, on) =>
      `<label class="mz-check"><input type="checkbox" name="${name}"${on ? ' checked' : ''}><span>${label}</span></label>`

    const root = document.createElement('div')
    root.className = 'mz'
    root.innerHTML = `
<label class="mz-name"><span>Scene name</span><input type="text" data-scene-name value="${escapeText(this.scene.name)}" maxlength="120" autocomplete="off"></label>
<div class="mz-form">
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
  ${select('hallStyle', 'Hallways', HALL_STYLES)}
  ${select('roomDoors', 'Room doors', Object.fromEntries(Object.entries(ROOM_DOORS).map(([k, v]) => [k, v.label])))}
  ${select('clearings', 'Combat clearings', { none: 'None', few: 'A few', some: 'Some', many: 'Many' })}
  ${select('openings', 'Entrances and exits', { gap: 'Open gaps', door: 'Closed doors', locked: 'Locked doors' })}
  <h4>Size, in grid squares</h4>
  ${number('width', 'Scene width', 3, 500)}
  ${number('height', 'Scene height', 3, 500)}
  ${number('corridor', 'Hallway width', 1, 20)}
  ${number('border', 'Empty border', 0, 50)}
  <p class="mz-note" data-size-note></p>
  <h4>Floor and walls</h4>
  ${images('floors', 'Floor')}
  ${check('rotateFloors', 'Randomly rotate floor tiles', s.rotateFloors)}
  ${images('walls', 'Wall')}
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
  <div class="mz-stage"><canvas></canvas></div>
  <div class="mz-bar">
    <span class="mz-key" style="--key:#6fdc6f">Entrance</span>
    <span class="mz-key" style="--key:#ff9f43">Exit</span>
    <span class="mz-key" style="--key:#ffd166">Center goal</span>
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
    for (const input of root.querySelectorAll('[data-pick]')) {
      input.addEventListener('change', () => this.addImages(input))
    }
    this.showThumbs()
    root
      .querySelector('[data-scene-name]')
      .addEventListener('change', (event) => this.renameScene(event.target))
    root.addEventListener('input', (event) => {
      if (event.target.dataset.pick || 'sceneName' in event.target.dataset) return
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
          image.src = toUrl(path)
          image.alt = ''
          button.append(image)
          return button
        }),
      )
    }
  }

  async addImages(input) {
    const kind = input.dataset.pick
    const files = [...input.files]
    input.value = '' // lets the same file be picked again later
    if (!files.length || this.busy) return
    this.busy = true
    this.updateButtons()
    this.say(`Adding ${plural(files.length, 'image')}...`)
    let error = null
    try {
      const paths = await uploadImages(files)
      for (const path of paths) {
        this.images.delete(path) // a file with the same name may have new contents
        this.strips.delete(path)
      }
      this.settings[kind] = [...new Set([...this.settings[kind], ...paths])]
    } catch (err) {
      console.error('Map Generator |', err)
      error = err
    }
    this.busy = false
    if (!this.root?.isConnected) return
    this.showThumbs()
    this.refresh()
    if (error) this.say(`Those images couldn't be added: ${error.message}`, true)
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

  readSettings() {
    const s = this.settings
    for (const el of this.root.querySelectorAll('.mz-form [name]')) {
      if (el.type === 'checkbox') s[el.name] = el.checked
      else if (el.type === 'number' || el.type === 'range') {
        const value = Math.round(Number(el.value))
        const min = el.name === 'exits' ? (s.goal === 'across' ? 1 : 0) : Number(el.min)
        s[el.name] = Math.min(Number(el.max), Math.max(min, Number.isFinite(value) ? value : min))
      } else s[el.name] = el.value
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

    const rect = this.mazeRect(0, 0)
    const building = s.style === 'building'
    // Only show the settings that this style uses.
    for (const [name, on] of [
      ['roomSize', building],
      ['roomShapes', building],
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
    this.maze = null
    this.plan = null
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
    } else if (
      s.tileMode === 'separate' &&
      s.floors.length &&
      (rect.width / this.grid) * (rect.height / this.grid) > MAX_FLOOR_TILES
    ) {
      this.say(
        `That would need more than ${MAX_FLOOR_TILES.toLocaleString()} floor tiles, which could freeze Foundry. Set "Place as" to "One image" or make the scene smaller.`,
        true,
      )
    } else {
      this.maze = generateMaze({ ...s, cols, rows, corridor: unit, hall: Math.min(s.corridor, 6) })
      const d = this.scene.dimensions
      this.origin = { x: d.sceneX, y: d.sceneY }
      this.plan = layOut(this.maze, this.mazeRect(d.sceneX, d.sceneY), this.grid)
      const steps = Math.round(this.maze.routeCells * unit)
      const placed = this.maze.openings.filter((p) => p.kind === 'entrance').length
      const exits = this.maze.openings.length - placed
      const cut =
        placed < s.entrances || exits < s.exits
          ? ` Only ${plural(placed, 'entrance')} and ${plural(exits, 'exit')} fit at this size.`
          : ''
      const heavy =
        this.plan.walls.length > WALL_WARNING || this.plan.lights.length > LIGHT_WARNING
          ? ' That is a lot for slower computers; wider corridors or fewer lights will help.'
          : ''
      const rooms = building
        ? `${plural(this.maze.areas.filter((a) => !a.hall).length, 'room')}. `
        : ''
      this.say(
        `Solvable. ${rooms}The shortest route is about ${steps} squares. Uses ${plural(this.plan.walls.length, 'wall')} and ${plural(this.plan.lights.length, 'light')}${this.lightSummary()}.${cut}${heavy}`,
      )
    }
    this.updateButtons()
    this.draw()
  }

  loadImage(path) {
    if (!this.images.has(path)) {
      this.images.set(path, null)
      const image = new Image()
      const done = new Promise((resolve) => {
        image.onload = () => {
          this.images.set(path, image)
          resolve()
          this.draw()
        }
        image.onerror = () => {
          console.warn(`Map Generator | Couldn't load ${path}`)
          resolve()
        }
      })
      this.loading = Promise.all([this.loading, done])
      image.src = toUrl(path)
    }
    return this.images.get(path)
  }

  /** The chosen floor and wall images, or null when none are chosen or loaded yet. */
  getArt() {
    const s = this.settings
    const floors = s.floors.map((f) => this.loadImage(f)).filter(Boolean)
    const strips = s.walls
      .filter((f) => this.loadImage(f))
      .map((f) => {
        if (!this.strips.has(f)) this.strips.set(f, trimStrip(this.images.get(f)))
        return this.strips.get(f)
      })
    return floors.length || strips.length
      ? { floors, strips, seed: s.seed, rotate: s.rotateFloors }
      : null
  }

  lightSummary() {
    const count = (state) => this.plan.lights.filter((l) => l.state === state).length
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
      this.busy || !['walls', 'lights', 'tiles'].some((name) => this.scene[name].some(isMazeDoc))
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
    if (this.image) {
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

  /** Walls or lights that affect the level being built on. */
  existing(collection) {
    return collection.filter(
      (doc) => !this.multiLevel || !doc.levels?.size || doc.levels.has(this.level.id),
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
    const where = this.multiLevel ? 'This level' : 'This scene'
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
        ${this.multiLevel ? '<p>Walls shared with other levels are included.</p>' : ''}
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
    const { scene, maze } = this
    const s = { ...this.settings }
    const remove = await this.askAboutExisting()
    if (!remove) return null
    const oldWallIds = remove.walls.map((d) => d.id)
    const oldLightIds = remove.lights.map((d) => d.id)
    const oldTileIds = remove.tiles.map((d) => d.id)
    this.say('Building...')

    const update = {}
    if (this.resized) Object.assign(update, this.pixelSize)
    if (s.dark) {
      update['environment.darknessLevel'] = 1
      update['environment.globalLight.enabled'] = false
    }
    const { width, height, ...remembered } = s
    update[`flags.world.${FLAG}`] = remembered
    const redraws = this.resized
    await scene.update(update)
    if (redraws) await waitForCanvas(scene)
    this.original = { width, height }

    // Padding can shift the map when the size changes, so measure again before placing.
    const d = scene.dimensions
    this.origin = { x: d.sceneX, y: d.sceneY }
    const plan = (this.plan = layOut(maze, this.mazeRect(d.sceneX, d.sceneY), this.grid))

    const tag = (documentName) => {
      const data = { flags: { world: { [FLAG]: true } } }
      const fields = CONFIG[documentName].documentClass.schema?.fields ?? {}
      if (this.multiLevel && 'levels' in fields) data.levels = [this.level.id]
      return data
    }
    await this.loading // full-size images may still be on their way
    const art = this.getArt()
    if ((art?.floors.length ?? 0) < s.floors.length || (art?.strips.length ?? 0) < s.walls.length) {
      throw new Error("an image couldn't be loaded; remove it from the list and try again")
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
    const elevation = this.multiLevel ? this.level.elevation?.bottom : null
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
    if (art) {
      this.say('Painting the floor and walls...')
      const separate = s.tileMode === 'separate'
      const pieces = separate
        ? await saveTiles(
            plan,
            art,
            { floors: s.floors.map(niceName), walls: s.walls.map(niceName) },
            this.grid,
          )
        : await saveArt(
            `${scene.id}${this.multiLevel ? `-${this.level.id}` : ''}`,
            plan,
            art,
            this.grid,
          )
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
      this.say('Building...')
    }

    // Create first and erase second: if anything fails, the old walls are still there.
    await createInBatches(scene, 'Tile', tiles)
    await createInBatches(scene, 'Wall', walls)
    await createInBatches(scene, 'AmbientLight', lights)
    if (oldTileIds.length) await scene.deleteEmbeddedDocuments('Tile', oldTileIds)
    if (oldWallIds.length) await scene.deleteEmbeddedDocuments('Wall', oldWallIds)
    if (oldLightIds.length) await scene.deleteEmbeddedDocuments('AmbientLight', oldLightIds)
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

  async clear() {
    if (this.busy) return
    const walls = this.existing(this.scene.walls)
      .filter(isMazeDoc)
      .map((d) => d.id)
    const lights = this.existing(this.scene.lights)
      .filter(isMazeDoc)
      .map((d) => d.id)
    const tiles = this.existing(this.scene.tiles)
      .filter(isMazeDoc)
      .map((d) => d.id)
    if (!walls.length && !lights.length && !tiles.length)
      return this.say('There is no generated map here to remove.')
    this.busy = true
    this.updateButtons()
    try {
      if (tiles.length) await this.scene.deleteEmbeddedDocuments('Tile', tiles)
      if (walls.length) await this.scene.deleteEmbeddedDocuments('Wall', walls)
      if (lights.length) await this.scene.deleteEmbeddedDocuments('AmbientLight', lights)
      this.say(
        `Removed ${plural(walls.length, 'wall')} and ${plural(lights.length, 'light')}. The generated floor is gone too. Your own walls, lights and tiles were left alone.`,
      )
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
