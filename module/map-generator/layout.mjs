/**
 * Map Generator: layouts.
 *
 * Works out mazes and building floor plans as plain data (which squares connect, where walls,
 * doors and lights go). Nothing here touches Foundry, so it can be tested on its own.
 */

export const LIGHT_STYLES = {
  fire: {
    label: 'Firelight',
    color: '#ff9a3c',
    animation: { type: 'torch', speed: 3, intensity: 3 },
  },
  fluorescent: { label: 'Fluorescent', color: '#dff4ff', animation: { type: null } },
  incandescent: { label: 'Incandescent', color: '#ffc27a', animation: { type: null } },
  mixed: { label: 'Mixed bulbs', mix: ['fluorescent', 'incandescent'] },
  radiation: {
    label: 'Radiation green',
    color: '#5dff4a',
    animation: { type: 'pulse', speed: 2, intensity: 3 },
  },
  emergency: {
    label: 'Emergency red',
    color: '#ff3b30',
    animation: { type: 'pulse', speed: 4, intensity: 5 },
  },
}

// Wall depth as a share of one grid square. Thicker walls get in the way of token movement.
export const WALL_DEPTH = 0.1
// Building style: smallest and largest room side, in grid squares.
export const ROOM_SIZES = {
  small: { label: 'Small', min: 3, max: 5 },
  medium: { label: 'Medium', min: 4, max: 8 },
  large: { label: 'Large', min: 5, max: 12 },
}
export const HALL_STYLES = {
  mixed: 'Surprise me',
  straight: 'Straight',
  winding: 'Winding',
  hub: 'Central hub',
  loop: 'Loop',
}
// Chance that a room joins its neighbor into an L or T, and that a room gets cut or rounded corners.
export const ROOM_SHAPES = {
  plain: { label: 'Rectangles only', join: 0, corners: 0, notches: 0 },
  some: { label: 'Some variety', join: 0.12, corners: 0.35, notches: 0.3 },
  lots: { label: 'Lots of variety', join: 0.25, corners: 0.55, notches: 0.75 },
}
// Chance that a room holds a closet or side office of its own.
export const CLOSETS = {
  none: { label: 'None', chance: 0 },
  some: { label: 'Some', chance: 0.3 },
  lots: { label: 'Lots', chance: 0.6 },
}
// Chance that a room pulls away from its neighbors, leaving solid ground between them, and that
// a room is left out altogether.
export const ROOM_GAPS = {
  none: { label: 'Packed together', pull: 0, drop: 0 },
  some: { label: 'Some gaps', pull: 0.35, drop: 0.08 },
  lots: { label: 'Spread out', pull: 0.8, drop: 0.18 },
}
// Share of doorways between rooms that have lost their door.
export const ROOM_DOORS = {
  doors: { label: 'Closed doors', missing: 0 },
  mixed: { label: 'Some doors missing', missing: 0.35 },
  gaps: { label: 'Open doorways', missing: 1 },
}
// Share of lights that flicker / are burnt out. Firelight ignores this.
export const CONDITIONS = {
  working: { label: 'Working', flicker: 0, dead: 0 },
  failing: { label: 'Failing', flicker: 0.3, dead: 0.05 },
  abandoned: { label: 'Abandoned', flicker: 0.5, dead: 0.2 },
}
// A mixed style gives each light one of its listed styles; tint is that light's own 0-1 roll.
export const styleOf = (name, tint) => {
  const style = LIGHT_STYLES[name] ?? LIGHT_STYLES.fluorescent
  return style.mix ? LIGHT_STYLES[style.mix[Math.floor(tint * style.mix.length)]] : style
}
const LIGHT_SPACING = { none: 0, sparse: 16, normal: 10, bright: 6 } // grid squares of corridor between lights
const CLEARING_SHARE = { none: 0, few: 0.06, some: 0.12, many: 0.22 } // share of the maze opened up

export function makeRandom(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function shuffle(list, rnd) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1))
    ;[list[i], list[j]] = [list[j], list[i]]
  }
  return list
}

/** Cells of the central goal chamber. Odd/even sized to sit exactly in the middle. */
function chamberRect(cols, rows) {
  const span = (n) => (n % 2 ? (n >= 7 ? 3 : 1) : 2)
  const w = span(cols)
  const h = span(rows)
  return { c: (cols - w) / 2, r: (rows - h) / 2, w, h }
}

/** Pick entrances and exits on the outer edge. */
function placeOpenings(o, rnd) {
  const { cols, rows } = o
  const sideLength = { left: rows, right: rows, top: cols, bottom: cols }
  const cellAt = (side, i) =>
    ({
      left: i * cols,
      right: i * cols + cols - 1,
      top: i,
      bottom: (rows - 1) * cols + i,
    })[side]
  const make = (kind, side, i) => ({ kind, side, i, cell: cellAt(side, i) })

  // One random spot inside each of n equal slices, so openings never bunch up or overlap.
  const spread = (n, length) => {
    n = Math.min(n, length)
    return Array.from({ length: n }, (_, k) => {
      const from = Math.floor((k * length) / n)
      const to = Math.floor(((k + 1) * length) / n)
      return from + Math.floor(rnd() * (to - from))
    })
  }

  if (o.goal === 'across') {
    let direction = o.direction
    if (direction === 'auto') {
      const pair = cols >= rows ? ['left', 'right'] : ['top', 'bottom']
      direction = pair[Math.floor(rnd() * 2)]
    }
    const opposite = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' }[direction]
    return [
      ...spread(o.entrances, sideLength[direction]).map((i) => make('entrance', direction, i)),
      ...spread(o.exits, sideLength[opposite]).map((i) => make('exit', opposite, i)),
    ]
  }

  // Center: spread everything around the whole perimeter, mixing exits between entrances.
  const ring = []
  for (let i = 0; i < cols; i++) ring.push(['top', i])
  for (let i = 0; i < rows; i++) ring.push(['right', i])
  for (let i = cols - 1; i >= 0; i--) ring.push(['bottom', i])
  for (let i = rows - 1; i >= 0; i--) ring.push(['left', i])
  const total = Math.min(o.entrances + o.exits, ring.length)
  const exits = Math.min(o.exits, total - 1)
  const turn = Math.floor(rnd() * ring.length)
  return spread(total, ring.length).map((p, k) => {
    const isExit = Math.floor(((k + 1) * exits) / total) > Math.floor((k * exits) / total)
    const [side, i] = ring[(p + turn) % ring.length]
    return make(isExit ? 'exit' : 'entrance', side, i)
  })
}

/**
 * A maze is two flag arrays: east[cell] / south[cell] = 1 when there is no wall
 * between a cell and its right / lower neighbor.
 */
