/**
 * Map Generator: image browser.
 *
 * Foundry's own file browser picks one file at a time. This one reads the same folders but lets
 * the GM tick as many images as they like, in several folders. Images are used where they are,
 * so nothing is copied into the world. Files uploaded or dropped here are saved with the world.
 */

import { artFolder, niceName, picker, toUrl, uploadImages } from './art.mjs'

const { ApplicationV2 } = foundry.applications.api

const APP_ID = 'map-generator-images'
const FOLDER_KEY = 'map-generator.folder' // where each list was last browsed, in this browser
const HINT =
  'Click images to select them. Shift+click selects everything in between. Drag files here to upload them.'
const TYPES = /\.(png|webp|jpe?g)$/i

const decoded = (path) => {
  try {
    return decodeURIComponent(path)
  } catch {
    return path
  }
}
const lastPart = (path) => decoded(path.replace(/\/+$/, '')).split('/').pop()
const byName = (a, b) => lastPart(a).localeCompare(lastPart(b), undefined, { numeric: true })

function recall(kind) {
  try {
    const { source, folder } = JSON.parse(localStorage.getItem(`${FOLDER_KEY}.${kind}`)) ?? {}
    if (typeof folder === 'string') return { source, folder }
  } catch {
    /* storage is optional */
  }
  return { source: 'data', folder: '' }
}

/** The places Foundry can browse. S3 needs a bucket as well, so it is left out. */
function findSources() {
  const names = {
    data: 'User data',
    public: 'Core data',
    forgevtt: 'Forge assets',
    'forge-bazaar': 'Forge bazaar',
  }
  let keys = []
  try {
    keys = Object.keys(new (picker())({ type: 'image' }).sources)
  } catch {
    /* use the standard two */
  }
  if (!keys.includes('data')) keys = ['data', 'public']
  return keys.filter((key) => key !== 's3').map((key) => ({ key, name: names[key] ?? key }))
}

class ImageBrowser extends ApplicationV2 {
  static DEFAULT_OPTIONS = {
    id: APP_ID,
    window: { title: 'Choose Images', icon: 'fa-solid fa-images', resizable: true },
    position: { width: 760, height: 640 },
    actions: {
      openSource(event, target) {
        return this.browse(target.dataset.source, '')
      },
      openFolder(event, target) {
        return this.browse(this.source, target.dataset.path)
      },
      toggleImage(event, target) {
        this.toggle(target.dataset.path, event.shiftKey)
      },
      toggleAll() {
        const shown = this.shown()
        const all = shown.every((path) => this.chosen.has(path))
        for (const path of shown) all ? this.chosen.delete(path) : this.chosen.add(path)
        this.showChosen()
      },
      clearAll() {
        this.chosen.clear()
        this.showChosen()
      },
      accept() {
        this.result = [...this.chosen]
        return this.close()
      },
      cancel() {
        return this.close()
      },
    },
  }

  constructor({ kind, label, chosen, done }) {
    super()
    this.kind = kind
    this.label = label
    this.done = done
    this.result = null // stays null unless the GM accepts
    this.chosen = new Set(chosen)
    this.source = 'data'
    this.folder = ''
    this.dirs = []
    this.files = []
    this.last = null // where a Shift+click range starts
    this.visit = 0
  }

  get title() {
    return `Choose Images: ${this.label}`
  }

  async _renderHTML() {
    const root = document.createElement('div')
    root.className = 'mi'
    root.innerHTML = `
<div class="mi-top">
  <div class="mi-sources" role="group" aria-label="Where to look"></div>
  <input type="search" class="mi-filter" placeholder="Filter by name" aria-label="Filter by name" autocomplete="off">
</div>
<nav class="mi-path" aria-label="Folder"></nav>
<div class="mi-list"></div>
<p class="mi-note" role="status"></p>
<div class="mi-buttons">
  <button type="button" data-action="toggleAll"></button>
  <button type="button" data-action="clearAll">Clear selection</button>
  <label class="mi-upload" title="Or drag files into this window"><i class="fa-solid fa-upload"></i> Upload<input type="file" multiple accept=".png,.webp,.jpg,.jpeg" aria-label="Upload images"></label>
  <button type="button" data-action="cancel">Cancel</button>
  <button type="button" class="main" data-action="accept"></button>
</div>
<div class="mi-drop" aria-hidden="true">Drop images to upload them</div>`
    return root
  }

