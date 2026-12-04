#!/usr/bin/env node

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const prompts = require('./prompts');
const { loadLexicon, createClassifier, canonicalize } = require('./lib/lexicon');
const { evaluateImage, aggregate, expectedNames, toExpectedEntries, formatPercent } = require('./lib/metrics');
const { generateContent, extractText, parseJsonText, MissingKeyError, AuthError } = require('./lib/gemini');
const {
  generateInferHub,
  extractInferHubText,
  normalizeUsage,
  MissingInferHubKeyError,
  InferHubAuthError
} = require('./lib/inferhub');

const EVAL_DIR = __dirname;

function parseArgs(argv) {
  const args = {
    groundTruth: path.join(EVAL_DIR, 'ground-truth.json'),
    images: path.join(EVAL_DIR, 'images'),
    out: path.join(EVAL_DIR, 'results'),
    prompt: 'both',
    provider: 'gemini',
    model: null,
    maxDim: 1280,
    limit: null,
    timeoutMs: 120000,
    only: null,
    dryRun: false,
    verbose: false,
    help: false
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`${arg} butuh nilai`);
      i += 1;
      return argv[i];
    };

    switch (arg) {
      case '--ground-truth':
        args.groundTruth = path.resolve(next());
        break;
      case '--images':
        args.images = path.resolve(next());
        break;
      case '--out':
        args.out = path.resolve(next());
        break;
      case '--prompt':
        args.prompt = next();
        break;
      case '--provider':
        args.provider = next();
        break;
      case '--model':
        args.model = next();
        break;
      case '--max-dim':
        args.maxDim = Number(next());
        break;
      case '--limit':
        args.limit = Number(next());
        break;
      case '--timeout-ms':
        args.timeoutMs = Number(next());
        break;
      case '--only':
        args.only = next();
        break;
      case '--no-resize':
        args.maxDim = 0;
        break;
      case '--dry-run':
        args.dryRun = true;
        break;
      case '--verbose':
        args.verbose = true;
        break;
      case '--help':
      case '-h':
        args.help = true;
        break;
      default:
        throw new Error(`Argumen tidak dikenal: ${arg}`);
    }
  }

  if (!['v1', 'v2', 'both'].includes(args.prompt)) {
    throw new Error('--prompt harus v1, v2, atau both');
  }
  if (!['gemini', 'inferhub'].includes(args.provider)) {
    throw new Error('--provider harus gemini atau inferhub');
  }
  if (!Number.isFinite(args.maxDim) || args.maxDim < 0) {
    throw new Error('--max-dim harus angka >= 0');
  }
  if (args.limit !== null && (!Number.isInteger(args.limit) || args.limit < 1)) {
    throw new Error('--limit harus bilangan bulat >= 1');
  }
  if (!Number.isFinite(args.timeoutMs) || args.timeoutMs < 1000) {
    throw new Error('--timeout-ms harus angka >= 1000');
  }

  return args;
}

function printHelp() {
  console.log(`Rescooker AI: eval vision

Usage:
  GEMINI_API_KEY=... node eval/run.js [options]
  INFERHUB_API_KEY=... node eval/run.js --provider inferhub --model gemini-3.8-flash

Options:
  --provider gemini|inferhub  default: gemini
  --prompt v1|v2|both         default: both
  --model <name>              default: dari ground-truth, lalu gemini-3-flash-preview
  --max-dim <px>              default: 1280 (0 = kirim file asli)
  --limit <n>                 proses n gambar pertama
  --timeout-ms <n>            timeout per request (default: 120000)
  --only <file,file>          proses hanya file tertentu
  --ground-truth <path>       default: eval/ground-truth.json
  --images <dir>              default: eval/images
  --out <dir>                 default: eval/results
  --dry-run                   validasi ground truth tanpa memanggil API
  --verbose                   simpan teks mentah model di hasil JSON
  --help
`);
}

function loadGroundTruth(file) {
  if (!fs.existsSync(file)) {
    throw new Error(`Ground truth tidak ditemukan: ${file}`);
  }
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(raw.images)) {
    throw new Error('ground-truth: properti "images" harus array');
  }
  return raw;
}

function resolveImagePath(imagesDir, file) {
  return path.isAbsolute(file) ? file : path.join(imagesDir, file);
}