function carveMaze(o, openings, rnd) {
  const { cols, rows, complexity } = o
  const count = cols * rows
  const east = new Uint8Array(count)
  const south = new Uint8Array(count)
  const inChamber = new Uint8Array(count)
  const chamber = o.goal === 'center' ? chamberRect(cols, rows) : null

  const neighbors = (cell) => {
    const c = cell % cols
    const out = []
    if (c > 0) out.push(cell - 1)
    if (c < cols - 1) out.push(cell + 1)
    if (cell >= cols) out.push(cell - cols)
    if (cell < count - cols) out.push(cell + cols)
    return out
  }
  const isOpen = (a, b) => {
    const lo = Math.min(a, b)
    return Math.abs(a - b) === 1 ? east[lo] === 1 : south[lo] === 1
  }
  const open = (a, b) => {
    const lo = Math.min(a, b)
    if (Math.abs(a - b) === 1) east[lo] = 1
    else south[lo] = 1
  }
  const openRect = ({ c, r, w, h }) => {
    for (let y = r; y < r + h; y++) {
      for (let x = c; x < c + w; x++) {
        if (x < c + w - 1) east[y * cols + x] = 1
        if (y < r + h - 1) south[y * cols + x] = 1
      }
    }
  }
  const cellsOf = ({ c, r, w, h }) => {
    const out = []
    for (let y = r; y < r + h; y++) for (let x = c; x < c + w; x++) out.push(y * cols + x)
    return out
  }

  if (chamber) {
    openRect(chamber)
    for (const cell of cellsOf(chamber)) inChamber[cell] = 1
  }

  // Growing tree: reaches every cell exactly once, which is what guarantees a solution.
  // Following the newest cell gives long winding halls; random picks give short branches.
  const visited = Uint8Array.from(inChamber)
  const followNewest = 0.4 + 0.055 * complexity
  const start = openings[0].cell
  const active = [start]
  visited[start] = 1
  while (active.length) {
    const k = rnd() < followNewest ? active.length - 1 : Math.floor(rnd() * active.length)
    const cell = active[k]
    const next = neighbors(cell).filter((n) => !visited[n])
    if (!next.length) {
      active.splice(k, 1)
      continue
    }
    const to = next[Math.floor(rnd() * next.length)]
    open(cell, to)
    visited[to] = 1
    active.push(to)
  }

  // Doorways into the chamber: fewer as complexity rises.
  if (chamber) {
    const edges = []
    for (const cell of cellsOf(chamber)) {
      for (const n of neighbors(cell)) if (!inChamber[n]) edges.push([cell, n])
    }
    shuffle(edges, rnd)
    const doorways = complexity <= 3 ? 3 : complexity <= 6 ? 2 : 1
    for (const [a, b] of edges.slice(0, doorways)) open(a, b)
  }

  // Easier mazes get loops: open up a share of the dead ends.
  const loopChance = (0.8 * (10 - complexity)) / 9
  for (const cell of shuffle(
    Array.from({ length: count }, (_, i) => i),
    rnd,
  )) {
    if (inChamber[cell]) continue
    const near = neighbors(cell)
    if (near.filter((n) => isOpen(cell, n)).length !== 1 || rnd() >= loopChance) continue
    const walled = near.filter((n) => !isOpen(cell, n) && !inChamber[n])
    if (walled.length) open(cell, walled[Math.floor(rnd() * walled.length)])
  }

  // Combat clearings: small open rooms, never touching each other or the chamber.
  const clearings = []
  const share = CLEARING_SHARE[o.clearings] ?? 0
  if (share) {
    const side = Math.max(2, Math.ceil(4 / o.corridor))
    const wanted = Math.max(1, Math.round((share * count) / (side * side)))
    const taken = Uint8Array.from(inChamber)
    for (let tries = wanted * 25; tries > 0 && clearings.length < wanted; tries--) {
      const w = Math.min(cols - 1, side + Math.floor(rnd() * 2))
      const h = Math.min(rows - 1, side + Math.floor(rnd() * 2))
      const room = {
        c: Math.floor(rnd() * (cols - w + 1)),
        r: Math.floor(rnd() * (rows - h + 1)),
        w,
        h,
      }
      const c0 = Math.max(0, room.c - 1)
      const r0 = Math.max(0, room.r - 1)
      const halo = cellsOf({
        c: c0,
        r: r0,
        w: Math.min(cols, room.c + w + 1) - c0,
        h: Math.min(rows, room.r + h + 1) - r0,
      })
      if (halo.some((cell) => taken[cell])) continue
      for (const cell of cellsOf(room)) taken[cell] = 1
      openRect(room)
      clearings.push(room)
    }
  }

  const goals = chamber
    ? cellsOf(chamber)
    : openings.filter((p) => p.kind === 'exit').map((p) => p.cell)
  const maze = { cols, rows, east, south, openings, chamber, clearings, goals, neighbors, isOpen }

  // Shortest route from every opening to its goal.
  const toGoal = distances(maze, goals)
  maze.routes = openings
    .filter((p) => p.kind === 'entrance' || chamber)
    .map((p) => ({ kind: p.kind, cells: walkDown(maze, toGoal, p.cell) }))
  const entranceRoutes = maze.routes.filter((r) => r.kind === 'entrance')
  maze.solvable = maze.routes.every((r) => r.cells.length > 0)
  maze.routeCells =
    entranceRoutes.reduce((sum, r) => sum + r.cells.length, 0) / entranceRoutes.length
  let choices = 0
  for (const route of entranceRoutes) {
    for (const cell of route.cells)
      if (neighbors(cell).filter((n) => isOpen(cell, n)).length > 2) choices++
  }
  maze.score = maze.routeCells + choices / entranceRoutes.length
  return maze
}

/**
 * Building style. Cells are single grid squares here. Rooms and hallways are laid out first,
 * then joined with doors: every area is reachable, and a few extra doors make loops.
 */