  _replaceHTML(result, content) {
    content.replaceChildren(result)
  }

  _onRender(context, options) {
    super._onRender?.(context, options)
    this.root = this.element.querySelector('.mi')
    this.filter = this.root.querySelector('.mi-filter')
    this.filter.addEventListener('input', () => this.showList())
    this.say(HINT)
    const input = this.root.querySelector('.mi-upload input')
    input.addEventListener('change', () => {
      const files = [...input.files]
      input.value = '' // lets the same file be picked again later
      this.upload(files)
    })
    this.listenForDrops()
    this.sources = findSources()
    const { source, folder } = recall(this.kind)
    const known = this.sources.some(({ key }) => key === source)
    this.browse(known ? source : 'data', known ? folder : '')
  }

  _onClose(options) {
    super._onClose?.(options)
    this.visit++ // drop any folder still loading
    this.done(this.result)
  }

  async browse(source, folder) {
    const visit = ++this.visit
    const list = this.root.querySelector('.mi-list')
    list.setAttribute('aria-busy', 'true')
    let found
    try {
      found = await picker().browse(source, folder)
    } catch (err) {
      if (visit !== this.visit) return
      // The remembered folder may have been moved or renamed since.
      if (folder) {
        console.warn('Map Generator |', err)
        ui.notifications.warn(`The folder "${lastPart(folder)}" couldn't be opened.`)
        return this.browse(source, '')
      }
      console.error('Map Generator |', err)
      found = { dirs: [], files: [] }
    }
    if (visit !== this.visit) return
    this.source = source
    this.folder = folder
    this.dirs = [...(found.dirs ?? [])].sort(byName)
    this.files = (found.files ?? []).filter((path) => TYPES.test(path.split('?')[0])).sort(byName)
    this.last = null
    this.filter.value = ''
    try {
      localStorage.setItem(`${FOLDER_KEY}.${this.kind}`, JSON.stringify({ source, folder }))
    } catch {
      /* storage is optional */
    }
    list.removeAttribute('aria-busy')
    this.showPath()
    this.showList()
    list.scrollTop = 0
  }

  say(text, bad = false) {
    const note = this.root.querySelector('.mi-note')
    note.textContent = text
    note.classList.toggle('bad', bad)
  }

  /** Files dragged in from the computer. The whole window counts, title bar included. */
  listenForDrops() {
    const box = this.element
    const show = (on) => this.root.classList.toggle('dropping', on)
    const hasFiles = (event) => event.dataTransfer?.types.includes('Files')
    box.addEventListener('dragover', (event) => {
      if (!hasFiles(event)) return
      event.preventDefault() // or the browser would open the file instead
      event.stopPropagation()
      event.dataTransfer.dropEffect = this.busy ? 'none' : 'copy'
      show(!this.busy)
    })
    box.addEventListener('dragleave', (event) => {
      if (!box.contains(event.relatedTarget)) show(false)
    })
    box.addEventListener('drop', (event) => {
      if (!hasFiles(event)) return
      event.preventDefault()
      event.stopPropagation()
      show(false)
      this.upload([...event.dataTransfer.files])
    })
  }

  /** Save files from the computer with the world, select them, and show where they went. */
  async upload(files) {
    if (this.busy || !files.length) return
    const images = files.filter((file) => TYPES.test(file.name))
    const skipped = files.length - images.length
    const left = skipped ? ` ${skipped} skipped: only PNG, WebP and JPG images work.` : ''
    if (!images.length) return this.say('Only PNG, WebP and JPG images can be added.', true)
    const count = `${images.length} ${images.length === 1 ? 'image' : 'images'}`
    this.busy = true
    this.showChosen()
    this.say(`Uploading ${count}...`)
    try {
      const paths = await uploadImages(images, this.files)
      for (const path of paths) this.chosen.add(path)
      const folder = `${artFolder()}/images`
      // Stay put if every file was already in this folder.
      if (!paths.every((path) => this.files.includes(path))) await this.browse('data', folder)
      this.say(`Added and selected ${count}.${left}`)
    } catch (err) {
      console.error('Map Generator |', err)
      this.say(`Those images couldn't be added: ${err.message}`, true)
    }
    this.busy = false
    this.showChosen()
  }

