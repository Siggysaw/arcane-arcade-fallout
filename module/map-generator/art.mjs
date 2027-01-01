/**
 * Map Generator: artwork.
 *
 * Paints floors and walls from the chosen images and saves the results with the world, either as
 * one picture or as separate pictures for editable tiles.
 */

import { makeRandom, shuffle } from './layout.mjs'

const ART_SCALE = 256 // image pixels per grid square; smaller images fill one square

function makeCanvas(width, height) {
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(width))
  c.height = Math.max(1, Math.round(height))
  return c
}

export function resized(source, width, height) {
  const c = makeCanvas(width, height)
  const g = c.getContext('2d')
  g.imageSmoothingQuality = 'high'
  g.drawImage(source, 0, 0, c.width, c.height)
  return c
}

/**
 * Wall images are usually a strip across a mostly empty square; keep only the strip.
 * A picture that fills its whole square is treated as a material, so take a band of it.
 */
export function trimStrip(image) {
  const c = makeCanvas(image.naturalWidth, image.naturalHeight)
  const g = c.getContext('2d', { willReadFrequently: true })
  g.drawImage(image, 0, 0)
  const { data } = g.getImageData(0, 0, c.width, c.height)
  let top = -1
  let bottom = -1
  for (let y = 0; y < c.height; y++) {
    for (let x = 0; x < c.width; x++) {
      if (data[(y * c.width + x) * 4 + 3] <= 40) continue
      if (top < 0) top = y
      bottom = y
      break
    }
  }
  if (top < 0) return c
  if (bottom - top + 1 >= c.height * 0.9 && c.width < c.height * 3) {
    const band = Math.min(c.height, Math.round(ART_SCALE * 0.2))
    top = Math.floor((c.height - band) / 2)
    bottom = top + band - 1
  }
  const strip = makeCanvas(c.width, bottom - top + 1)
  strip.getContext('2d').drawImage(c, 0, -top)
  return strip
}

/** Whole numbers of grid squares an image covers, so any size lines up with the grid. */
const squaresOf = (pixels) => Math.max(1, Math.round(pixels / ART_SCALE))

/** Every floor square with the image it rolled. Preview, single image and tiles all share this. */
function floorSquares({ xs, ys, roomOf, solidRoom }, art, grid) {
  const roll = makeRandom(art.seed + 3)
  const spin = makeRandom(art.seed + 5) // separate dice, so turning never changes which image lands where
  const squares = []
  // In a building each room keeps one floor. Every image is dealt out before any repeats.
  // The solid ground between rooms stays empty.
  const byRoom = new Map()
  let deck = []
  const deal = (room) => {
    if (!byRoom.has(room)) {
      const wanted = !solidRoom[room] && art.floors.length
      if (wanted && !deck.length) deck = shuffle([...art.floors.keys()], roll)
      byRoom.set(room, wanted ? deck.pop() : -1)
    }
    return byRoom.get(room)
  }
  for (let r = 0; r < ys.length - 1; r++) {
    for (let c = 0; c < xs.length - 1; c++) {
      for (let y = ys[r]; y < ys[r + 1]; y += grid) {
        for (let x = xs[c]; x < xs[c + 1]; x += grid) {
          const pick = roomOf
            ? deal(roomOf[r * (xs.length - 1) + c])
            : art.floors.length
              ? Math.floor(roll() * art.floors.length)
              : -1
          const x2 = Math.min(x + grid, xs[c + 1])
          const y2 = Math.min(y + grid, ys[r + 1])
          // Quarter turns. A cut-off square at the map's edge only fits upside down.
          let turn = art.rotate ? Math.floor(spin() * 4) : 0
          if (x2 - x !== y2 - y) turn -= turn % 2
          if (pick >= 0) squares.push({ pick, turn, x, y, x2, y2 })
        }
      }
    }
  }
  return squares
}

/** Every straight wall with the image it rolled. */
function wallPicks({ runs }, art) {
  const roll = makeRandom(art.seed + 4)
  return runs.map((run) => ({ run, pick: Math.floor(roll() * art.strips.length) }))
}

