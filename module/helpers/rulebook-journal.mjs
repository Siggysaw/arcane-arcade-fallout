/**
 * Behaviour for the Fallout TTRPG Rulebook journal (compendium "rulebook"; pages wrapped in
 * <div class="aaf-rulebook">). Rebuilds the parts of the web book's own script that matter inside
 * Foundry:
 *  - Cross-references (<a href="#id">): open every collapsed section around the target, scroll to it
 *    and flash its heading. Links to another chapter carry data-rb-page (the target page's id): the
 *    journal sheet the link sits in is switched to that page first.
 *  - Checklists (Character Creation): the [ ] ticks toggle, persist per browser like the web book,
 *    and "Clear" resets them.
 * The website's sidebar, search, theme toggle and location bar are not part of the journal; Foundry's
 * own page list, heading navigation and search cover those.
 */

const RULEBOOK_ENTRY_UUID = 'Compendium.arcane-arcade-fallout.rulebook.JournalEntry.BHvNS1kShzFSQvYl'

/** Open every <details> around (and the one owned by) el, then scroll to it and flash it. */
function reveal(el) {
  const own = el.matches('section') ? el.querySelector(':scope > details') : null
  if (own) own.open = true
  for (let n = el; n; n = n.parentElement) if (n.tagName === 'DETAILS') n.open = true
  el.scrollIntoView({ block: 'start' })
  el.classList.remove('flash')
  void el.offsetWidth // restarts the animation
  el.classList.add('flash')
}

function findIn(root, id) {
  return root?.querySelector(`.aaf-rulebook [id="${CSS.escape(id)}"]`) ?? null
}

/** Waits (up to ~2s) for an element with this id to appear inside root, e.g. after a page switch. */
async function waitFor(root, id) {
  for (let i = 0; i < 40; i++) {
    const el = findIn(root(), id)
    if (el) return el
    await new Promise((r) => setTimeout(r, 50))
  }
  return null
}

async function followLink(link, event) {
  const id = decodeURIComponent(link.getAttribute('href').slice(1))
  if (!id) return
  event.preventDefault()
  event.stopPropagation()

  // Same page (or every page rendered at once): just go there.
  const appEl = link.closest('.application, .app')
  const here = findIn(appEl ?? document, id)
  if (here) return reveal(here)

  const pageId = link.dataset.rbPage
  if (!pageId) return

  // Another chapter: switch the journal this link sits in to that page.
  let app = appEl ? foundry.applications.instances.get(appEl.id) : null
  if (!app?.document) {
    const entry = await fromUuid(RULEBOOK_ENTRY_UUID)
    app = entry?.sheet
  }
  if (!app) return
  if (typeof app.goToPage === 'function' && app.rendered) await app.goToPage(pageId)
  else await app.render({ force: true, pageId })
  const target = await waitFor(() => app.element, id)
  if (target) reveal(target)
}

function toggleChecklist(event) {
  const list = event.target.closest('.aaf-rulebook .checklist')
  if (!list) return false
  const tick = event.target.closest('.tick')
  const clear = event.target.closest('.checklist-clear')
  if (!tick && !clear) return false
  event.preventDefault()
  event.stopPropagation()
  const ticks = [...list.querySelectorAll('.tick')]
  const key = checklistKey(list)
  let done = readTicks(key)
  if (tick) {
    const i = ticks.indexOf(tick)
    done = done.includes(i) ? done.filter((n) => n !== i) : done.concat(i)
  } else {
    done = []
  }
  try {
    if (done.length) localStorage.setItem(key, JSON.stringify(done))
    else localStorage.removeItem(key)
  } catch (err) { /* storage unavailable: ticks still work for this view */ }
  showTicks(list, done)
  return true
}

function checklistKey(list) {
  return `aaf-rulebook.checklist:${list.closest('section')?.id ?? 'list'}`
}

function readTicks(key) {
  try {
    return JSON.parse(localStorage.getItem(key)) || []
  } catch (err) {
    return []
  }
}

