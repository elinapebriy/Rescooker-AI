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
  return lexicon;
}

function normalizeTerm(value) {
  return String(value ?? '').toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function containsPhrase(normalized, phraseSet) {
  const tokens = normalized.split(' ').filter(Boolean);
  for (let size = 1; size <= 4; size += 1) {
    for (let i = 0; i + size <= tokens.length; i += 1) {
      if (phraseSet.has(tokens.slice(i, i + size).join(' '))) return true;
    }
  }
  return false;
}

function createClassifier(lexicon) {
  const foods = new Set(lexicon.foods.map(normalizeTerm));
  const blocked = new Set(lexicon.nonFood.map(normalizeTerm));

  return function classifyIngredient(name) {
    const normalized = normalizeTerm(name);
    if (!normalized) return 'empty';
    if (containsPhrase(normalized, blocked)) return 'blocked';
    if (containsPhrase(normalized, foods)) return 'food';
    return 'unknown';
  };
}

module.exports = { loadLexicon, normalizeTerm, containsPhrase, createClassifier };