/** A wall image at its drawn size. Natural size where possible, but always wider than the wall
 *  itself (WALL_DEPTH) so the art sticks out on both sides, and never so thick it fills the corridor. */
function sizeStrip(source, square) {
  const thick = Math.min(0.32, Math.max(0.25, source.height / ART_SCALE)) * square
  return resized(source, Math.max(1, source.width / ART_SCALE) * square, thick)
}

/** Paint one cut corner: solid ground behind, wall art (if any) along the cut. */
function paintCut(g, { line, corner }, brush, k) {
  g.fillStyle = '#0b0b0a'
  g.beginPath()
  g.moveTo(corner[0] * k, corner[1] * k)
  for (const [x, y] of line) g.lineTo(x * k, y * k)
  g.closePath()
  g.fill()
  if (!brush) return
  const { high, pattern } = brush
  let walked = 0
  for (let i = 1; i < line.length; i++) {
    const [[x1, y1], [x2, y2]] = [line[i - 1], line[i]]
    const length = Math.hypot(x2 - x1, y2 - y1) * k
    const reach = high * (line.length > 2 ? 0.2 : 0.35) // overlap so joints don't gap
    g.save()
    g.translate(x1 * k, y1 * k)
    g.rotate(Math.atan2(y2 - y1, x2 - x1))
    g.translate(-walked, -high / 2)
    g.fillStyle = pattern
    g.fillRect(walked - reach, 0, length + reach * 2, high)
    g.restore()
    walked += length
  }
}

/** The wall image each cut corner rolled. */
function cutPicks({ cuts }, art) {
  const roll = makeRandom(art.seed + 6)
  return cuts.map((shape) => ({ shape, pick: Math.floor(roll() * art.strips.length) }))
}

/**
 * Paint floor and walls. g must already be shifted so that scene pixel (x, y) lands on
 * (x * k, y * k). Used by the small preview and by the full-size build alike.
 */
export function paintArt(g, plan, art, grid, k) {
  const square = grid * k
  const { solids } = plan
  const fill = (x1, y1, x2, y2) => {
    const left = Math.round(x1 * k)
    const top = Math.round(y1 * k)
    g.fillRect(left, top, Math.round(x2 * k) - left, Math.round(y2 * k) - top)
  }

  if (art.floors.length) {
    const patterns = art.floors.map((image) =>
      g.createPattern(
        resized(
          image,
          squaresOf(image.naturalWidth) * square,
          squaresOf(image.naturalHeight) * square,
        ),
        'repeat',
      ),
    )
    for (const { pick, turn, x, y, x2, y2 } of floorSquares(plan, art, grid)) {
      g.fillStyle = '#100f0c' // shows through grates and broken floors
      fill(x, y, x2, y2)
      g.fillStyle = patterns[pick]
      if (!turn) {
        fill(x, y, x2, y2)
        continue
      }
      const left = Math.round(x * k)
      const top = Math.round(y * k)
      const wide = Math.round(x2 * k) - left
      const high = Math.round(y2 * k) - top
      const [w, h] = turn % 2 ? [high, wide] : [wide, high]
      g.save()
      g.translate(left + wide / 2, top + high / 2)
      g.rotate((turn * Math.PI) / 2)
      // Shift the pattern back so the square keeps its own part of the image.
      g.translate(-(left + wide / 2), -(top + high / 2))
      g.fillRect(left + (wide - w) / 2, top + (high - h) / 2, w, h)
      g.restore()
    }
  }

  if (!art.strips.length) {
    g.fillStyle = '#0b0b0a'
    for (const s of solids) fill(...s)
    for (const shape of plan.cuts) paintCut(g, shape, null, k)
    return
  }
  const brushes = art.strips.map((source) => {
    const strip = sizeStrip(source, square)
    return { high: strip.height, pattern: g.createPattern(strip, 'repeat') }
  })
  for (const { shape, pick } of cutPicks(plan, art)) paintCut(g, shape, brushes[pick], k)
  const walls = wallPicks(plan, art).map(({ run, pick }) => ({ run, ...brushes[pick] }))
  g.fillStyle = 'rgba(0, 0, 0, 0.3)'
  for (const {
    run: [x1, y1, x2, y2],
    high,
  } of walls) {
    const shade = high * 0.3
    g.fillRect(
      x1 * k - high / 2 - shade,
      y1 * k - high / 2 - shade,
      (x2 - x1) * k + high + shade * 2,
      (y2 - y1) * k + high + shade * 2,
    )
  }
  for (const {
    run: [x1, y1, x2, y2],
    high,
    pattern,
  } of walls) {
    g.fillStyle = pattern
    const flat = y1 === y2
    g.save()
    if (flat) g.translate(0, Math.round(y1 * k - high / 2))
    else {
      g.translate(Math.round(x1 * k + high / 2), 0)
      g.rotate(Math.PI / 2)
    }
    const from = Math.round((flat ? x1 : y1) * k - high / 2)
    const to = Math.round((flat ? x2 : y2) * k + high / 2)
    g.fillRect(from, 0, to - from, high)
    g.restore()
  }
}

