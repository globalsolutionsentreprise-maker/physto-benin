// node lib/etiquettes.test.mjs
import assert from 'node:assert'
import { parseEtiquettes, formatEtiquettes, mergeEtiquettes } from './etiquettes.mjs'

// vide
assert.deepEqual(parseEtiquettes('').count, 0)
assert.equal(parseEtiquettes('   ').ok, true)

// plage simple
let r = parseEtiquettes('1-107')
assert.equal(r.ok, true); assert.equal(r.count, 107)

// unité seule
assert.equal(parseEtiquettes('5').count, 1)

// trous (étiquettes perdues) : non contigu, additionne
r = parseEtiquettes('1-50, 52-107')
assert.equal(r.count, 106)

// séparateurs variés + « à »
assert.equal(parseEtiquettes('1 à 10; 20-22').count, 13)

// décroissant refusé
assert.equal(parseEtiquettes('10-5').ok, false)

// chevauchement refusé
assert.equal(parseEtiquettes('1-50, 40-60').ok, false)

// garbage refusé
assert.equal(parseEtiquettes('abc').ok, false)

// format
assert.equal(formatEtiquettes([[1, 107], [109, 109]]), '1-107, 109')

// union : contiguïté fusionnée
assert.equal(mergeEtiquettes('1-107', '108-120').text, '1-120')
assert.equal(mergeEtiquettes('1-107', '108-120').count, 120)
// union : trou conservé
assert.equal(mergeEtiquettes('1-50', '60-70').text, '1-50, 60-70')
// union : doublon absorbé
assert.equal(mergeEtiquettes('1-107', '1-107').count, 107)
// union : parc vide + nouveau
assert.equal(mergeEtiquettes('', '5-9').text, '5-9')
// union : propage une erreur
assert.equal(mergeEtiquettes('1-5', 'abc').ok, false)

console.log('ok')