  /** The images that pass the filter. */
  shown() {
    const text = this.filter.value.trim().toLowerCase()
    return this.files.filter(
      (path) =>
        lastPart(path).toLowerCase().includes(text) || niceName(path).toLowerCase().includes(text),
    )
  }

  toggle(path, range) {
    const shown = this.shown()
    const on = !this.chosen.has(path)
    const from = range ? shown.indexOf(this.last) : -1
    const to = shown.indexOf(path)
    const picked = from < 0 ? [path] : shown.slice(Math.min(from, to), Math.max(from, to) + 1)
    for (const item of picked) on || from >= 0 ? this.chosen.add(item) : this.chosen.delete(item)
    this.last = path
    this.showChosen()
  }

  button(action, path, text) {
    const button = document.createElement('button')
    button.type = 'button'
    button.dataset.action = action
    if (path !== null) button.dataset.path = path
    if (text) button.textContent = text
    return button
  }

  showPath() {
    this.root.querySelector('.mi-sources').replaceChildren(
      ...this.sources.map(({ key, name }) => {
        const button = this.button('openSource', null, name)
        button.dataset.source = key
        button.setAttribute('aria-pressed', key === this.source)
        return button
      }),
    )
    const parts = this.folder.split('/').filter(Boolean)
    const steps = [this.button('openFolder', '', 'Top folder')]
    parts.forEach((part, i) => {
      steps.push('/', this.button('openFolder', parts.slice(0, i + 1).join('/'), decoded(part)))
    })
    steps.at(-1).setAttribute('aria-current', 'true')
    this.root.querySelector('.mi-path').replaceChildren(...steps)
  }

  showList() {
    const text = this.filter.value.trim().toLowerCase()
    const folders = this.dirs
      .filter((path) => lastPart(path).toLowerCase().includes(text))
      .map((path) => {
        const button = this.button('openFolder', path, null)
        button.className = 'mi-folder'
        const icon = document.createElement('i')
        icon.className = 'fa-solid fa-folder'
        button.append(icon, lastPart(path))
        return button
      })
    const images = this.shown().map((path) => {
      const button = this.button('toggleImage', path, null)
      button.className = 'mi-image'
      button.title = lastPart(path)
      const image = document.createElement('img')
      image.crossOrigin = 'anonymous' // so the map itself can use the same download
      image.loading = 'lazy' // folders can hold hundreds of large pictures
      image.decoding = 'async'
      image.src = toUrl(path)
      image.alt = ''
      image.draggable = false // or dragging one would look like a file to upload
      const name = document.createElement('span')
      name.textContent = niceName(path)
      button.append(image, name)
      return button
    })
    const list = this.root.querySelector('.mi-list')
    list.replaceChildren(...folders, ...images)
    if (!folders.length && !images.length) {
      const empty = document.createElement('p')
      empty.textContent = text ? 'Nothing here matches that name.' : 'No images in this folder.'
      list.append(empty)
    }
    this.showChosen()
  }

  showChosen() {
    for (const button of this.root.querySelectorAll('.mi-image'))
      button.setAttribute('aria-pressed', this.chosen.has(button.dataset.path))
    const shown = this.shown()
    const all = this.root.querySelector('[data-action="toggleAll"]')
    all.disabled = !shown.length
    all.textContent =
      shown.length && shown.every((path) => this.chosen.has(path))
        ? 'Unselect this folder'
        : 'Select all here'
    this.root.querySelector('[data-action="clearAll"]').disabled = !this.chosen.size
    this.root.querySelector('.mi-upload').classList.toggle('busy', !!this.busy)
    const count = this.chosen.size
    this.root.querySelector('[data-action="accept"]').disabled = !!this.busy
    this.root.querySelector('[data-action="accept"]').textContent = count
      ? `Use ${count} ${count === 1 ? 'image' : 'images'}`
      : 'Use no images'
  }
}

/**
 * Let the GM choose images. Starts with the ones already in use selected.
 * Resolves to the full new list, or null if they cancel.
 */
export async function chooseImages({ kind, label, chosen }) {
  await closeImageBrowser()
  return new Promise((done) => {
    new ImageBrowser({ kind, label, chosen, done }).render({ force: true })
  })
}

export async function closeImageBrowser() {
  await foundry.applications.instances.get(APP_ID)?.close({ animate: false })
}
