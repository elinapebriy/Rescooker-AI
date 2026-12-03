#!/usr/bin/env node
// Audit kandidat bahan dari dataset resep dan TKPI.
// Output hanya untuk review internal, bukan untuk redistribusi dataset.
//
// Sumber default:
// - Sultannn/id_recipe (MIT), diakses lewat Hugging Face datasets-server.
// - TKPI 2020 (dokumen pemerintah, cek lisensi sebelum redistribusi).
//
// Pemakaian:
//   node scripts/audit-candidates.js --limit 2000
//   node scripts/audit-candidates.js --recipes lokal.jsonl --no-tkpi
//   node scripts/audit-candidates.js --help

const fs = require('fs');
const path = require('path');
const { loadLexicon, normalizeTerm, createClassifier, canonicalize } = require('../eval/lib/lexicon');

const HF_ROWS_URL = 'https://datasets-server.huggingface.co/rows';
const TKPI_URL = 'https://raw.githubusercontent.com/ancxlol/tkpi-2020-database/main/data/tkpi_2020_pages_15_83.json';

const DEFAULTS = {
  dataset: 'Sultannn/id_recipe',
  config: 'default',
  split: 'train',
  limit: 2000,
  offset: 0,
  minCount: 2,
  out: 'audit',
  recipes: null,
  tkpi: null,
  noTkpi: false,
  noRecipes: false,
  gapsOnly: false,
  help: false
};

const UNIT_PATTERN = [
  'kg', 'kilogram', 'gram', 'gr', 'g', 'ml', 'mililiter', 'liter', 'l',
  'sdm', 'sdt', 'siung', 'butir', 'batang', 'btg', 'lembar', 'lbr',
  'ruas', 'papan', 'bungkus', 'bks', 'sachet', 'scht', 'pack', 'pak',
  'ons', 'ikat', 'ekor', 'potong', 'gelas', 'cup', 'mangkok', 'piring',
  'blok', 'kotak', 'kaleng', 'botol', 'kemasan', 'buah', 'bh', 'buku'
].join('|');

const LEADING_STOP = new Set([
  'bahan', 'pelengkap', 'tambahan', 'halus', 'iris', 'untuk',
  'dari', 'dan', 'atau', 'dengan', 'tanpa', 'sedikit', 'secukupnya',
  'sesuai', 'selera', 'ukuran', 'sedang', 'besar', 'kecil', 'buah', 'bh',
  'siung', 'butir', 'batang', 'btg', 'lembar', 'lbr', 'ruas', 'papan',
  'bungkus', 'bks', 'sachet', 'scht', 'pack', 'pak', 'ons', 'ikat',
  'ekor', 'potong', 'gelas', 'cup', 'mangkok', 'piring', 'blok', 'kotak',
  'kaleng', 'botol', 'kemasan', 'merk', 'merek', 'cap', 'rasa', 'bubuk',
  'instan', 'sendok', 'sdm', 'sdt', 'buku', 'lain', 'lainnya', 'plastik'
]);

const NOISE_CANDIDATES = new Set([
  'goreng', 'kuah', 'haluskan', 'dihaluskan', 'isian', 'ulek', 'utama',
  'cemplung', 'tumis', 'marinasi', 'rendaman', 'celupan', 'pelapis',
  'rajang', 'kasar', 'merah', 'isi', 'bahan', 'bumbu', 'pelengkap',
  'tambahan', 'halus', 'iris', 'cincang', 'geprek', 'memarkan', 'matang',
  'segar', 'optional', 'opsional', 'secukupnya'
]);

const TRAILING_STOP = new Set([
  'halus', 'iris', 'cincang', 'geprek', 'memarkan', 'matang', 'segar',
  'optional', 'opsional', 'bubuk', 'instan', 'sedang', 'besar', 'kecil',
  'secukupnya', 'selera', 'kemasan', 'botol', 'kaleng', 'pack', 'sachet',
  'bungkus', 'papan', 'ruas', 'lembar', 'batang', 'butir', 'siung', 'bh',
  'buah'
]);

const STEP_START = /^(rebus|tuang|tumis|masukkan|aduk|goreng|bakar|kukus|siapkan|cuci|potong|panaskan|haluskan|campur|sajikan|angkat|diamkan|bumbui|taburi|siram|didihkan|kemudian|lalu|setelah|jika|bila|hingga|sampai|gunakan|uleni|bentuk|tambahkan|beri|matikan|hidangkan|saring|tiriskan|rendam|lapisi|gulung|kocok|ayak|sisihkan|masak|panggang|sangrai|ulek|geprek|selamat)\b/i;