function carveBuilding(o, openings, rnd) {
  const { cols, rows, complexity, hall } = o
  openings = openings.map((p) => ({ ...p })) // each candidate may shift its own front door
  const { min, max } = ROOM_SIZES[o.roomSize] ?? ROOM_SIZES.medium
  const count = cols * rows
  const shapes = ROOM_SHAPES[o.roomShapes] ?? ROOM_SHAPES.lots
  const areas = [] // { hall, side, rects }; side = a hallway branching off another
  const add = (rect, isHall = false, side = false) => {
    if (rect.w > 0 && rect.h > 0) areas.push({ hall: isHall, side, rects: [rect] })
  }
  const between = (a, b) => a + Math.floor(rnd() * (b - a + 1))

  // Cut a block into rooms, longest side first.
  const splitRooms = (rect) => {
    const { c, r, w, h } = rect
    const wide = w > max && w >= min * 2
    const tall = h > max && h >= min * 2
    if (!wide && !tall) return add(rect)
    // Now and then keep a block whole as a big hall: a cafeteria, atrium or generator room.
    if (w <= max * 1.7 && h <= max * 1.7 && rnd() < 0.18) return add(rect)
    if (wide && (!tall || w >= h)) {
      const cut = between(min, w - min)
      splitRooms({ c, r, w: cut, h })
      splitRooms({ c: c + cut, r, w: w - cut, h })
    } else {
      const cut = between(min, h - min)
      splitRooms({ c, r, w, h: cut })
      splitRooms({ c, r: r + cut, w, h: h - cut })
    }
  }

  // Run a side hallway through a big block, or just cut it into rooms.
  const carve = (rect, flat) => {
    const { c, r, w, h } = rect
    const across = flat ? h : w
    const along = flat ? w : h
    if (across < min * 2 + hall || along < min * 2 || w * h < max * max * 3) return splitRooms(rect)
    const wide = hall > 2 && rnd() < 0.5 ? hall - 1 : hall // side hallways can be narrower
    const at = min + Math.round(((rnd() + rnd()) / 2) * (across - min * 2 - wide))
    const strip = (from, size) =>
      flat ? { c, r: r + from, w, h: size } : { c: c + from, r, w: size, h }
    add(strip(at, wide), true, true)
    carve(strip(0, at), !flat)
    carve(strip(at + wide, across - at - wide), !flat)
  }

  let chamber = null
  if (o.goal === 'center') {
    // The goal room sits dead center, with a hallway around it when there is space.
    const fit = (n) => {
      let best = n % 2 ? 1 : 2
      for (let size = best; size <= Math.max(3, Math.min(max, n / 3)) + 1; size += 2)
        if ((n - size) / 2 >= 3) best = size
      return best
    }
    const w = fit(cols)
    const h = fit(rows)
    chamber = { c: (cols - w) / 2, r: (rows - h) / 2, w, h }
    add(chamber)
    let core = chamber
    if (chamber.c - hall >= 3 && chamber.r - hall >= 3) {
      core = { c: chamber.c - hall, r: chamber.r - hall, w: w + hall * 2, h: h + hall * 2 }
      areas.push({
        hall: true,
        rects: [
          { c: core.c, r: core.r, w: core.w, h: hall },
          { c: core.c, r: core.r + core.h - hall, w: core.w, h: hall },
          { c: core.c, r: chamber.r, w: hall, h },
          { c: chamber.c + w, r: chamber.r, w: hall, h },
        ],
      })
    }
    const right = core.c + core.w
    const bottom = core.r + core.h
    carve({ c: 0, r: 0, w: right, h: core.r }, true)
    carve({ c: right, r: 0, w: cols - right, h: bottom }, false)
    carve({ c: core.c, r: bottom, w: cols - core.c, h: rows - bottom }, true)
    carve({ c: 0, r: core.r, w: core.c, h: rows - core.r }, false)
  } else {
    // Lobby at one end, final room at the other, main hallway between them.
    const flat = openings[0].side === 'left' || openings[0].side === 'right'
    const along = flat ? cols : rows
    const across = flat ? rows : cols
    const block = (u, v, du, dv) =>
      flat ? { c: u, r: v, w: du, h: dv } : { c: v, r: u, w: dv, h: du }
    const end = Math.min(max, min + 1)
    const ends = along >= end * 2 + min * 2
    const from = ends ? end : 0
    const length = along - from * 2
    // Small maps get smaller side rooms rather than losing the hallway.
    const side = across >= min * 2 + hall ? min : 3
    const hasHall = across >= side * 2 + hall

    // The main hallway as a row of pieces: { u, len } along it, { v, w } across it.
    const pieces = []
    let loop = null
    if (hasHall) {
      const spare = across - side * 2 - hall
      const anywhere = () => side + Math.round(((rnd() + rnd()) / 2) * spare)
      const shortest = hall + Math.max(4, min)
      const hubSize = Math.min(across - 6, length - shortest * 2, hall + 4 + Math.floor(rnd() * 3))
      const can = {
        straight: true,
        winding: spare >= 2 && length >= shortest * 2,
        hub: hubSize >= hall + 2,
        loop: across >= 10 + hall * 2 && length >= hall * 2 + 4,
      }
      const options = ['winding', 'winding', 'hub', 'loop', 'straight'].filter((name) => can[name])
      let style = o.hallStyle
      if (!can[style])
        style =
          o.hallStyle === 'mixed' || !o.hallStyle
            ? options[Math.floor(rnd() * options.length)]
            : can.winding
              ? 'winding'
              : 'straight'

      if (style === 'loop') {
        const room = across - hall * 2 - 4
        const low = 3 + Math.floor(rnd() * Math.min(max, room / 2 - 2))
        const high = 3 + Math.floor(rnd() * Math.min(max, room / 2 - 2))
        loop = { low, high: across - high }
      } else if (style === 'hub') {
        const v = Math.min(
          across - 3 - hubSize,
          Math.max(3, anywhere() - Math.floor((hubSize - hall) / 2)),
        )
        const inside = v + Math.floor((hubSize - hall) / 2)
        const first = shortest + Math.floor(rnd() * (length - shortest * 2 - hubSize + 1))
        pieces.push({ u: from, len: first, v: inside, w: hall })
        pieces.push({ u: from + first, len: hubSize, v, w: hubSize, hub: true })
        pieces.push({
          u: from + first + hubSize,
          len: length - first - hubSize,
          v: inside,
          w: hall,
        })
      } else {
        // Harder buildings have the hallway blocked partway, forcing a detour through the rooms.
        const cuts = Math.min(
          complexity <= 3 ? 0 : complexity <= 7 ? 1 : 2,
          Math.floor(length / (min * 2)) - 1,
        )
        const bends =
          style === 'winding'
            ? Math.min(3, Math.floor(length / shortest) - 1, 1 + Math.floor(rnd() * 3))
            : 0
        const parts = Math.max(1, bends + 1, cuts + 1)
        let start = from
        let v = anywhere()
        for (let i = 1; i <= parts; i++) {
          const slack = Math.max(0, Math.floor((length / parts - shortest) / 2))
          const stop =
            i === parts
              ? from + length
              : from + Math.round((length * i) / parts) + (slack ? between(-slack, slack) : 0)
          pieces.push({ u: start, len: stop - start, v, w: hall, cutAfter: i < parts && i <= cuts })
          start = stop
          if (style === 'winding') {
            // Swing to a clearly different line, not a one-square wobble.
            const choices = []
            for (let n = side; n <= side + spare; n++) if (Math.abs(n - v) >= 2) choices.push(n)
            if (choices.length) v = choices[Math.floor(rnd() * choices.length)]
          }
        }
      }
    }

    if (ends) {
      const depth = Math.min(across, Math.max(min + 2, hall + 4))
      for (const u of [0, along - end]) {
        const near = u ? pieces.at(-1) : pieces[0]
        const middle = near ? near.v + near.w / 2 : across / 2
        let low = Math.max(0, Math.min(across - depth, Math.round(middle - depth / 2)))
        let high = low + depth
        if (low < 3) low = 0
        if (across - high < 3) high = across
        // The first entrance or exit on this end leads into this room.
        const door = Math.min(across - 1, Math.floor((low + high) / 2))
        const p = openings.find((q) => (q.side === 'right' || q.side === 'bottom') === !!u)
        if (p && !openings.some((q) => q !== p && q.side === p.side && q.i === door)) {
          p.i = door
          p.cell = {
            left: door * cols,
            right: door * cols + cols - 1,
            top: door,
            bottom: (rows - 1) * cols + door,
          }[p.side]
        }
        add(block(u, low, end, high - low))
        if (low) splitRooms(block(u, 0, end, low))
        if (high < across) splitRooms(block(u, high, end, across - high))
      }
    }

    if (loop) {
      const { low, high } = loop
      areas.push({
        hall: true,
        side: false,
        rects: [
          block(from, low, length, hall),
          block(from, high - hall, length, hall),
          block(from, low + hall, hall, high - low - hall * 2),
          block(from + length - hall, low + hall, hall, high - low - hall * 2),
        ],
      })
      carve(block(from, 0, length, low), !flat)
      carve(block(from, high, length, across - high), !flat)
      splitRooms(block(from + hall, low + hall, length - hall * 2, high - low - hall * 2))
    } else if (pieces.length) {
      let lowStart = from
      let highStart = from
      let current = null
      pieces.forEach((piece, i) => {
        const { u, len, v, w } = piece
        const stop = u + len
        const next = pieces[i + 1]
        if (!current) areas.push((current = { hall: true, side: false, rects: [] }))
        current.rects.push(block(u, v, len, w))
        let lowStop = stop
        let highStop = stop
        // Where the next piece runs on another line, a cross piece joins the two.
        if (next && Math.min(v + w, next.v + next.w) - Math.max(v, next.v) < hall) {
          if (next.v < v) {
            lowStop = stop - hall
            current.rects.push(block(stop - hall, next.v, hall, v - next.v))
          } else {
            highStop = stop - hall
            current.rects.push(block(stop - hall, v + w, hall, next.v + next.w - v - w))
          }
        }
        carve(block(lowStart, 0, lowStop - lowStart, v), !flat)
        carve(block(highStart, v + w, highStop - highStart, across - v - w), !flat)
        lowStart = lowStop
        highStart = highStop
        if (piece.cutAfter) current = null
      })
    } else {
      splitRooms(block(from, 0, length, across))
    }
  }

  const roomOf = new Int32Array(count).fill(-1)
  const paint = () =>
    areas.forEach((area, id) => {
      for (const { c, r, w, h } of area.rects) {
        for (let y = r; y < r + h; y++) for (let x = c; x < c + w; x++) roomOf[y * cols + x] = id
      }
    })
  paint()

  // Shared edges between areas: "a,b" -> list of [cell, neighbor cell]
  const borders = () => {
    const found = new Map()
    for (let cell = 0; cell < count; cell++) {
      for (const n of [
        cell % cols < cols - 1 ? cell + 1 : -1,
        cell + cols < count ? cell + cols : -1,
      ]) {
        if (n < 0 || roomOf[n] === roomOf[cell]) continue
        const key = [roomOf[cell], roomOf[n]].sort((a, b) => a - b).join()
        if (!found.has(key)) found.set(key, [])
        found.get(key).push([cell, n])
      }
    }
    return found
  }

  const absorb = (keep, drop) => {
    areas[keep].rects.push(...areas[drop].rects)
    areas[drop].rects = []
    paint()
  }
  // A side hallway opens straight into the one hallway it branches from. Pieces of the main
  // hallway that were cut apart on purpose stay apart.
  areas.forEach((area, id) => {
    if (!area.side) return
    let best = null
    for (const [key, edges] of borders()) {
      const ids = key.split(',').map(Number)
      if (!ids.includes(id)) continue
      const other = ids[0] === id ? ids[1] : ids[0]
      // Parents come earlier in the list, so they are already settled.
      if (areas[other].hall && other < id && (!best || edges.length > best.size))
        best = { other, size: edges.length }
    }
    if (best) absorb(best.other, id)
  })

  // Some neighboring rooms become one L- or T-shaped room.
  const special = new Set([
    ...openings.map((p) => roomOf[p.cell]),
    chamber ? roomOf[chamber.r * cols + chamber.c] : -1,
  ])
  const isRoom = (id) => !areas[id].hall && areas[id].rects.length === 1 && !special.has(id)
  if (shapes.join) {
    for (const [key, edges] of shuffle([...borders()], rnd)) {
      const [a, b] = key.split(',').map(Number)
      if (!isRoom(a) || !isRoom(b) || edges.length < 2 || rnd() >= shapes.join) continue
      const [p, q] = [areas[a].rects[0], areas[b].rects[0]]
      const tidy = (p.c === q.c && p.w === q.w) || (p.r === q.r && p.h === q.h) // would just be a longer rectangle
      if (tidy || p.w * p.h + q.w * q.h > max * max * 1.6) continue
      absorb(a, b)
    }
  }

  // Drop the emptied areas and number the rest again.
  for (let i = areas.length - 1; i >= 0; i--) if (!areas[i].rects.length) areas.splice(i, 1)
  paint()

  reshapeRooms(
    { cols, rows, areas, roomOf },
    new Set([
      ...openings.map((p) => roomOf[p.cell]),
      chamber ? roomOf[chamber.r * cols + chamber.c] : -1,
    ]),
    {
      notches: shapes.notches,
      closets: (CLOSETS[o.closets] ?? CLOSETS.some).chance,
      ...(ROOM_GAPS[o.roomGaps] ?? ROOM_GAPS.some),
    },
    rnd,
  )

  const shared = borders()
  const entry = roomOf[openings.find((p) => p.kind === 'entrance').cell]
  const goalCells = chamber
    ? Array.from(
        { length: chamber.w * chamber.h },
        (_, i) => (chamber.r + Math.floor(i / chamber.w)) * cols + chamber.c + (i % chamber.w),
      )
    : openings.filter((p) => p.kind === 'exit').map((p) => p.cell)
  const goal = roomOf[goalCells[0]]
  const links = [...shared]
    .filter(([key]) => !key.split(',').some((id) => areas[id].solid))
    .map(([key, edges]) => {
      const [a, b] = key.split(',').map(Number)
      const halls = Number(areas[a].hall) + Number(areas[b].hall)
      // Rooms like to open onto a hallway. As complexity rises, more are reached through each other.
      let cost =
        halls === 1
          ? 1 + rnd()
          : halls === 2
            ? 5 + rnd()
            : 1.2 + (10 - complexity) * 0.15 + rnd() * 1.5
      // A closet is reached through the room it sits in.
      const closet = areas[a].within !== undefined ? a : areas[b].within !== undefined ? b : -1
      if (closet >= 0) cost = areas[closet].within === (closet === a ? b : a) ? 0.5 : cost + 6
      if ((a === goal || b === goal) && halls === 1) cost += complexity * 0.3
      if ((a === entry && b === goal) || (a === goal && b === entry)) cost += 20
      return { a, b, edges, cost, halls, closet: closet >= 0 }
    })
    .sort((x, y) => x.cost - y.cost)

  // Cheapest set of doors that reaches every area, then a few more for loops.
  const group = areas.map((_, i) => i)
  const root = (i) => (group[i] === i ? i : (group[i] = root(group[i])))
  const used = []
  const spare = []
  for (const link of links) {
    if (root(link.a) === root(link.b)) spare.push(link)
    else {
      group[root(link.a)] = root(link.b)
      used.push(link)
    }
  }
  const loops = Math.round(areas.length * (0.08 + (0.3 * (10 - complexity)) / 9))
  const allowed = spare.filter(
    (l) => l.cost < 20 && l.halls < 2 && !l.closet && l.a !== goal && l.b !== goal,
  )
  used.push(...shuffle(allowed, rnd).slice(0, loops))

  const east = new Uint8Array(count)
  const south = new Uint8Array(count)
  // Squares nobody can stand on: solid ground between rooms, and later what cut corners take.
  const blocked = Uint8Array.from(roomOf, (id) => (areas[id].solid ? 1 : 0))
  const isOpen = (a, b) => {
    if (blocked[a] || blocked[b]) return false
    const lo = Math.min(a, b)
    return Math.abs(a - b) === 1 ? east[lo] === 1 : south[lo] === 1
  }
  const open = (a, b) => {
    const lo = Math.min(a, b)
    if (Math.abs(a - b) === 1) east[lo] = 1
    else south[lo] = 1
  }
  const neighbors = (cell) => {
    const c = cell % cols
    const out = []
    if (c > 0) out.push(cell - 1)
    if (c < cols - 1) out.push(cell + 1)
    if (cell >= cols) out.push(cell - cols)
    if (cell < count - cols) out.push(cell + cols)
    return out
  }
  for (let cell = 0; cell < count; cell++)
    for (const n of neighbors(cell)) if (roomOf[n] === roomOf[cell]) open(cell, n)

  const { missing } = ROOM_DOORS[o.roomDoors] ?? ROOM_DOORS.doors
  const doors = used.map(({ edges }) => {
    // Keep doors out of corners where the shared wall is long enough.
    const has = new Set(edges.map((e) => e.join()))
    const roomy = edges.filter(([a, b]) => {
      const beside = Math.abs(a - b) === 1 ? cols : 1
      return has.has([a - beside, b - beside].join()) && has.has([a + beside, b + beside].join())
    })
    const pool = roomy.length ? roomy : edges
    const [a, b] = pool[Math.floor(rnd() * pool.length)]
    open(a, b)
    return { a, b, missing: rnd() < missing }
  })

  const cuts = cutCorners(
    { cols, rows, areas, roomOf, blocked, doors, openings, neighbors },
    shapes.corners,
    rnd,
  )

  const maze = {
    cols,
    rows,
    east,
    south,
    openings,
    chamber,
    clearings: [],
    goals: goalCells.filter((cell) => !blocked[cell]),
    neighbors,
    isOpen,
    areas,
    roomOf,
    doors,
    cuts,
    blocked,
  }
  const toGoal = distances(maze, maze.goals)
  maze.routes = openings
    .filter((p) => p.kind === 'entrance' || chamber)
    .map((p) => ({ kind: p.kind, cells: walkDown(maze, toGoal, p.cell) }))
  const entranceRoutes = maze.routes.filter((route) => route.kind === 'entrance')
  maze.solvable =
    maze.routes.every((route) => route.cells.length > 0) &&
    distances(maze, [openings[0].cell]).every((d, cell) => d >= 0 || blocked[cell])
  maze.routeCells =
    entranceRoutes.reduce((sum, route) => sum + route.cells.length, 0) / entranceRoutes.length
  let passed = 0
  for (const { cells } of entranceRoutes)
    cells.forEach((cell, i) => {
      if (i && roomOf[cell] !== roomOf[cells[i - 1]]) passed++
    })
  maze.score = maze.routeCells + (passed / entranceRoutes.length) * 8
  return maze
}

