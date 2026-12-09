// Plages d'étiquettes des postes d'appâtage (boîtes PVC), numérotées 1..N.
// Au lieu d'un simple compteur, on note QUELS numéros d'étiquettes sont posés
// (ex. « 1-107 chez Harvest »). Saisie libre tolérante : « 1-107, 109-150 » ou
// « 5 » (une seule). Déduit le nombre et refuse les plages incohérentes.
//
// Retour : { ok, ranges:[[a,b],...], count, text, error }

export function parseEtiquettes(str) {
  const raw = String(str == null ? '' : str).trim()
  if (!raw) return { ok: true, ranges: [], count: 0, text: '', error: null }
  const ranges = []
  for (const part of raw.split(/[,;\n]+/)) {
    const p = part.trim()
    if (!p) continue
    // « 12 » ou « 12-45 » (séparateurs - – — ou « à »)
    const m = p.match(/^(\d+)\s*(?:[-–—]|à|a)?\s*(\d+)?$/)
    if (!m) return { ok: false, ranges: [], count: 0, text: raw, error: `Segment invalide : « ${p} »` }
    const a = parseInt(m[1], 10)
    const b = m[2] != null ? parseInt(m[2], 10) : a
    if (b < a) return { ok: false, ranges: [], count: 0, text: raw, error: `Plage décroissante : « ${p} »` }
    ranges.push([a, b])
  }
  ranges.sort((x, y) => x[0] - y[0])
  for (let i = 1; i < ranges.length; i++) {
    if (ranges[i][0] <= ranges[i - 1][1]) {
      return { ok: false, ranges, count: 0, text: raw, error: `Chevauchement de plages autour de ${ranges[i][0]}` }
    }
  }
  const count = ranges.reduce((s, [a, b]) => s + (b - a + 1), 0)
  return { ok: true, ranges, count, text: raw, error: null }
}

// [[1,107],[109,150]] -> "1-107, 109-150"
export function formatEtiquettes(ranges) {
  return (ranges || []).map(([a, b]) => (a === b ? String(a) : `${a}-${b}`)).join(', ')
}

// Union de plusieurs saisies (ex. parc existant + nouvelles boîtes déposées).
// Fusionne les plages contiguës/chevauchantes : "1-107" + "108-120" -> "1-120".
// Retour : { ok, ranges, count, text, error }.
export function mergeEtiquettes(...inputs) {
  const all = []
  for (const inp of inputs) {
    const r = parseEtiquettes(inp)
    if (!r.ok) return r
    all.push(...r.ranges)
  }
  if (!all.length) return { ok: true, ranges: [], count: 0, text: '', error: null }
  all.sort((x, y) => x[0] - y[0])
  const merged = [all[0].slice()]
  for (let i = 1; i < all.length; i++) {
    const last = merged[merged.length - 1]
    const [a, b] = all[i]
    if (a <= last[1] + 1) last[1] = Math.max(last[1], b) // chevauchement OU contiguïté
    else merged.push([a, b])
  }
  const count = merged.reduce((s, [a, b]) => s + (b - a + 1), 0)
  return { ok: true, ranges: merged, count, text: formatEtiquettes(merged), error: null }
}
