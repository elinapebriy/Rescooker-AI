// Muat lexicon yang sama dengan aplikasi, lalu tiru classifyIngredient().
// Jaga logika ini tetap sinkron dengan index.html.

const fs = require('fs');
const path = require('path');
const vm = require('vm');

function loadLexicon() {
  const file = path.join(__dirname, '..', '..', 'assets', 'food-lexicon.js');
  const code = fs.readFileSync(file, 'utf8');
  const sandbox = { window: {} };
  vm.runInNewContext(code, sandbox, { filename: file });
  const lexicon = sandbox.window.RESCOOKER_FOOD_LEXICON;
  if (!lexicon || !Array.isArray(lexicon.foods) || !Array.isArray(lexicon.nonFood)) {
    throw new Error('Lexicon tidak valid: assets/food-lexicon.js');
  }
  if (lexicon.aliases && typeof lexicon.aliases !== 'object') {
    throw new Error('Lexicon aliases harus berupa object: assets/food-lexicon.js');
  }
  return lexicon;
}

function normalizeTerm(value) {
  return String(value ?? '').toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function longestPhraseMatch(normalized, phraseSet) {
  const tokens = normalized.split(' ').filter(Boolean);
  let longest = 0;
  for (let size = 1; size <= 6; size += 1) {
    for (let i = 0; i + size <= tokens.length; i += 1) {
      if (phraseSet.has(tokens.slice(i, i + size).join(' '))) {
        longest = Math.max(longest, size);
      }
    }
  }
  return longest;
}

function createClassifier(lexicon) {
  const aliases = lexicon.aliases || {};
  const foods = new Set([
    ...lexicon.foods.map(normalizeTerm),
    ...Object.keys(aliases).map(normalizeTerm)
  ]);
  const blocked = new Set(lexicon.nonFood.map(normalizeTerm));

  return function classifyIngredient(name) {
    const normalized = normalizeTerm(name);
    if (!normalized) return 'empty';
    const foodLength = longestPhraseMatch(normalized, foods);
    const blockedLength = longestPhraseMatch(normalized, blocked);
    if (foodLength === 0 && blockedLength === 0) return 'unknown';
    return foodLength > blockedLength ? 'food' : 'blocked';
  };
}

function canonicalize(name, lexicon) {
  const normalized = normalizeTerm(name);
  if (!normalized) return String(name ?? '').trim();
  const aliases = lexicon.aliases || {};
  for (const [alias, canonical] of Object.entries(aliases)) {
    if (normalizeTerm(alias) === normalized) return String(canonical).trim();
  }
  return String(name ?? '').trim();
}

module.exports = {
  loadLexicon,
  normalizeTerm,
  longestPhraseMatch,
  createClassifier,
  canonicalize
};