function printHelp() {
  console.log(`Audit kandidat bahan dari resep dan TKPI

Pemakaian:
  node scripts/audit-candidates.js [options]

Opsi:
  --recipes <path>      file resep lokal (json, jsonl, csv). Tanpa ini, ambil dari HF.
  --tkpi <path>         file TKPI lokal (json atau csv). Tanpa ini, ambil dari GitHub.
  --no-recipes          lewati sumber resep
  --no-tkpi             lewati sumber TKPI
  --limit <n>           jumlah baris resep yang diambil (default: 2000)
  --offset <n>          offset baris resep HF (default: 0)
  --min-count <n>       minimal frekuensi kandidat resep (default: 2)
  --gaps-only           hanya tulis kandidat unknown dan blocked
  --out <dir>           direktori output (default: audit)
  --dataset <name>      dataset HF (default: Sultannn/id_recipe)
  --config <name>       config HF (default: default)
  --split <name>        split HF (default: train)
  --help                tampilkan bantuan

Output:
  <out>/candidates.csv
  <out>/candidates.json
  <out>/tkpi.csv
  <out>/summary.json

Catatan lisensi:
  Sultannn/id_recipe berlisensi MIT. TKPI berasal dari dokumen pemerintah
  dan tidak punya lisensi open formal. Cek ulang sebelum redistribusi.`);
}

function parseArgs(argv) {
  const args = { ...DEFAULTS };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      args.help = true;
    } else if (arg === '--no-tkpi') {
      args.noTkpi = true;
    } else if (arg === '--no-recipes') {
      args.noRecipes = true;
    } else if (arg === '--gaps-only') {
      args.gapsOnly = true;
    } else if (arg === '--recipes') {
      args.recipes = argv[++i];
    } else if (arg === '--tkpi') {
      args.tkpi = argv[++i];
    } else if (arg === '--limit') {
      args.limit = Number(argv[++i]);
    } else if (arg === '--offset') {
      args.offset = Number(argv[++i]);
    } else if (arg === '--min-count') {
      args.minCount = Number(argv[++i]);
    } else if (arg === '--out') {
      args.out = argv[++i];
    } else if (arg === '--dataset') {
      args.dataset = argv[++i];
    } else if (arg === '--config') {
      args.config = argv[++i];
    } else if (arg === '--split') {
      args.split = argv[++i];
    } else {
      throw new Error(`Opsi tidak dikenal: ${arg}`);
    }
  }

  if (!Number.isFinite(args.limit) || args.limit < 1) throw new Error('--limit harus angka >= 1');
  if (!Number.isFinite(args.offset) || args.offset < 0) throw new Error('--offset harus angka >= 0');
  if (!Number.isFinite(args.minCount) || args.minCount < 1) throw new Error('--min-count harus angka >= 1');
  if (args.noTkpi && args.noRecipes) throw new Error('Minimal satu sumber harus aktif');

  return args;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchJson(url, maxRetries = 4) {
  const headers = { 'User-Agent': 'rescooker-candidate-audit/1.0' };
  if (process.env.HF_TOKEN && new URL(url).hostname.endsWith('huggingface.co')) {
    headers.Authorization = `Bearer ${process.env.HF_TOKEN}`;
  }

  let delay = 1000;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const response = await fetch(url, { headers });
    if (response.ok) return await response.json();

    const retryable = response.status === 429 || response.status >= 500;
    if (!retryable || attempt === maxRetries) {
      throw new Error(`HTTP ${response.status} untuk ${url}`);
    }

    const retryAfter = Number(response.headers.get('retry-after'));
    const wait = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : delay;
    console.warn(`HTTP ${response.status}, coba lagi dalam ${wait} ms...`);
    await sleep(wait);
    delay *= 2;
  }
}

