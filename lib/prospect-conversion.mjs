// Conversion prospect -> client : anti-doublon. Pur et testable.
// On réutilise un client existant quand le téléphone (chiffres, indicatif 229
// ignoré) OU l'email (insensible à la casse) correspond. Sinon, pas de match :
// l'appelant crée un nouveau client.

export function normTel(t) {
  let d = (t == null ? "" : String(t)).replace(/\D/g, "")
  if (!d) return ""
  // Bénin : ignorer l'indicatut pays pour comparer la partie locale.
  if (d.length > 9 && d.startsWith("229")) d = d.slice(3)
  return d
}

export function normEmail(e) {
  const s = (e == null ? "" : String(e)).trim().toLowerCase()
  return s
}

// Retourne le client existant correspondant, ou null. Téléphone prioritaire.
export function trouverClientExistant(clients, prospect) {
  const pt = normTel(prospect && prospect.telephone)
  const pe = normEmail(prospect && prospect.email)
  if (!pt && !pe) return null
  const list = clients || []
  if (pt) {
    const m = list.find((c) => normTel(c.telephone) && normTel(c.telephone) === pt)
    if (m) return m
  }
  if (pe) {
    const m = list.find((c) => normEmail(c.email) && normEmail(c.email) === pe)
    if (m) return m
  }
  return null
}