export const picker = () =>
  foundry.applications.apps?.FilePicker?.implementation ?? globalThis.FilePicker
export const toUrl = (src) =>
  /^(https?:|data:|blob:|\/)/.test(src) ? src : foundry.utils.getRoute(src)

/**
 * Load an image so that its pixels can be read and saved again. Hosts such as The Forge keep
 * images on another web address, and browsers only allow that for images asked for this way.
 * Resolves to null if it can't be loaded.
 */
export async function fetchImage(path) {
  const load = (src) =>
    new Promise((resolve) => {
      const image = new Image()
      image.crossOrigin = 'anonymous'
      image.onload = () => resolve(image)
      image.onerror = () => resolve(null)
      image.src = src
    })
  const url = toUrl(path)
  const image = await load(url)
  if (image) return image
  // The browser may have kept a copy from an ordinary request, which it won't share. Ask for a
  // fresh one.
  try {
    const reply = await fetch(url, { cache: 'reload' })
    if (!reply.ok) return null
    const local = URL.createObjectURL(await reply.blob())
    const again = await load(local)
    URL.revokeObjectURL(local)
    return again
  } catch {
    return null
  }
}

export const artFolder = () => `worlds/${game.world.id}/maze-generator`

async function ensureFolder(folder) {
  try {
    await picker().browse('data', folder)
  } catch {
    await picker().createDirectory('data', folder)
  }
}

const fileName = (path) => decodeURIComponent(path.split('?')[0].split('/').pop())

/** Size of a saved file in bytes, without downloading it. -1 = the server didn't say. */
async function savedSize(path) {
  try {
    const reply = await fetch(toUrl(path), { method: 'HEAD', cache: 'no-cache' })
    const size = reply.ok ? reply.headers.get('content-length') : null
    return size === null ? -1 : Number(size)
  } catch {
    return -1
  }
}

/** Whether a saved file holds exactly these bytes. Null = it couldn't be read. */
async function sameContents(path, bytes) {
  try {
    const reply = await fetch(toUrl(path), { cache: 'no-cache' })
    if (!reply.ok) return null
    const saved = new Uint8Array(await reply.arrayBuffer())
    return saved.length === bytes.length && saved.every((byte, i) => byte === bytes[i])
  } catch {
    return null
  }
}

/**
 * Copy picked files into the world, so they are still there after a reload. A picture that is
 * already saved, under its own name or any other, is used as it is instead of saved again.
 * The same goes for a picture that is in the folder being browsed (nearby).
 */