/** Split a set of squares into rectangles, biggest first. */
function toRects(cells, cols) {
  const left = new Set(cells)
  const rects = []
  while (left.size) {
    let best = null
    for (const cell of left) {
      if (left.has(cell - 1) && cell % cols && left.has(cell - cols)) continue // not a top-left corner
      const c = cell % cols
      let limit = cols - c
      for (let h = 1; left.has(cell + (h - 1) * cols); h++) {
        let w = 0
        while (w < limit && left.has(cell + (h - 1) * cols + w)) w++
        limit = w
        if (!best || w * h > best.w * best.h) best = { c, r: Math.floor(cell / cols), w, h }
      }
    }
    for (let y = 0; y < best.h; y++) {
      for (let x = 0; x < best.w; x++) left.delete((best.r + y) * cols + best.c + x)
    }
    rects.push(best)
  }
  return rects
}

/**
 * Break up the plain blocks: rooms trade bites with their neighbors, closets are carved inside
 * them, and solid ground opens up between them. Every change is undone if it would leave a room
 * too thin to stand in or cut off from the rest.
 */
function reshapeRooms({ cols, rows, areas, roomOf }, special, chance, rnd) {
  if (!chance.notches && !chance.closets && !chance.pull && !chance.drop) return
  const count = cols * rows
  const SOLID = -1
  const cellsIn = areas.map(() => new Set())
  roomOf.forEach((id, cell) => cellsIn[id].add(cell))
  const between = (a, b) => a + Math.floor(rnd() * (b - a + 1))
  const near = (cell) => {
    const c = cell % cols
    const out = []
    if (c > 0) out.push(cell - 1)
    if (c < cols - 1) out.push(cell + 1)
    if (cell >= cols) out.push(cell - cols)
    if (cell < count - cols) out.push(cell + cols)
    return out
  }

  // In one piece, and at least two squares wide everywhere.
  const sound = (cells, least) => {
    if (cells.size < least) return false
    const has = (cell, dx, dy) => {
      const c = (cell % cols) + dx
      return c >= 0 && c < cols && cells.has(cell + dx + dy * cols)
    }
    for (const cell of cells) {
      const roomy = [1, -1].some((dx) =>
        [1, -1].some((dy) => has(cell, dx, 0) && has(cell, 0, dy) && has(cell, dx, dy)),
      )
      if (!roomy) return false
    }
    const [first] = cells
    const seen = new Set([first])
    const queue = [first]
    for (let q = 0; q < queue.length; q++) {
      for (const n of near(queue[q])) {
        if (cells.has(n) && !seen.has(n)) {
          seen.add(n)
          queue.push(n)
        }
      }
    }
    return seen.size === cells.size
  }

  // Does every room still touch a room that leads to all the others?
  const linked = () => {
    const group = areas.map((_, i) => i)
    const root = (i) => {
      while (group[i] !== i) i = group[i] = group[group[i]]
      return i
    }
    for (let cell = 0; cell < count; cell++) {
      const id = roomOf[cell]
      if (id === SOLID) continue
      if (cell % cols < cols - 1 && roomOf[cell + 1] !== SOLID)
        group[root(id)] = root(roomOf[cell + 1])
      if (cell + cols < count && roomOf[cell + cols] !== SOLID)
        group[root(id)] = root(roomOf[cell + cols])
    }
    let main = -1
    return areas.every((_, i) => {
      if (!cellsIn[i].size) return true
      if (main < 0) main = root(i)
      return root(i) === main
    })
  }

  /** Move squares from one area to another (or to solid ground) if that leaves a sound plan. */
  const move = (cells, from, to, least) => {
    const rest = new Set(cellsIn[from])
    for (const cell of cells) rest.delete(cell)
    if (rest.size ? !sound(rest, least) : to !== SOLID) return false
    if (to !== SOLID && !sound(new Set([...cellsIn[to], ...cells]), 4)) return false
    for (const cell of cells) roomOf[cell] = to
    const before = cellsIn[from]
    cellsIn[from] = rest
    if (to !== SOLID) for (const cell of cells) cellsIn[to].add(cell)
    if (linked()) return true
    for (const cell of cells) roomOf[cell] = from
    cellsIn[from] = before
    if (to !== SOLID) for (const cell of cells) cellsIn[to].delete(cell)
    return false
  }

  const boxOf = (id) => {
    let [c0, r0, c1, r1] = [cols, rows, -1, -1]
    for (const cell of cellsIn[id]) {
      const c = cell % cols
      const r = Math.floor(cell / cols)
      c0 = Math.min(c0, c)
      c1 = Math.max(c1, c)
      r0 = Math.min(r0, r)
      r1 = Math.max(r1, r)
    }
    return { c: c0, r: r0, w: c1 - c0 + 1, h: r1 - r0 + 1 }
  }
  const block = (c, r, w, h) => {
    const out = []
    for (let y = r; y < r + h; y++) for (let x = c; x < c + w; x++) out.push(y * cols + x)
    return out
  }
  const rooms = areas.map((_, id) => id).filter((id) => !areas[id].hall && !special.has(id))

  // Leave a few rooms out: a pocket of solid ground where one could have been.
  for (const id of shuffle([...rooms], rnd)) {
    if (rnd() < chance.drop) move([...cellsIn[id]], id, SOLID, 0)
  }

  // Bites: part of one room's edge goes to whatever is on the other side of the wall. The room
  // gets a cut-in, its neighbor a bump-out, and a hallway an alcove.
  for (const id of shuffle([...rooms], rnd)) {
    if (!cellsIn[id].size || rnd() >= chance.notches) continue
    for (let tries = 0; tries < 6; tries++) {
      const { c, r, w, h } = boxOf(id)
      const flat = rnd() < 0.5 // bite into the top or bottom edge, else the left or right
      const span = flat ? w : h
      const deep = flat ? h : w
      if (span < 4 || deep < 4) continue
      const length = between(2, Math.max(2, Math.min(5, span - 2)))
      const depth = between(1, Math.max(1, Math.min(3, deep - 3)))
      // Biting at a corner makes an L, anywhere else a U.
      const at = rnd() < 0.65 ? (rnd() < 0.5 ? 0 : span - length) : between(0, span - length)
      const far = rnd() < 0.5
      const cells = flat
        ? block(c + at, far ? r + h - depth : r, length, depth)
        : block(far ? c + w - depth : c, r + at, depth, length)
      if (cells.some((cell) => roomOf[cell] !== id)) continue
      const edge = cells.filter((cell) => {
        const out = flat ? (far ? cell + cols : cell - cols) : far ? cell + 1 : cell - 1
        if (
          out < 0 ||
          out >= count ||
          (!flat && Math.floor(out / cols) !== Math.floor(cell / cols))
        )
          return false
        return roomOf[out] !== id
      })
      const outside = new Set(
        edge.map(
          (cell) => roomOf[flat ? (far ? cell + cols : cell - cols) : far ? cell + 1 : cell - 1],
        ),
      )
      if (edge.length !== length || outside.size !== 1) continue
      const [to] = outside
      if (to !== SOLID && special.has(to) && !areas[to].hall) continue
      if (move(cells, id, to, 8)) break
    }
  }

  // Closets and side offices, tucked into a corner or against a wall of a bigger room.
  for (const id of shuffle([...rooms], rnd)) {
    const size = cellsIn[id].size
    if (size < 16) continue
    const wanted = size >= 45 ? 2 : 1
    for (let made = 0; made < wanted; made++) {
      if (rnd() >= chance.closets) continue
      for (let tries = 0; tries < 8; tries++) {
        const box = boxOf(id)
        const most = size >= 40 ? 4 : size >= 25 ? 3 : 2
        const w = between(2, most)
        const h = between(2, Math.max(2, Math.min(most, 6 - w + (size >= 40 ? 1 : 0))))
        if (box.w < w + 2 || box.h < h) continue
        const corner = rnd() < 0.75
        const c =
          corner && rnd() < 0.5
            ? box.c
            : corner
              ? box.c + box.w - w
              : between(box.c, box.c + box.w - w)
        const r = rnd() < 0.5 ? box.r : box.r + box.h - h
        const cells = block(c, r, w, h)
        if (cells.some((cell) => roomOf[cell] !== id)) continue
        areas.push({ hall: false, side: false, rects: [], within: id })
        cellsIn.push(new Set())
        if (move(cells, id, areas.length - 1, 9)) break
        areas.pop()
        cellsIn.pop()
      }
    }
  }

  // Pull rooms in from their neighbors, leaving a strip of solid ground along a wall.
  for (const id of shuffle([...rooms], rnd)) {
    if (!cellsIn[id].size) continue
    const sides = shuffle([0, 1, 2, 3], rnd)
    for (const side of sides.slice(0, 2)) {
      if (rnd() >= chance.pull) continue
      const { c, r, w, h } = boxOf(id)
      const deep = side < 2 ? h : w
      if (deep < 4) continue
      const depth = deep >= 7 && rnd() < 0.4 ? 2 : 1
      const strip = [
        [c, r, w, depth],
        [c, r + h - depth, w, depth],
        [c, r, depth, h],
        [c + w - depth, r, depth, h],
      ][side]
      move(
        block(...strip).filter((cell) => roomOf[cell] === id),
        id,
        SOLID,
        9,
      )
    }
  }

  // Number the pockets of solid ground as areas of their own, and drop what was used up.
  const keep = areas.map((area, id) => ({ area, id })).filter(({ id }) => cellsIn[id].size)
  const renumber = new Map(keep.map(({ id }, i) => [id, i]))
  for (let cell = 0; cell < count; cell++) {
    if (roomOf[cell] !== SOLID) roomOf[cell] = renumber.get(roomOf[cell])
  }
  const next = keep.map(({ area, id }) => ({
    ...area,
    ...(area.within === undefined ? {} : { within: renumber.get(area.within) }),
    rects: toRects(cellsIn[id], cols),
  }))
  for (let cell = 0; cell < count; cell++) {
    if (roomOf[cell] !== SOLID) continue
    const id = next.length
    const pocket = [cell]
    roomOf[cell] = id
    for (let q = 0; q < pocket.length; q++) {
      for (const n of near(pocket[q])) {
        if (roomOf[n] === SOLID) {
          roomOf[n] = id
          pocket.push(n)
        }
      }
    }
    next.push({ hall: false, side: false, solid: true, rects: toRects(pocket, cols) })
  }
  areas.splice(0, areas.length, ...next)
}