async function fetchHfRows(args) {
  const rows = [];
  let cursor = args.offset;

  while (rows.length < args.limit) {
    const length = Math.min(100, args.limit - rows.length);
    const url = `${HF_ROWS_URL}?dataset=${encodeURIComponent(args.dataset)}` +
      `&config=${encodeURIComponent(args.config)}` +
      `&split=${encodeURIComponent(args.split)}` +
      `&offset=${cursor}&length=${length}`;
    let data;
    try {
      data = await fetchJson(url);
    } catch (error) {
      if (rows.length > 0) {
        console.warn(`[warn] ${error.message}; memakai ${rows.length} baris yang sudah didapat.`);
        break;
      }
      throw error;
    }

    const page = Array.isArray(data.rows) ? data.rows : [];
    if (page.length === 0) break;

    for (const entry of page) rows.push(entry.row || entry);
    cursor += page.length;
    if (page.length < length) break;
    await sleep(500);
  }

  return rows;
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch !== '\r') {
      field += ch;
    }
  }

  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }

  const header = (rows.shift() || []).map((value) => value.trim());
  return rows
    .filter((cells) => cells.some((value) => value.trim()))
    .map((cells) => {
      const object = {};
      header.forEach((name, index) => {
        object[name] = (cells[index] || '').trim();
      });
      return object;
    });
}

function loadLocalRows(file) {
  const text = fs.readFileSync(file, 'utf8');
  const lower = file.toLowerCase();

  if (lower.endsWith('.jsonl') || lower.endsWith('.ndjson')) {
    return text.split(/\r?\n/).filter((line) => line.trim()).map((line) => JSON.parse(line));
  }

  if (lower.endsWith('.json')) {
    const data = JSON.parse(text);
    if (Array.isArray(data)) return data;
    if (Array.isArray(data.rows)) return data.rows.map((entry) => entry.row || entry);
    if (Array.isArray(data.data)) return data.data;
    throw new Error(`Format JSON tidak dikenal: ${file}`);
  }

  if (lower.endsWith('.csv')) return parseCsv(text);
  throw new Error(`Format file belum didukung: ${file}`);
}

function looksLikeStep(line) {
  const text = line.trim();
  if (!text) return true;
  if (STEP_START.test(text)) return true;
  const words = text.split(/\s+/).length;
  if (words > 12 && /[.,]/.test(text)) return true;
  if (text.length > 140) return true;
  return false;
}

function extractIngredientLines(row) {
  if (Array.isArray(row.ingredients)) return row.ingredients.map(String);
  if (typeof row.ingredients === 'string') {
    try {
      const parsed = JSON.parse(row.ingredients);
      if (Array.isArray(parsed)) return parsed.map(String);
    } catch (error) {
      // Bukan JSON, lanjut sebagai teks biasa.
    }
    return row.ingredients.split(/\r?\n|\s*--\s*/).map((line) => line.trim()).filter(Boolean);
  }

  const text = row.full_recipe_clean || row.full_recipe || row.text || row.recipe || '';
  if (!text) return [];

  const blocks = text
    .split(/\n\s*\n/)
    .map((block) => block.split(/\r?\n/).map((line) => line.trim()).filter(Boolean))
    .filter((block) => block.length > 0);

  if (blocks.length >= 2) return blocks[1];

  const lines = text.split(/\s*--\s*|\r?\n/).map((line) => line.trim()).filter(Boolean);
  return lines.slice(1).filter((line) => !looksLikeStep(line));
}

function cleanCandidate(raw) {
  let text = String(raw || '').toLowerCase();
  text = text.replace(/\([^)]*\)/g, ' ');
  text = text.replace(/[½¼¾]/g, ' ');
  text = text.replace(/\bsendok\s+(?:teh|makan)\b/g, ' ');
  text = text.replace(new RegExp(`\\b\\d+([.,/]\\d+)?\\s*(?:${UNIT_PATTERN})\\b`, 'g'), ' ');
  text = text.replace(/\b\d+([.,/]\d+)?\b/g, ' ');
  text = text.replace(/\b(?:secukupnya|sejumput|sedikit|beberapa|sesuai selera|optional|opsional)\b/g, ' ');
  text = text.replace(/\b(?:merk|merek|cap)\s+\S+.*$/i, ' ');
  text = text.replace(/\brasa\s+\S+.*$/i, ' ');
  text = text.replace(/\b(?:ukuran|yang|yg|untuk|sebagai)\b.*$/i, ' ');
  text = text.replace(/[^a-z0-9\s/]/g, ' ');

  const parts = text.split(/\s+atau\s+|\s+dan\s+|\s*\/\s*|,/).map((part) => part.trim()).filter(Boolean);
  const candidates = [];

  for (const part of parts) {
    const normalized = part.replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!normalized) continue;

    const tokens = normalized.split(' ');
    while (tokens.length && LEADING_STOP.has(tokens[0])) tokens.shift();
    while (tokens.length && TRAILING_STOP.has(tokens[tokens.length - 1])) tokens.pop();

    if (tokens.length === 0 || tokens.length > 6) continue;
    const candidate = tokens.join(' ');
    if (candidate.length < 3 || NOISE_CANDIDATES.has(candidate)) continue;
    candidates.push(candidate);
  }

  return candidates;
}