export async function uploadImages(files, nearby = []) {
  const folder = `${artFolder()}/images`
  await ensureFolder(artFolder())
  await ensureFolder(folder)
  const have = (await picker().browse('data', folder)).files.map((path) => ({ path }))
  // Lower case, because Windows treats "Floor.png" and "floor.png" as one file.
  const named = (name) =>
    have.find(({ path }) => fileName(path).toLowerCase() === name.toLowerCase())

  const findSaved = async (bytes, twin) => {
    // Most repeats keep their name, so look there first. Otherwise only files of exactly the
    // same size can match, and only those are downloaded.
    const same = twin ? await sameContents(twin.path, bytes) : false
    if (same) return { path: twin.path }
    const unsized = have.filter((item) => item.size === undefined)
    while (unsized.length)
      await Promise.all(
        unsized.splice(0, 8).map(async (item) => (item.size = await savedSize(item.path))),
      )
    for (const item of have) {
      if (item === twin || item.size !== bytes.length) continue
      if (await sameContents(item.path, bytes)) return { path: item.path }
    }
    return { unreadable: same === null }
  }

  const paths = []
  for (const file of files) {
    const bytes = new Uint8Array(await file.arrayBuffer())
    let name = file.name.replace(/[^\w.-]+/g, '_')
    const close = nearby.find((path) => fileName(path).toLowerCase() === file.name.toLowerCase())
    if (close && (await sameContents(close, bytes))) {
      paths.push(close)
      continue
    }
    const twin = named(name)
    const { path, unreadable } = await findSaved(bytes, twin)
    if (path) {
      paths.push(path)
      continue
    }
    // A different picture with a name that is taken gets a number, so maps that use the first
    // one keep it. If the first one can't be read, it is replaced.
    if (twin && !unreadable) {
      const [, stem, type] = name.match(/^(.*?)(\.\w+)?$/)
      for (let n = 2; named(name); n++) name = `${stem}-${n}${type ?? ''}`
    }
    const saved = await picker().upload(
      'data',
      folder,
      new File([bytes], name, { type: file.type }),
      {},
      { notify: false },
    )
    if (!saved?.path) throw new Error(`${file.name} couldn't be saved`)
    paths.push(saved.path)
    if (twin && unreadable) twin.size = bytes.length
    else have.push({ path: saved.path, size: bytes.length })
  }
  return paths
}

/** ".../Tileset_Vault_Concrete_Worn.png" -> "Vault Concrete Worn" */
export function niceName(path) {
  let name = path.split('/').pop()
  try {
    name = decodeURIComponent(name)
  } catch {
    /* keep the raw name */
  }
  return name
    .replace(/\.\w+$/, '')
    .replace(/^(Tileset|Path_Walls?|Path|Walls?)_/i, '')
    .replace(/_/g, ' ')
}

/**
 * Paint the finished maze and save it with the world, in pieces small enough for any
 * graphics card. Rebuilding overwrites the same files, so they don't pile up.
 */
export async function saveArt(name, plan, art, grid) {
  const folder = artFolder()
  await ensureFolder(folder)
  const left = plan.xs[0]
  const top = plan.ys[0]
  const width = plan.xs.at(-1) - left
  const height = plan.ys.at(-1) - top
  // At least 100 image pixels per square, unless the whole map would get enormous.
  const k = Math.min(Math.max(1, 100 / grid), Math.sqrt(64e6 / (width * height)))
  const piece = Math.floor(2048 / k) * 2 // even, so centers land on whole pixels
  const pieces = []
  for (let y = 0; y < height; y += piece) {
    for (let x = 0; x < width; x += piece) {
      const w = Math.min(piece, width - x)
      const h = Math.min(piece, height - y)
      const view = makeCanvas(w * k, h * k)
      const g = view.getContext('2d')
      g.translate(-Math.round((left + x) * k), -Math.round((top + y) * k))
      paintArt(g, plan, art, grid, k)
      const blob = await new Promise((resolve) => view.toBlob(resolve, 'image/webp', 0.88))
      if (!blob) throw new Error("the floor image couldn't be created")
      const type = blob.type === 'image/webp' ? 'webp' : 'png'
      const file = new File([blob], `${name}-${pieces.length + 1}.${type}`, { type: blob.type })
      const saved = await picker().upload('data', folder, file, {}, { notify: false })
      if (!saved?.path) throw new Error("the floor image couldn't be saved")
      // The version number makes every player's browser fetch the new picture.
      pieces.push({
        src: `${saved.path}?v=${Date.now()}`,
        x: left + x,
        y: top + y,
        width: w,
        height: h,
      })
    }
  }
  return pieces
}

/**
 * Save the art as small pictures and return one tile per floor square and per straight wall.
 * Squares that look the same share a picture, so a big map still needs only a few files.
 */