/**
 * Outline of a cut corner, in squares measured out from the corner along both walls.
 * It starts and ends at distance `edge` from the wall lines, where the wall faces are.
 */
function cornerLine({ size, round }, edgeX, edgeY) {
  if (!round)
    return [
      [size - edgeY, edgeY],
      [edgeX, size - edgeX],
    ]
  const reach = (edge) => size - Math.sqrt(size * size - (size - edge) ** 2)
  const angle = (x, y) => Math.atan2(size - y, size - x)
  const from = angle(reach(edgeY), edgeY)
  const to = angle(edgeX, reach(edgeX))
  const steps = size >= 3 ? 5 : 4
  return Array.from({ length: steps + 1 }, (_, i) => {
    if (i === 0) return [reach(edgeY), edgeY]
    if (i === steps) return [edgeX, reach(edgeX)]
    const a = from + ((to - from) * i) / steps
    return [size - Math.cos(a) * size, size - Math.sin(a) * size]
  })
}

/**
 * Angle or round off the corners of rooms and hallway bends. A cut is kept only if it leaves
 * every door clear, stays off the middle of every square, and never splits the room.
 */
function cutCorners(
  { cols, rows, areas, roomOf, blocked, doors, openings, neighbors },
  chance,
  rnd,
) {
  const cuts = []
  if (!chance) return cuts
  const inRoom = (c, r, id) =>
    c >= 0 && r >= 0 && c < cols && r < rows && roomOf[r * cols + c] === id
  const busy = new Set([...doors.flatMap((d) => [d.a, d.b]), ...openings.map((p) => p.cell)])
  const taken = new Set()
  const cellsIn = areas.map(() => [])
  roomOf.forEach((id, cell) => cellsIn[id].push(cell))

  areas.forEach((area, id) => {
    if (area.solid || area.within !== undefined) return // closets stay square
    const big = area.rects.reduce((best, q) => (q.w * q.h > best.w * best.h ? q : best))
    const short = Math.min(big.w, big.h)
    const roll = rnd()
    let plan
    if (area.hall)
      plan = { sizes: [2.5, 1.5], round: rnd() < 0.35, keep: 1 } // soften every bend
    else if (roll >= chance) return
    else if (roll < chance * 0.3 && short >= 5)
      plan = { sizes: [short * 0.45, short * 0.35, 1.5], round: false, keep: 1 } // octagon
    else if (roll < chance * 0.55 && short >= 4)
      plan = { sizes: [short / 2, short * 0.4, 2], round: true, keep: 1 } // rounded
    else plan = { sizes: [3.5, 2.5, 1.5], round: rnd() < 0.25, keep: 0.5 } // a few cut corners

    for (const cell of cellsIn[id]) {
      const c = cell % cols
      const r = Math.floor(cell / cols)
      for (const [dx, dy] of [
        [1, 1],
        [-1, 1],
        [1, -1],
        [-1, -1],
      ]) {
        if (inRoom(c - dx, r, id) || inRoom(c, r - dy, id) || rnd() >= plan.keep) continue // not an outside corner
        for (const wanted of plan.sizes) {
          // Straight cuts at half squares pass between square centers instead of through them.
          const size = plan.round
            ? Math.max(1.5, Math.round(wanted * 2) / 2)
            : Math.max(1.5, Math.floor(wanted) + 0.5)
          const span = Math.ceil(size)
          const lost = []
          let fits = true
          for (let y = 0; y < span && fits; y++) {
            for (let x = 0; x < span && fits; x++) {
              const at = (r + y * dy) * cols + c + x * dx
              if (!inRoom(c + x * dx, r + y * dy, id) || taken.has(at)) fits = false
              // Both walls have to run straight along the whole cut.
              else if (x === 0 && inRoom(c - dx, r + y * dy, id)) fits = false
              else if (y === 0 && inRoom(c + x * dx, r - dy, id)) fits = false
              else {
                const px = x + 0.5
                const py = y + 0.5
                const gap = plan.round
                  ? px < size && py < size
                    ? size - Math.hypot(size - px, size - py)
                    : 1
                  : (px + py - size) / Math.SQRT2
                if (gap < 0.25 && gap > -0.12) fits = false
                else if (gap < 0) lost.push(at)
                if ((gap < 0.45 || x === 0 || y === 0) && busy.has(at) && px + py < size + 1)
                  fits = false
              }
            }
          }
          if (!fits || !lost.length) continue
          for (const at of lost) blocked[at] = 1
          // What is left of the room must still hang together.
          const left = cellsIn[id].filter((at) => !blocked[at])
          const seen = new Set([left[0]])
          const queue = [left[0]]
          for (let q = 0; q < queue.length; q++) {
            for (const n of neighbors(queue[q])) {
              if (roomOf[n] === id && !blocked[n] && !seen.has(n)) {
                seen.add(n)
                queue.push(n)
              }
            }
          }
          if (seen.size !== left.length) {
            for (const at of lost) blocked[at] = 0
            continue
          }
          for (let y = 0; y < span; y++)
            for (let x = 0; x < span; x++) taken.add((r + y * dy) * cols + c + x * dx)
          cuts.push({
            c: dx > 0 ? c : c + 1,
            r: dy > 0 ? r : r + 1,
            dx,
            dy,
            size,
            round: plan.round,
          })
          break
        }
      }
    }
  })
  return cuts
}