function showTicks(list, done) {
  list.querySelectorAll('.tick').forEach((tick, i) => tick.setAttribute('aria-pressed', String(done.includes(i))))
}

/** Restores saved checklist ticks whenever rulebook content is rendered. */
function restoreChecklists(root) {
  for (const list of root.querySelectorAll?.('.aaf-rulebook .checklist') ?? []) {
    showTicks(list, readTicks(checklistKey(list)))
  }
}

Hooks.once('ready', () => {
  // Capture phase so Foundry's own link handling never sees in-book anchors first.
  document.addEventListener('click', (event) => {
    if (toggleChecklist(event)) return
    const link = event.target.closest?.('.aaf-rulebook a[href^="#"]')
    if (link) followLink(link, event)
  }, true)
})

// The rulebook opens at the GM Screen's default size. The GM Screen has no fixed size (Foundry
// fits it to its content), so its window size is recorded the first time it opens in a session
// and remembered in this browser; until then the rulebook falls back to a large reading size.
const GM_SCREEN_SIZE_KEY = 'aaf-rulebook.gmScreenSize'
const FALLBACK_SIZE = () => ({ width: Math.round(window.innerWidth * 0.85), height: Math.round(window.innerHeight * 0.9) })

function readGmScreenSize() {
  try {
    const size = JSON.parse(localStorage.getItem(GM_SCREEN_SIZE_KEY))
    if (size?.width > 0 && size?.height > 0) return size
  } catch (err) { /* nothing stored */ }
  return null
}

/** Records the GM Screen's size once Foundry has fitted it to its content (first render only). */
function recordGmScreenSize(app, element, context, options) {
  if (!options?.isFirstRender) return
  setTimeout(() => {
    const el = app.element ?? element
    const rect = el?.getBoundingClientRect?.()
    if (!rect?.width || !rect?.height) return
    try {
      localStorage.setItem(GM_SCREEN_SIZE_KEY, JSON.stringify({ width: Math.round(rect.width), height: Math.round(rect.height) }))
    } catch (err) { /* storage unavailable */ }
  }, 300)
}
Hooks.on('renderGMApplication', recordGmScreenSize)

/** The rulebook entry (the compendium original or a world copy imported from it). */
function isRulebook(doc) {
  return doc?.documentName === 'JournalEntry' &&
    (doc.getFlag?.('arcane-arcade-fallout', 'rulebook') || doc.uuid === RULEBOOK_ENTRY_UUID)
}

/**
 * On opening, size the rulebook like the GM Screen (never past the screen) and center it.
 * Only on the first render, so the reader can still resize it afterwards.
 */
function sizeRulebook(app, options) {
  if (!options?.isFirstRender || !isRulebook(app.document)) return
  const target = readGmScreenSize() ?? FALLBACK_SIZE()
  const width = Math.min(target.width, window.innerWidth - 20)
  const height = Math.min(target.height, window.innerHeight - 20)
  const left = Math.max(0, Math.round((window.innerWidth - width) / 2))
  const top = Math.max(0, Math.round((window.innerHeight - height) / 2))
  const position = { width, height, left, top }
  app.setPosition(position)
  // Re-apply once after the window has drawn, in case anything resized it during first render.
  requestAnimationFrame(() => app.rendered !== false && app.setPosition(position))
}

// Journal pages render after the sheet itself (and again on page changes); restore ticks then.
function onJournalRender(app, html, context, options) {
  try {
    sizeRulebook(app, options)
  } catch (err) {
    console.warn('Rulebook journal: could not set size', err)
  }
  const root = html instanceof HTMLElement ? html : html?.[0]
  if (!root) return
  for (const delay of [0, 250, 1000]) setTimeout(() => restoreChecklists(root), delay)
}
Hooks.on('renderJournalEntrySheet', onJournalRender)
Hooks.on('renderJournalSheet', onJournalRender)
Hooks.on('renderJournalEntryPageTextSheet', onJournalRender)