export async function saveTiles(plan, art, names, grid) {
  const folder = `${artFolder()}/tiles`
  await ensureFolder(artFolder())
  await ensureFolder(folder)
  const { files } = await picker().browse('data', folder)
  const have = new Map(files.map((f) => [decodeURIComponent(f.split('/').pop()), f]))
  const k = Math.min(256, Math.max(100, grid)) / grid // picture pixels per scene pixel
  const square = Math.round(grid * k)
  const pictures = new Map() // what it shows -> { view, name, src }
  const picture = (key, name, paint) => {
    if (!pictures.has(key)) pictures.set(key, { name, view: paint() })
    return pictures.get(key)
  }
  const tiles = []

  const sheets = art.floors.map((image) => {
    const wide = squaresOf(image.naturalWidth)
    const high = squaresOf(image.naturalHeight)
    return { wide, high, view: resized(image, wide * square, high * square) }
  })
  for (const { pick, turn, x, y, x2, y2 } of floorSquares(plan, art, grid)) {
    const { wide, high, view } = sheets[pick]
    // Cut the part of the image that continues its neighbors.
    const cx = Math.floor(x / grid) % wide
    const cy = Math.floor(y / grid) % high
    const art1 = picture(`f${pick}-${cx}-${cy}`, names.floors[pick], () => {
      const c = makeCanvas(square, square)
      const g = c.getContext('2d')
      g.fillStyle = '#100f0c' // shows through grates and broken floors
      g.fillRect(0, 0, square, square)
      g.drawImage(view, -cx * square, -cy * square)
      return c
    })
    tiles.push({
      picture: art1,
      x,
      y,
      width: x2 - x,
      height: y2 - y,
      rotation: turn * 90,
      sort: -1000,
    })
  }

  const strips = art.strips.map((source) => sizeStrip(source, square))
  for (const { shape, pick } of cutPicks(plan, art)) {
    const strip = strips[pick]
    const margin = Math.ceil((strip?.height ?? 0) / k / 2) + 2
    const points = [shape.corner, ...shape.line]
    const left = Math.min(...points.map((q) => q[0])) - margin
    const top = Math.min(...points.map((q) => q[1])) - margin
    // Even sizes, so centers land on whole pixels.
    const width = Math.ceil((Math.max(...points.map((q) => q[0])) + margin - left) / 2) * 2
    const height = Math.ceil((Math.max(...points.map((q) => q[1])) + margin - top) / 2) * 2
    const art1 = picture(
      `c${pick}-${points.map((q) => [q[0] - left, q[1] - top]).join()}`,
      names.walls[pick] ?? 'Corner',
      () => {
        const c = makeCanvas(width * k, height * k)
        const g = c.getContext('2d')
        g.translate(-left * k, -top * k)
        paintCut(
          g,
          shape,
          strip && { high: strip.height, pattern: g.createPattern(strip, 'repeat') },
          k,
        )
        return c
      },
    )
    tiles.push({ picture: art1, x: left, y: top, width, height, sort: -950 })
  }
  for (const {
    run: [x1, y1, x2, y2],
    pick,
  } of art.strips.length ? wallPicks(plan, art) : []) {
    const strip = strips[pick]
    const flat = y1 === y2
    const thick = Math.round(strip.height / k / 2) * 2
    const length = (flat ? x2 - x1 : y2 - y1) + thick
    const art1 = picture(`w${pick}-${flat}-${length}`, names.walls[pick], () => {
      const long = Math.max(1, Math.round(length * k))
      const c = flat ? makeCanvas(long, strip.height) : makeCanvas(strip.height, long)
      const g = c.getContext('2d')
      if (!flat) {
        g.translate(strip.height, 0)
        g.rotate(Math.PI / 2)
      }
      g.fillStyle = g.createPattern(strip, 'repeat')
      g.fillRect(0, 0, long, strip.height)
      return c
    })
    tiles.push({
      picture: art1,
      x: x1 - thick / 2,
      y: y1 - thick / 2,
      width: flat ? length : thick,
      height: flat ? thick : length,
      sort: flat ? -900 : -899,
    })
  }

  // The name carries a fingerprint of the picture: anything already saved is reused as is.
  const save = async (item) => {
    const blob = await new Promise((resolve) => item.view.toBlob(resolve, 'image/webp', 0.9))
    if (!blob) throw new Error("a tile picture couldn't be created")
    let print = 2166136261
    for (const byte of new Uint8Array(await blob.arrayBuffer()))
      print = Math.imul(print ^ byte, 16777619)
    const base = item.name.replace(/[^\w-]+/g, '_').slice(0, 40)
    const name = `${base}-${(print >>> 0).toString(36)}.${blob.type === 'image/webp' ? 'webp' : 'png'}`
    item.src = have.get(name)
    if (item.src) return
    const saved = await picker().upload(
      'data',
      folder,
      new File([blob], name, { type: blob.type }),
      {},
      { notify: false },
    )
    if (!saved?.path) throw new Error("a tile picture couldn't be saved")
    item.src = saved.path
  }
  const queue = [...pictures.values()]
  while (queue.length) await Promise.all(queue.splice(0, 8).map(save))
  return tiles.map(({ picture: { src, name }, ...box }) => ({ ...box, src, name }))
}