/** Breadth-first distance, in cells, from the nearest source. -1 = unreachable. */
function distances(maze, sources) {
  const dist = new Int32Array(maze.cols * maze.rows).fill(-1)
  const queue = [...sources]
  for (const s of sources) dist[s] = 0
  for (let q = 0; q < queue.length; q++) {
    for (const n of maze.neighbors(queue[q])) {
      if (dist[n] !== -1 || !maze.isOpen(queue[q], n)) continue
      dist[n] = dist[queue[q]] + 1
      queue.push(n)
    }
  }
  return dist
}

function walkDown(maze, dist, from) {
  if (dist[from] < 0) return []
  const path = [from]
  let cell = from
  while (dist[cell] > 0) {
    cell = maze.neighbors(cell).find((n) => maze.isOpen(cell, n) && dist[n] === dist[cell] - 1)
    path.push(cell)
  }
  return path
}

/** Carve several candidates and keep the one whose difficulty matches the setting. */
function generateMaze(o) {
  const rnd = makeRandom(o.seed)
  const openings = placeOpenings(o, rnd)
  const tries = Math.max(3, Math.min(20, Math.floor((o.budget ?? 40000) / (o.cols * o.rows))))
  const candidates = []
  for (let i = 0; i < tries; i++)
    candidates.push(
      o.style === 'building' ? carveBuilding(o, openings, rnd) : carveMaze(o, openings, rnd),
    )
  candidates.sort((a, b) => a.score - b.score)
  const maze = candidates[Math.round(((o.complexity - 1) / 9) * (tries - 1))]
  maze.lightCells = pickLightCells(maze, o, rnd)
  return maze
}

const OPPOSITE = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' }

/**
 * Plan every floor of the map, first floor first. The entrances are on the first floor and the
 * exits or center goal on the last. Stairs join each floor to the next at the same spot on both,
 * because Foundry keeps a token's position when it changes level.
 */
export function generateFloors(o) {
  const count = Math.max(1, o.levels ?? 1)
  let { direction } = o
  if (count > 1 && direction === 'auto') {
    const pair = o.cols >= o.rows ? ['left', 'right'] : ['top', 'bottom']
    direction = pair[Math.floor(makeRandom(o.seed + 9)() * 2)]
  }
  const floors = []
  for (let i = 0; i < count; i++) {
    const last = i === count - 1
    const seed = o.seed + i * 7919
    const maze = generateMaze({
      ...o,
      seed,
      budget: 40000 / count,
      // Only the last floor holds the center goal. Travel switches sides on every floor, so each
      // one has to be crossed to reach the next stairs.
      goal: last ? o.goal : 'across',
      exits: last ? o.exits : 1,
      direction: i % 2 ? OPPOSITE[direction] : direction,
    })
    maze.seed = seed
    maze.stairs = []
    if (count > 1) {
      maze.openings = maze.openings.filter((p) => (p.kind === 'entrance' ? i === 0 : last))
    }
    floors.push(maze)
  }
  if (count === 1) return floors

  const rnd = makeRandom(o.seed + 11)
  for (let i = 0; i < count - 1; i++) placeStairs(floors, i, o, rnd)

  floors.forEach((maze, i) => {
    const arrivals = maze.stairs.filter((k) => k.to < i)
    const departures = maze.stairs.filter((k) => k.to > i)
    const first = (k) => k.r * maze.cols + k.c
    const starts = i
      ? arrivals.map(first)
      : maze.openings.filter((p) => p.kind === 'entrance').map((p) => p.cell)
    const goals = departures.length ? departures.flatMap((k) => stairCells(maze, k)) : maze.goals
    const toGoal = distances(maze, goals)
    const ways = starts.map((cell) => ({ kind: 'entrance', cells: walkDown(maze, toGoal, cell) }))
    // Exits on a center-goal floor keep their own route out.
    const out =
      !departures.length && maze.chamber ? maze.routes.filter((w) => w.kind === 'exit') : []
    maze.routes = [...ways, ...out]
    maze.routeCells = ways.reduce((sum, w) => sum + w.cells.length, 0) / ways.length
    maze.solvable = maze.solvable && ways.length > 0 && maze.routes.every((w) => w.cells.length > 0)
    if (o.lights !== 'none') {
      // Stairs are always lit, so players can find them.
      for (const { c, r, w, h } of arrivals.concat(departures)) {
        maze.lightCells.push({ c, r, w, h, state: 'steady', vary: 0.5, tint: rnd() })
      }
    }
  })
  return floors
}

function stairCells(maze, { c, r, w, h }) {
  const out = []
  for (let y = r; y < r + h; y++) for (let x = c; x < c + w; x++) out.push(y * maze.cols + x)
  return out
}