function validateEntries(entries, imagesDir) {
  if (!fs.existsSync(imagesDir)) {
    throw new Error(`Folder gambar tidak ditemukan: ${imagesDir}`);
  }

  const seen = new Set();
  for (const entry of entries) {
    if (!entry || typeof entry.file !== 'string' || !entry.file.trim()) {
      throw new Error('Setiap entri ground truth harus punya "file"');
    }
    if (seen.has(entry.file)) {
      throw new Error(`File duplikat di ground truth: ${entry.file}`);
    }
    seen.add(entry.file);

    const absolute = resolveImagePath(imagesDir, entry.file);
    if (!fs.existsSync(absolute)) {
      throw new Error(`File gambar tidak ditemukan: ${absolute}`);
    }
    if (entry.expected !== undefined && !Array.isArray(entry.expected)) {
      throw new Error(`${entry.file}: "expected" harus array`);
    }
    toExpectedEntries(entry.expected);
    if (entry.nonFood && Array.isArray(entry.expected) && entry.expected.length > 0) {
      console.warn(`[warn] ${entry.file}: nonFood=true tetapi expected tidak kosong`);
    }
  }

  const listed = new Set(entries.map((entry) => entry.file));
  const files = fs.readdirSync(imagesDir)
    .filter((file) => !file.startsWith('.') && !file.toLowerCase().endsWith('.md'))
    .filter((file) => fs.statSync(path.join(imagesDir, file)).isFile());
  const unlisted = files.filter((file) => !listed.has(file));
  if (unlisted.length > 0) {
    const preview = unlisted.slice(0, 5).join(', ');
    console.warn(`[warn] ${unlisted.length} file di ${imagesDir} tidak ada di ground truth: ${preview}${unlisted.length > 5 ? ', ...' : ''}`);
  }
}

let magickWarned = false;

function prepareImage(file, maxDim, tmpDir) {
  const ext = path.extname(file).toLowerCase();
  const mimeByExt = {
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.webp': 'image/webp'
  };

  let target = file;
  let mimeType = mimeByExt[ext] || null;

  if (maxDim > 0) {
    const hash = crypto.createHash('md5').update(file).digest('hex').slice(0, 8);
    const output = path.join(tmpDir, `${path.basename(file, ext)}-${hash}-${maxDim}.jpg`);
    try {
      execFileSync('magick', [
        file,
        '-auto-orient',
        '-background', 'white',
        '-alpha', 'remove',
        '-alpha', 'off',
        '-resize', `${maxDim}x${maxDim}>`,
        '-quality', '85',
        output
      ], { stdio: 'ignore' });
      target = output;
      mimeType = 'image/jpeg';
    } catch (error) {
      if (!magickWarned) {
        console.warn('[warn] ImageMagick tidak tersedia/gagal; memakai file asli.');
        magickWarned = true;
      }
      if (!mimeType) {
        throw new Error(`Format ${ext} butuh ImageMagick untuk dikonversi`);
      }
    }
  }

  if (!mimeType) {
    throw new Error(`Format ${ext} tidak didukung tanpa konversi (pakai --max-dim > 0)`);
  }

  const buffer = fs.readFileSync(target);
  return { base64: buffer.toString('base64'), mimeType, bytes: buffer.length };
}

async function callProvider({ provider, apiKey, model, prompt, schema, imageBase64, mimeType, timeoutMs }) {
  if (provider === 'inferhub') {
    const { json, latencyMs } = await generateInferHub({
      apiKey,
      model,
      prompt,
      schema,
      imageBase64,
      mimeType,
      timeoutMs
    });
    return {
      text: extractInferHubText(json),
      usage: normalizeUsage(json),
      latencyMs
    };
  }

  const { json, latencyMs } = await generateContent({
    apiKey,
    model,
    prompt,
    schema,
    imageBase64,
    mimeType
  });
  return {
    text: extractText(json),
    usage: {
      promptTokens: json?.usageMetadata?.promptTokenCount || 0,
      candidateTokens: json?.usageMetadata?.candidatesTokenCount || 0,
      totalTokens: json?.usageMetadata?.totalTokenCount || 0
    },
    latencyMs
  };
}

async function runOne({
  entry,
  image,
  version,
  promptDef,
  provider,
  apiKey,
  model,
  maxDim,
  timeoutMs,
  tmpDir,
  classifier,
  canonicalizeName,
  verbose
}) {
  const prepared = prepareImage(image, maxDim, tmpDir);
  const response = await callProvider({
    provider,
    apiKey,
    model,
    prompt: promptDef.prompt,
    schema: promptDef.schema,
    imageBase64: prepared.base64,
    mimeType: prepared.mimeType,
    timeoutMs
  });

  const text = response.text;
  const parsed = parseJsonText(text);
  const items = promptDef.parse(parsed);
  const evaluated = evaluateImage(entry, items, classifier, canonicalizeName);

  return {
    ...evaluated,
    promptVersion: version,
    latencyMs: response.latencyMs,
    totalTokens: response.usage.totalTokens,
    promptTokens: response.usage.promptTokens,
    candidateTokens: response.usage.candidateTokens,
    imageBytes: prepared.bytes,
    ...(verbose ? { rawText: text } : {})
  };
}