/** A flight of steps with an arrow showing which way it leads. Both ends of a flight show the same
 *  steps, climbing toward the top of the picture. */
export function paintStairs(size, up) {
  const c = makeCanvas(size, size)
  const g = c.getContext('2d')
  const steps = 8
  const edge = size * 0.07
  const inner = size - edge * 2
  g.fillStyle = '#26282a'
  g.fillRect(0, 0, size, size)
  for (let i = 0; i < steps; i++) {
    // Lower steps are darker.
    const shade = up ? 70 + i * 15 : 42 + i * 19
    g.fillStyle = `rgb(${shade}, ${shade}, ${Math.round(shade * 0.96)})`
    const h = inner / steps
    g.fillRect(edge, size - edge - (i + 1) * h, inner, h - size * 0.012)
    g.fillStyle = 'rgba(255, 255, 255, 0.16)'
    g.fillRect(edge, size - edge - (i + 1) * h, inner, size * 0.012)
  }
  g.translate(size / 2, size / 2)
  if (!up) g.rotate(Math.PI)
  const a = size * 0.2
  g.beginPath()
  g.moveTo(0, -a)
  g.lineTo(a, a * 0.2)
  g.lineTo(a * 0.4, a * 0.2)
  g.lineTo(a * 0.4, a)
  g.lineTo(-a * 0.4, a)
  g.lineTo(-a * 0.4, a * 0.2)
  g.lineTo(-a, a * 0.2)
  g.closePath()
  g.fillStyle = '#ffd166'
  g.strokeStyle = '#14170f'
  g.lineWidth = size * 0.025
  g.fill()
  g.stroke()
  return c
}

/** The largest box of the image's own shape that fits a stair spot, centered in it. */
export function fitStairs(image, { x, y, width, height }) {
  const scale = Math.min(width / image.naturalWidth, height / image.naturalHeight)
  const even = (n) => Math.max(2, Math.round(n / 2) * 2) // so centers land on whole pixels
  const w = Math.min(width, even(image.naturalWidth * scale))
  const h = Math.min(height, even(image.naturalHeight * scale))
  return { x: x + (width - w) / 2, y: y + (height - h) / 2, width: w, height: h }
}

/** Save the two stair pictures with the world. Returns their paths. */
export async function saveStairs() {
  const folder = `${artFolder()}/tiles`
  await ensureFolder(artFolder())
  await ensureFolder(folder)
  const paths = {}
  for (const way of ['up', 'down']) {
    const view = paintStairs(256, way === 'up')
    const blob = await new Promise((resolve) => view.toBlob(resolve, 'image/webp', 0.92))
    if (!blob) throw new Error("the stairs picture couldn't be created")
    const file = new File([blob], `stairs-${way}.${blob.type === 'image/webp' ? 'webp' : 'png'}`, {
      type: blob.type,
    })
    const saved = await picker().upload('data', folder, file, {}, { notify: false })
    if (!saved?.path) throw new Error("the stairs picture couldn't be saved")
    paths[way] = saved.path
  }
  return paths
}