/** Join floor i to the one after it with one or more flights of stairs. */
function placeStairs(floors, i, o, rnd) {
  const pair = [floors[i], floors[i + 1]]
  const { cols, rows } = pair[0]
  const building = o.style === 'building'
  const busy = pair.map((maze) => {
    const cells = new Set(maze.openings.map((p) => p.cell))
    for (const { a, b } of maze.doors ?? []) cells.add(a).add(b)
    for (const k of maze.stairs) {
      // Keep a free square around stairs that are already there.
      const around = { c: k.c - 1, r: k.r - 1, w: k.w + 2, h: k.h + 2 }
      for (let y = around.r; y < around.r + around.h; y++) {
        for (let x = around.c; x < around.c + around.w; x++) {
          if (x >= 0 && y >= 0 && x < cols && y < rows) cells.add(y * cols + x)
        }
      }
    }
    return cells
  })
  const starts = i
    ? pair[0].stairs.flatMap((k) => stairCells(pair[0], k))
    : pair[0].openings.map((p) => p.cell)
  const fromStart = distances(pair[0], starts)
  const last = i + 1 === floors.length - 1
  const toGoal = last ? distances(pair[1], pair[1].goals) : null
  const farthest = Math.max(1, ...fromStart)
  const farGoal = toGoal ? Math.max(1, ...toGoal) : 1

  const usable = (maze, cells, taken) => {
    if (cells.some((cell) => maze.blocked?.[cell] || taken.has(cell))) return false
    return cells.every(
      (cell) =>
        cells.every((n) => Math.abs(n - cell) !== 1 || maze.isOpen(cell, n)) &&
        cells.every((n) => Math.abs(n - cell) !== cols || maze.isOpen(cell, n)),
    )
  }
  // Can everyone else still get around with these squares taken up?
  const leavesWay = (maze, cells) => {
    const gone = new Set([...cells, ...maze.stairs.flatMap((k) => stairCells(maze, k))])
    const total = cols * rows
    let begin = 0
    while (begin < total && (gone.has(begin) || maze.blocked?.[begin])) begin++
    const seen = new Uint8Array(total)
    seen[begin] = 1
    const queue = [begin]
    for (let q = 0; q < queue.length; q++) {
      for (const n of maze.neighbors(queue[q])) {
        if (seen[n] || gone.has(n) || !maze.isOpen(queue[q], n)) continue
        seen[n] = 1
        queue.push(n)
      }
    }
    for (let cell = 0; cell < total; cell++) {
      if (!seen[cell] && !gone.has(cell) && !maze.blocked?.[cell]) return false
    }
    return true
  }

  const spotsOf = (size) => {
    const spots = []
    for (let r = 0; r + size <= rows; r++) {
      for (let c = 0; c + size <= cols; c++) {
        const spot = { c, r, w: size, h: size }
        const cells = stairCells(pair[0], spot)
        if (!pair.every((maze, n) => usable(maze, cells, busy[n]))) continue
        let score = fromStart[cells[0]] / farthest + (toGoal ? toGoal[cells[0]] / farGoal : 0)
        for (const maze of pair) {
          // Rooms suit stairs better than hallways, and a spot by a wall better than mid-floor.
          if (maze.areas) score += maze.areas[maze.roomOf[cells[0]]].hall ? 0 : 0.15
          const walls = maze.neighbors(cells[0]).filter((n) => !maze.isOpen(cells[0], n)).length
          score += Math.min(2, walls) * 0.05
        }
        spots.push({ spot, cells, score: score + rnd() * 0.1 })
      }
    }
    return spots.sort((a, b) => b.score - a.score)
  }

  for (let flight = 0; flight < Math.max(1, o.stairways ?? 1); flight++) {
    let spots = building ? spotsOf(2) : []
    if (!spots.length) spots = spotsOf(1)
    if (!spots.length) {
      if (!flight) throw new Error('no spot for stairs fits both floors')
      return
    }
    // Harder maps put the first stairs farther away. Extra stairs keep away from the first.
    let order = spots
    if (flight) {
      const gap = ({ spot }) =>
        Math.min(
          ...pair[0].stairs
            .filter((k) => k.to === i + 1)
            .map((k) => Math.hypot(k.c - spot.c, k.r - spot.r)),
        )
      // Never a shortcut: only the better half of the spots, which are far from the start.
      order = spots
        .slice(0, Math.max(1, Math.ceil(spots.length / 2)))
        .sort((a, b) => gap(b) - gap(a))
    } else {
      const skip = Math.floor(((10 - o.complexity) / 10) * spots.length * 0.3)
      order = [...spots.slice(skip), ...spots.slice(0, skip)]
    }
    const pick =
      order.slice(0, 80).find(({ cells }) => pair.every((maze) => leavesWay(maze, cells))) ??
      order[0]
    pair[0].stairs.push({ ...pick.spot, to: i + 1 })
    pair[1].stairs.push({ ...pick.spot, to: i })
    for (const taken of busy) {
      for (let y = pick.spot.r - 1; y <= pick.spot.r + pick.spot.h; y++) {
        for (let x = pick.spot.c - 1; x <= pick.spot.c + pick.spot.w; x++) {
          if (x >= 0 && y >= 0 && x < cols && y < rows) taken.add(y * cols + x)
        }
      }
    }
  }
}

/** Even light coverage measured along the corridors, not through walls. */
function pickLightCells(maze, o, rnd) {
  const spacing = LIGHT_SPACING[o.lights]
  if (!spacing) return []
  const gap = Math.max(1, Math.round(spacing / o.corridor))
  const count = maze.cols * maze.rows
  const nearest = new Int32Array(count).fill(1e9)
  const spots = []
  const place = (area, sources) => {
    spots.push(area)
    const queue = []
    for (const s of sources) {
      nearest[s] = 0
      queue.push(s)
    }
    for (let q = 0; q < queue.length; q++) {
      const cell = queue[q]
      if (nearest[cell] >= gap) continue
      for (const n of maze.neighbors(cell)) {
        if (!maze.isOpen(cell, n) || nearest[n] <= nearest[cell] + 1) continue
        nearest[n] = nearest[cell] + 1
        queue.push(n)
      }
    }
  }
  const single = (cell) => ({ c: cell % maze.cols, r: Math.floor(cell / maze.cols), w: 1, h: 1 })
  const cellsOf = (a) => {
    const out = []
    for (let y = a.r; y < a.r + a.h; y++)
      for (let x = a.c; x < a.c + a.w; x++) out.push(y * maze.cols + x)
    return out
  }
  if (maze.areas) {
    // Buildings are lit room by room: enough lights to fill each one, and none left out.
    const reach = { sparse: 12, normal: 8, bright: 5 }[o.lights]
    const lit = new Set(maze.openings.map((p) => maze.roomOf[p.cell]))
    maze.areas.forEach((area, room) => {
      if (area.solid) return
      for (const [n, { c, r, w, h }] of area.rects.entries()) {
        if (n && w * h < 4) continue // a nook is lit by the rest of its room
        const across = Math.ceil(w / reach)
        const down = Math.ceil(h / reach)
        for (let y = 0; y < down; y++) {
          for (let x = 0; x < across; x++) {
            // Skip a light that would sit in the solid ground behind a cut corner.
            const px = c + ((x + 0.5) * w) / across
            const py = r + ((y + 0.5) * h) / down
            const touching = [Math.floor(px), Math.ceil(px) - 1].flatMap((i) =>
              [Math.floor(py), Math.ceil(py) - 1].map((j) => j * maze.cols + i),
            )
            if (touching.some((cell) => maze.blocked[cell])) continue
            spots.push({
              c: c + (x * w) / across,
              r: r + (y * h) / down,
              w: w / across,
              h: h / down,
              room: area.hall ? undefined : room,
              keep: lit.has(room),
            })
          }
        }
      }
    })
  } else {
    for (const room of [maze.chamber, ...maze.clearings])
      if (room) place({ ...room }, cellsOf(room))
    // Players only see a door's icon when they can see the spot it stands on, so every
    // entrance and exit gets a light of its own that never burns out.
    for (const cell of new Set(maze.openings.map((p) => p.cell)))
      place({ ...single(cell), keep: true }, [cell])
    for (const cell of shuffle(
      Array.from({ length: count }, (_, i) => i),
      rnd,
    )) {
      if (nearest[cell] >= gap) place(single(cell), [cell])
    }
  }
  // Separate dice, so changing the condition never moves a light.
  const luck = makeRandom(o.seed + 1)
  const { flicker, dead } =
    CONDITIONS[o.lightStyle === 'fire' ? 'working' : o.condition] ?? CONDITIONS.working
  const roomRoll = new Map() // a dead room is dark throughout
  for (const spot of spots) {
    let roll = luck()
    if (typeof spot.room === 'number') {
      if (!roomRoll.has(spot.room)) roomRoll.set(spot.room, roll)
      const shared = roomRoll.get(spot.room)
      roll = shared < dead ? shared : Math.max(roll, dead)
    }
    spot.state = roll < dead && !spot.keep ? 'dead' : roll < dead + flicker ? 'flicker' : 'steady'
    spot.vary = luck()
    spot.tint = luck()
  }
  return spots
}