function failedResult(entry, version, error) {
  const expected = expectedNames(entry);
  return {
    file: entry.file,
    nonFood: Boolean(entry.nonFood),
    notes: entry.notes || '',
    expected,
    detected: [],
    blocked: [],
    unknown: [],
    verified: [],
    matched: [],
    missed: expected,
    extra: [],
    expectedCount: expected.length,
    matchedCount: 0,
    rawDetectedCount: 0,
    detectedCount: 0,
    recall: expected.length ? 0 : null,
    precision: null,
    rawPrecision: null,
    nonFoodFalsePositives: 0,
    postGuardNonFoodFP: 0,
    promptVersion: version,
    latencyMs: 0,
    totalTokens: 0,
    promptTokens: 0,
    candidateTokens: 0,
    imageBytes: 0,
    error: error.message
  };
}

function markdownCell(value) {
  return String(value ?? '').replace(/\|/g, '\\|');
}

function renderMarkdown(payload, versions) {
  const lines = [];
  lines.push('# Eval RESCOOKER AI');
  lines.push('');
  lines.push(`- Waktu: ${payload.runAt}`);
  lines.push(`- Provider: ${payload.provider}`);
  lines.push(`- Model: ${payload.model}`);
  lines.push(`- Max dim: ${payload.maxDim || 'asli'}`);
  lines.push(`- Ground truth: ${payload.groundTruth}`);
  lines.push('');
  lines.push('## Ringkasan');
  lines.push('');
  lines.push('| Prompt | Gambar | Recall | Precision | Raw precision | Blocked | Unknown | Non-food terdeteksi | Non-food lolos guard | Avg latency | Token | Error |');
  lines.push('|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const version of versions) {
    const summary = payload.prompts[version].summary;
    const nonFood = summary.nonFoodImages
      ? `${summary.nonFoodImagesWithRawDetection}/${summary.nonFoodImages}`
      : '-';
    const nonFoodAfterGuard = summary.nonFoodImages
      ? `${summary.nonFoodImagesWithPostGuardDetection}/${summary.nonFoodImages}`
      : '-';
    lines.push(`| ${version} | ${summary.images} | ${formatPercent(summary.recall)} | ${formatPercent(summary.precision)} | ${formatPercent(summary.rawPrecision)} | ${summary.blocked} | ${summary.unknown} | ${nonFood} | ${nonFoodAfterGuard} | ${Math.round(summary.avgLatencyMs)} ms | ${summary.totalTokens} | ${summary.errors} |`);
  }
  lines.push('');

  for (const version of versions) {
    lines.push(`## ${version}: ${payload.prompts[version].label}`);
    lines.push('');
    lines.push('| File | Expected | Matched | Detected | Blocked | Unknown | Latency | Error |');
    lines.push('|---|---|---|---|---|---|---|---|');
    for (const result of payload.prompts[version].images) {
      lines.push(`| ${markdownCell(result.file)} | ${result.expectedCount} | ${result.matchedCount} | ${result.detectedCount} | ${(result.blocked || []).length} | ${(result.unknown || []).length} | ${Math.round(result.latencyMs || 0)} ms | ${markdownCell(result.error || '-')} |`);
    }
    lines.push('');
  }

  return lines.join('\n');
}

