/**
 * Finds the documents an item's description links to (e.g. Psycho → Psychosis, Painkilling,
 * Psycho Addict in the conditions compendium) so the backpack can show them as icons.
 *
 * Handles both enriched anchors (<a class="content-link" data-uuid="...">, how the system
 * compendiums store them) and raw @UUID[...]{Label} text (how hand-made items often look).
 *
 * Synchronous (the sheet's getData is sync): names and icons come from fromUuidSync, which for
 * compendium documents returns the pack index entry (name + img). Descriptions for the tooltip
 * come from the link's own data-tooltip when it has a real one; otherwise the sheet fills the
 * tooltip lazily on hover (see `needsTooltip`).
 *
 * @param {string} description  item.system.description HTML
 * @returns {{uuid: string, name: string, img: string, tooltip: string, needsTooltip: boolean}[]}
 */
export function getLinkedEffects(description) {
  if (typeof description !== 'string' || !description.includes('UUID') && !description.includes('data-uuid')) return []

  const seen = new Set()
  const out = []
  const add = (uuid, label, linkTooltip) => {
    if (!uuid || seen.has(uuid)) return
    seen.add(uuid)
    let doc = null
    try {
      doc = fromUuidSync(uuid, { strict: false })
    } catch (error) {
      doc = null
    }
    const name = (doc?.name ?? label ?? '').trim()
    if (!name) return
    const detail = usableTooltip(linkTooltip)
    out.push({
      uuid,
      name,
      img: doc?.img || 'icons/svg/aura.svg',
      tooltip: detail ? `<strong>${name}</strong><br />${detail}` : name,
      needsTooltip: !detail,
    })
  }

  const html = new DOMParser().parseFromString(description, 'text/html')
  for (const link of html.querySelectorAll('[data-uuid]')) {
    add(link.dataset.uuid, link.textContent, link.dataset.tooltip)
  }
  for (const match of description.matchAll(/@UUID\[([^\]]+)\](?:\{([^}]*)\})?/g)) {
    add(match[1], match[2])
  }
  return out
}

/** Link tooltips like "Click for details." carry no information; treat them as missing. */
function usableTooltip(text) {
  const t = (text ?? '').trim()
  if (!t || /^click for details\.?$/i.test(t)) return ''
  return t
}