/** Turn maze cells into pixel coordinates that sit on the scene's grid lines. */
export function layOut(maze, rect, grid) {
  const lines = (from, length, n) =>
    Array.from({ length: n + 1 }, (_, i) => {
      if (i === 0) return Math.round(from)
      if (i === n) return Math.round(from + length)
      return Math.round((from + (i * length) / n) / grid) * grid
    })
  const xs = lines(rect.x, rect.width, maze.cols)
  const ys = lines(rect.y, rect.height, maze.rows)
  const { cols, rows, east, south } = maze
  const at = (side, i) => maze.openings.find((p) => p.side === side && p.i === i)
  const walls = []

  // Join neighboring segments so a long straight wall is one wall, not twenty.
  const trace = (n, hasWall, add) => {
    let from = -1
    for (let i = 0; i <= n; i++) {
      const wall = i < n && hasWall(i)
      if (wall && from < 0) from = i
      if (!wall && from >= 0) {
        add(from, i)
        from = -1
      }
    }
  }
  // Solid ground that reaches the map's edge is simply outside the building: no wall there.
  const outside = (c, r) => !!maze.areas?.[maze.roomOf[r * cols + c]]?.solid
  const wallAbove = (c, j) => {
    if (j === 0) return !at('top', c) && !outside(c, 0)
    if (j === rows) return !at('bottom', c) && !outside(c, rows - 1)
    return !south[(j - 1) * cols + c]
  }
  const wallLeftOf = (i, r) => {
    if (i === 0) return !at('left', r) && !outside(0, r)
    if (i === cols) return !at('right', r) && !outside(cols - 1, r)
    return !east[r * cols + i - 1]
  }
  // Outer corners get a post wherever the building itself touches the edge.
  const built = (c, r) =>
    [c - 1, c].some((x) =>
      [r - 1, r].some((y) => x >= 0 && y >= 0 && x < cols && y < rows && !outside(x, y)),
    )

  // Every grid line becomes a strip [near side, far side]. Outer strips grow inward so they
  // stay on the map.
  const depth = Math.max(2, Math.round(grid * WALL_DEPTH))
  const half = Math.round(depth / 2)
  const strips = (line, n) =>
    line.map((v, i) =>
      i === 0 ? [v, v + depth] : i === n ? [v - depth, v] : [v - half, v - half + depth],
    )
  const sx = strips(xs, cols)
  const sy = strips(ys, rows)
  const solids = []

  // Lay out blocks on a finer grid (strip, cell, strip, cell, ...), then wall off only the
  // outline of the solid parts. That caps the ends and leaves corners and junctions open inside.
  const ex = sx.flat()
  const ey = sy.flat()
  const w = cols * 2 + 1
  const h = rows * 2 + 1
  const solid = new Uint8Array(w * h)
  // Both ends of an inside door need a post to close against.
  const posts = new Set()
  for (const { a, b } of maze.doors ?? []) {
    const c = b % cols
    const r = Math.floor(b / cols)
    posts.add(r * (cols + 1) + c)
    posts.add(b - a === 1 ? (r + 1) * (cols + 1) + c : r * (cols + 1) + c + 1)
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const c = x >> 1
      const r = y >> 1
      if (x % 2 && y % 2) continue // open floor
      if (x % 2) solid[y * w + x] = wallAbove(c, r) ? 1 : 0
      else if (y % 2) solid[y * w + x] = wallLeftOf(c, r) ? 1 : 0
      else if (c === 0 || r === 0 || c === cols || r === rows || posts.has(r * (cols + 1) + c)) {
        solid[y * w + x] = posts.has(r * (cols + 1) + c) || built(c, r) ? 1 : 0 // so side-by-side doors have a jamb
      } else {
        solid[y * w + x] =
          wallAbove(c - 1, r) || wallAbove(c, r) || wallLeftOf(c, r - 1) || wallLeftOf(c, r) ? 1 : 0
      }
      if (solid[y * w + x]) solids.push([ex[x], ey[y], ex[x + 1], ey[y + 1]])
    }
  }
  const isSolid = (x, y) => (x >= 0 && y >= 0 && x < w && y < h ? solid[y * w + x] : 0)
  for (let y = 0; y <= h; y++) {
    trace(
      w,
      (x) => isSolid(x, y - 1) !== isSolid(x, y),
      (a, b) => walls.push([ex[a], ey[y], ex[b], ey[y]]),
    )
  }
  for (let x = 0; x <= w; x++) {
    trace(
      h,
      (y) => isSolid(x - 1, y) !== isSolid(x, y),
      (a, b) => walls.push([ex[x], ey[a], ex[x], ey[b]]),
    )
  }

  // Doors span exactly from jamb to jamb, along the outer face of the maze. Foundry shows a
  // door's icon if a spot just in front of or behind it is visible, but someone outside the
  // scene's edge can't see spots inside it and vice versa. A door right on the edge has one
  // spot on each side; set even slightly inside, it has no icon for players outside.
  const middle = (strip) => Math.round((strip[0] + strip[1]) / 2)
  // Cut corners: one more wall across the corner, with solid ground behind it.
  const cuts = (maze.cuts ?? []).map((k) => {
    const faceX = k.dx > 0 ? sx[k.c][1] : sx[k.c][0]
    const faceY = k.dy > 0 ? sy[k.r][1] : sy[k.r][0]
    const line = cornerLine(
      k,
      Math.abs(faceX - xs[k.c]) / grid,
      Math.abs(faceY - ys[k.r]) / grid,
    ).map(([x, y]) => [
      Math.round(xs[k.c] + x * k.dx * grid),
      Math.round(ys[k.r] + y * k.dy * grid),
    ])
    line[0][1] = faceY
    line.at(-1)[0] = faceX
    for (let i = 1; i < line.length; i++) walls.push([...line[i - 1], ...line[i]])
    return { line, corner: [faceX, faceY] }
  })

  // Center lines for the wall art, one long run at a time.
  const mx = sx.map(middle)
  const my = sy.map(middle)
  const runs = []
  for (let j = 0; j <= rows; j++)
    trace(
      cols,
      (i) => wallAbove(i, j),
      (a, b) => runs.push([mx[a], my[j], mx[b], my[j]]),
    )
  for (let i = 0; i <= cols; i++)
    trace(
      rows,
      (j) => wallLeftOf(i, j),
      (a, b) => runs.push([mx[i], my[a], mx[i], my[b]]),
    )

  const openings = maze.openings.map((p) => {
    const across = p.side === 'top' || p.side === 'bottom'
    const along = across ? sx : sy
    const from = along[p.i][1]
    const to = along[p.i + 1][0]
    const line = { top: sy[0][0], bottom: sy[rows][1], left: sx[0][0], right: sx[cols][1] }[p.side]
    return { ...p, c: across ? [from, line, to, line] : [line, from, line, to] }
  })
  const doors = (maze.doors ?? []).map(({ a, b, missing }) => {
    const c = b % cols
    const r = Math.floor(b / cols)
    return {
      missing,
      c:
        b - a === 1
          ? [mx[c], sy[r][1], mx[c], sy[r + 1][0]]
          : [sx[c][1], my[r], sx[c + 1][0], my[r]],
    }
  })
  // Lights can sit between cell lines, so read positions in between too.
  const along = (line, v) => {
    const i = Math.min(line.length - 2, Math.floor(v))
    return line[i] + (line[i + 1] - line[i]) * (v - i)
  }
  const center = (a) => ({
    x: Math.round((along(xs, a.c) + along(xs, a.c + a.w)) / 2),
    y: Math.round((along(ys, a.r) + along(ys, a.r + a.h)) / 2),
  })
  const lights = maze.lightCells.map((a) => ({
    ...center(a),
    state: a.state,
    vary: a.vary,
    tint: a.tint,
    squares:
      Math.max(along(xs, a.c + a.w) - along(xs, a.c), along(ys, a.r + a.h) - along(ys, a.r)) / grid,
  }))
  const routes = maze.routes.map((r) => ({
    kind: r.kind,
    points: r.cells.map((cell) =>
      center({ c: cell % cols, r: Math.floor(cell / cols), w: 1, h: 1 }),
    ),
  }))
  const chamber = maze.chamber && {
    x: xs[maze.chamber.c],
    y: ys[maze.chamber.r],
    x2: xs[maze.chamber.c + maze.chamber.w],
    y2: ys[maze.chamber.r + maze.chamber.h],
  }
  return {
    walls,
    cuts,
    runs,
    solids,
    xs,
    ys,
    doors,
    roomOf: maze.roomOf,
    solidRoom: (maze.areas ?? []).map((a) => !!a.solid),
    openings,
    lights,
    routes,
    chamber,
    stairs: (maze.stairs ?? []).map((k) => ({
      to: k.to,
      x: xs[k.c],
      y: ys[k.r],
      width: xs[k.c + k.w] - xs[k.c],
      height: ys[k.r + k.h] - ys[k.r],
    })),
  }
}