function writeResults({ args, gt, results, summaries, versions }) {
  fs.mkdirSync(args.out, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const base = path.join(args.out, stamp);

  const payload = {
    runAt: new Date().toISOString(),
    provider: args.provider,
    model: args.model,
    maxDim: args.maxDim,
    groundTruth: path.basename(args.groundTruth),
    prompts: {}
  };

  for (const version of versions) {
    payload.prompts[version] = {
      label: prompts[version].label,
      summary: summaries[version],
      images: results[version]
    };
  }

  const jsonPath = `${base}.json`;
  const mdPath = `${base}.md`;
  fs.writeFileSync(jsonPath, JSON.stringify(payload, null, 2));
  fs.writeFileSync(mdPath, renderMarkdown(payload, versions));
  return { jsonPath, mdPath };
}

function printSummary(summaries, versions) {
  const rows = versions.map((version) => {
    const summary = summaries[version];
    return {
      prompt: version,
      images: summary.images,
      recall: formatPercent(summary.recall),
      precision: formatPercent(summary.precision),
      rawPrecision: formatPercent(summary.rawPrecision),
      blocked: summary.blocked,
      unknown: summary.unknown,
      nonFoodDetected: summary.nonFoodImages
        ? `${summary.nonFoodImagesWithRawDetection}/${summary.nonFoodImages}`
        : '-',
      nonFoodAfterGuard: summary.nonFoodImages
        ? `${summary.nonFoodImagesWithPostGuardDetection}/${summary.nonFoodImages}`
        : '-',
      avgLatency: `${Math.round(summary.avgLatencyMs)}ms`,
      tokens: summary.totalTokens,
      errors: summary.errors
    };
  });

  console.log('\nRingkasan:');
  console.table(rows);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    return;
  }

  const groundTruth = loadGroundTruth(args.groundTruth);
  if (args.provider === 'inferhub' && !args.model && (!groundTruth.model || groundTruth.model === 'gemini-3-flash-preview')) {
    console.warn('[warn] Set --model untuk InferHub, mis. --model gemini-3.8-flash.');
  }
  args.model = args.model || groundTruth.model || (args.provider === 'inferhub' ? 'gemini-3.8-flash' : 'gemini-3-flash-preview');

  const allEntries = groundTruth.images;
  let entries = allEntries.slice(0, args.limit || undefined);
  if (args.only) {
    const wanted = new Set(args.only.split(',').map((file) => file.trim()));
    entries = entries.filter((entry) => wanted.has(entry.file));
    const missing = [...wanted].filter((file) => !entries.some((entry) => entry.file === file));
    if (missing.length > 0) {
      throw new Error(`File tidak ada di ground truth: ${missing.join(', ')}`);
    }
  }
  validateEntries(allEntries, args.images);

  console.log(`Provider: ${args.provider}`);
  console.log(`Model: ${args.model}`);
  console.log(`Ground truth: ${args.groundTruth} (${entries.length} gambar)`);
  console.log(`Prompt: ${args.prompt}`);
  console.log(`Max dim: ${args.maxDim || 'asli'}`);

  if (entries.length === 0) {
    console.log('\nGround truth masih kosong. Tambahkan foto dan expected, lalu jalankan lagi.');
    return;
  }

  if (args.dryRun) {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rescooker-eval-dry-'));
    try {
      for (const entry of entries) {
        const image = resolveImagePath(args.images, entry.file);
        const prepared = prepareImage(image, args.maxDim, tmpDir);
        console.log(`[dry] ${entry.file}: ${prepared.mimeType}, ${Math.round(prepared.bytes / 1024)} KB`);
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
    console.log('\nDry run OK. Tidak ada request ke provider.');
    return;
  }

  const apiKey = args.provider === 'inferhub'
    ? (process.env.INFERHUB_API_KEY || '')
    : (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '');
  if (!apiKey) {
    if (args.provider === 'inferhub') {
      throw new MissingInferHubKeyError('Set INFERHUB_API_KEY=... lalu jalankan lagi.');
    }
    throw new MissingKeyError('Set GEMINI_API_KEY=... lalu jalankan lagi.');
  }

  const lexicon = loadLexicon();
  const classifier = createClassifier(lexicon);
  const canonicalizeName = (name) => canonicalize(name, lexicon);
  const versions = args.prompt === 'both' ? ['v1', 'v2'] : [args.prompt];
  const results = Object.fromEntries(versions.map((version) => [version, []]));
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rescooker-eval-'));

  try {
    for (const entry of entries) {
      const image = resolveImagePath(args.images, entry.file);
      for (const version of versions) {
        try {
          const result = await runOne({
            entry,
            image,
            version,
            promptDef: prompts[version],
            provider: args.provider,
            apiKey,
            model: args.model,
            maxDim: args.maxDim,
            timeoutMs: args.timeoutMs,
            tmpDir,
            classifier,
            canonicalizeName,
            verbose: args.verbose
          });
          results[version].push(result);
          console.log(`[${version}] ${entry.file}: recall ${result.matchedCount}/${result.expectedCount}, detected ${result.detectedCount}, blocked ${result.blocked.length}, unknown ${result.unknown.length}, ${Math.round(result.latencyMs)}ms`);
        } catch (error) {
          if (error instanceof AuthError || error instanceof InferHubAuthError) throw error;
          results[version].push(failedResult(entry, version, error));
          console.error(`[${version}] ${entry.file}: ERROR ${error.message}`);
        }
      }
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  const summaries = Object.fromEntries(versions.map((version) => [version, aggregate(results[version])]));
  printSummary(summaries, versions);

  const files = writeResults({ args, gt: groundTruth, results, summaries, versions });
  console.log(`\nHasil JSON: ${files.jsonPath}`);
  console.log(`Ringkasan MD: ${files.mdPath}`);
}

main().catch((error) => {
  console.error(`\nGagal: ${error.message}`);
  if (error instanceof MissingKeyError) {
    console.error('Contoh: GEMINI_API_KEY=xxx node eval/run.js');
  }
  if (error instanceof MissingInferHubKeyError) {
    console.error('Contoh: INFERHUB_API_KEY=sk-airo-... node eval/run.js --provider inferhub --model gemini-3.8-flash');
  }
  process.exitCode = 1;
});