function nearestFood(candidate, foods) {
  const candidateTokens = candidate.split(' ').filter(Boolean);
  const candidatePadded = ` ${candidate} `;
  let bestFood = null;
  let bestScore = 0;
  let bestLength = 0;

  for (const food of foods) {
    const foodTokens = food.split(' ').filter(Boolean);
    const intersection = foodTokens.filter((token) => candidateTokens.includes(token)).length;
    const union = new Set([...candidateTokens, ...foodTokens]).size;
    const jaccard = union === 0 ? 0 : intersection / union;
    const contains = candidatePadded.includes(` ${food} `);
    const score = Math.min(1, (contains ? 0.5 : 0) + jaccard);

    if (score > bestScore || (score > 0 && score === bestScore && foodTokens.length > bestLength)) {
      bestScore = score;
      bestFood = food;
      bestLength = foodTokens.length;
    }
  }

  return {
    food: bestFood,
    score: Number(bestScore.toFixed(3))
  };
}

function addCandidate(map, candidate, source, options = {}) {
  if (!candidate) return;
  let entry = map.get(candidate);

  if (!entry) {
    entry = {
      candidate,
      display: options.display || candidate,
      count: 0,
      sources: new Set(),
      examples: [],
      tkpiCategory: null
    };
    map.set(candidate, entry);
  }

  entry.sources.add(source);
  if (source === 'recipe') entry.count += 1;
  if (options.display && source === 'tkpi') entry.display = options.display;
  if (options.category && source === 'tkpi') entry.tkpiCategory = options.category;
  if (options.example && entry.examples.length < 3 && !entry.examples.includes(options.example)) {
    entry.examples.push(options.example);
  }
}

function addTkpiRows(map, rows) {
  for (const row of rows) {
    const name = String(row.name || '').trim();
    if (!name) continue;
    const candidate = normalizeTerm(name);
    if (!candidate) continue;
    addCandidate(map, candidate, 'tkpi', { display: name, category: row.category || null });
  }
}

function countStatuses(rows) {
  const counts = { blocked: 0, unknown: 0, food: 0, empty: 0 };
  for (const row of rows) counts[row.status] = (counts[row.status] || 0) + 1;
  return counts;
}

function csvCell(value) {
  const text = String(value ?? '');
  if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

function writeCsv(file, rows, columns) {
  const lines = [columns.join(',')];
  for (const row of rows) {
    lines.push(columns.map((column) => csvCell(row[column])).join(','));
  }
  fs.writeFileSync(file, `${lines.join('\n')}\n`, 'utf8');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    return;
  }

  const lexicon = loadLexicon();
  const classifier = createClassifier(lexicon);
  const foods = lexicon.foods.map(normalizeTerm);
  const candidates = new Map();

  let recipeRows = 0;
  let ingredientLines = 0;

  if (!args.noRecipes) {
    let rows;
    if (args.recipes) {
      rows = loadLocalRows(args.recipes).slice(args.offset, args.offset + args.limit);
      console.log(`Resep lokal: ${args.recipes} (${rows.length} baris)`);
    } else {
      console.log(`Mengambil ${args.limit} baris dari ${args.dataset} (${args.config}/${args.split})...`);
      rows = await fetchHfRows(args);
      console.log(`Resep HF: ${rows.length} baris`);
    }

    recipeRows = rows.length;

    for (const row of rows) {
      const lines = extractIngredientLines(row);
      ingredientLines += lines.length;

      for (const line of lines) {
        for (const candidate of cleanCandidate(line)) {
          addCandidate(candidates, candidate, 'recipe', { example: line.trim() });
        }
      }
    }
  }

  let tkpiRows = [];
  if (!args.noTkpi) {
    if (args.tkpi) {
      tkpiRows = loadLocalRows(args.tkpi);
      console.log(`TKPI lokal: ${args.tkpi} (${tkpiRows.length} baris)`);
    } else {
      console.log('Mengambil TKPI...');
      tkpiRows = await fetchJson(TKPI_URL);
      console.log(`TKPI: ${tkpiRows.length} baris`);
    }
    addTkpiRows(candidates, tkpiRows);
  }

  const statusRank = { blocked: 1, unknown: 2, food: 3, empty: 4 };
  const allRows = [...candidates.values()]
    .map((entry) => {
      const nearest = nearestFood(entry.candidate, foods);
      return {
        candidate: entry.candidate,
        display: entry.display,
        canonical: canonicalize(entry.candidate, lexicon),
        count: entry.count,
        status: classifier(entry.candidate),
        sources: [...entry.sources].join(','),
        nearest_food: nearest.food || '',
        nearest_score: nearest.score,
        tkpi_category: entry.tkpiCategory || '',
        examples: entry.examples.join(' | ')
      };
    })
    .sort((a, b) => (
      (statusRank[a.status] || 9) - (statusRank[b.status] || 9) ||
      b.count - a.count ||
      a.candidate.localeCompare(b.candidate)
    ));

  const recipeAll = allRows.filter((row) => row.sources.includes('recipe') && row.count >= args.minCount);
  const recipeOutput = args.gapsOnly
    ? recipeAll.filter((row) => row.status === 'unknown' || row.status === 'blocked')
    : recipeAll;
  const tkpiOutput = allRows.filter((row) => row.sources.includes('tkpi'));
  const byStatus = countStatuses(recipeAll);
  const tkpiByStatus = countStatuses(tkpiOutput);

  const summary = {
    generatedAt: new Date().toISOString(),
    args,
    recipeRows,
    ingredientLines,
    uniqueCandidates: recipeAll.length,
    outputCandidates: recipeOutput.length,
    byStatus,
    tkpiRows: tkpiRows.length,
    tkpiByStatus,
    topUnknown: recipeAll.filter((row) => row.status === 'unknown').slice(0, 10).map((row) => ({
      candidate: row.candidate,
      count: row.count,
      nearestFood: row.nearest_food
    })),
    topBlocked: recipeAll.filter((row) => row.status === 'blocked').slice(0, 10).map((row) => ({
      candidate: row.candidate,
      count: row.count,
      nearestFood: row.nearest_food
    }))
  };

  fs.mkdirSync(args.out, { recursive: true });
  writeCsv(path.join(args.out, 'candidates.csv'), recipeOutput, [
    'candidate', 'display', 'canonical', 'count', 'status', 'sources',
    'nearest_food', 'nearest_score', 'tkpi_category', 'examples'
  ]);
  writeCsv(path.join(args.out, 'tkpi.csv'), tkpiOutput, [
    'candidate', 'display', 'canonical', 'status', 'nearest_food', 'nearest_score', 'tkpi_category'
  ]);
  fs.writeFileSync(path.join(args.out, 'candidates.json'), JSON.stringify(recipeOutput, null, 2), 'utf8');
  fs.writeFileSync(path.join(args.out, 'summary.json'), JSON.stringify(summary, null, 2), 'utf8');

  console.log('');
  console.log(`Kandidat resep unik: ${recipeAll.length}`);
  if (args.gapsOnly) console.log(`Kandidat ditulis: ${recipeOutput.length} (unknown + blocked)`);
  console.log(`Status resep: unknown ${byStatus.unknown}, blocked ${byStatus.blocked}, food ${byStatus.food}`);
  console.log(`Status TKPI: unknown ${tkpiByStatus.unknown}, blocked ${tkpiByStatus.blocked}, food ${tkpiByStatus.food}`);
  console.log(`Output: ${path.join(args.out, 'candidates.csv')}`);
  console.log(`Output: ${path.join(args.out, 'tkpi.csv')}`);
  console.log(`Ringkasan: ${path.join(args.out, 'summary.json')}`);

  if (summary.topUnknown.length > 0) {
    console.log('\nUnknown terbanyak:');
    for (const row of summary.topUnknown) {
      console.log(`- ${row.candidate} (${row.count})${row.nearestFood ? ` -> ${row.nearestFood}` : ''}`);
    }
  }

  if (summary.topBlocked.length > 0) {
    console.log('\nBlocked terbanyak:');
    for (const row of summary.topBlocked) {
      console.log(`- ${row.candidate} (${row.count})${row.nearestFood ? ` -> ${row.nearestFood}` : ''}`);
    }
  }
}

main().catch((error) => {
  console.error(`Gagal: ${error.message}`);
  process.exitCode = 1;
});
