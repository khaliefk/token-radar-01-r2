// Token Radar, model radar-3: every protocol in the snapshot accounted for, the pre-token ones ranked.
//
// The entry point reads the sealed snapshot (DefiLlama's protocol index, one fixed fetch), classifies
// all 758 protocols into ranked pre-token rows, live-token rows and set-aside rows (wrapped, staked,
// bridged, versioned and exchange products of tokens that already trade), and writes everything the
// gate reads: the ranked board (/output/board.json), the dashboard's data (/output/data.js), a copy
// of dashboard/ and screenshots/, and the judge's dossier (/output/dossier.json) via the vendored
// make.fun library.
//
// The model, in one line: implied value = TVL x a shrunk category multiple x growth x maturity, with
// a low-high band beside the point value. The multiple is the geometric mean of the category's live
// market-cap-to-TVL ratios, shrunk in log space toward the global geometric mean with K = 5 pseudo-
// observations, so a category priced by one live protocol cannot set the board's top rank on its own.
// Growth is the seven-day TVL change, clamped to [-60, 120] per cent and weighted by 0.5; maturity
// rises with the days since first listing, from 0.6 to 1.0 at three years. The band comes from the
// category's 10th and 90th ratio percentiles, shrunk the same way. lib/model.ts backtests the model
// leave-one-out on the snapshot's live protocols and the dashboard shows that backtest next to the
// previous model's, computed in the page from the same shipped figures.
//
// Runs on Node 22 with the standard library only, no network, no install. Outside the grader's
// container, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

/** The scorer's own caps (reference/gate.json): the text cap shapes the bytes, the rest refuse. */
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/** A fatal problem with the entry's own inputs: print it and stop with a non-zero exit. */
function fail(message: string): never {
  process.stderr.write(`token radar: ${message}\n`);
  process.exit(1);
}

/** --name <value> out of the arguments, or the fallback when the flag is absent. */
function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  fail(`no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input`);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const { board, radar } = buildRadar(snapshot);
const issue = boardIssue(board, snapshot);
if (issue !== null) fail(`the model wrote a board the gate refuses: ${issue}`);

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(out, 'data.js'), dataScript(radar));

/** Copy one directory's regular files into `to`, skipping names that start with a dot. */
function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3) {
  fail(`screenshots/ holds ${shots.length} image${shots.length === 1 ? '' : 's'}: hand in 3, the board, a detail view and a filtered view`);
}
for (const name of shots) {
  if (!IMAGE_NAME.test(name)) {
    fail(`screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters`);
  }
}

// The dossier is written last: the scorer rebuilds it from this /output and compares bytes.
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS, dashboard: { max_files: 400, max_bytes: 4_194_304 } }));

/** The run's report: the accounting, the backtest, the board's leaders, and where the outputs went. */
function summarize(): string {
  const c = radar.counts;
  const v3 = radar.validation.radar3;
  const v2 = radar.validation.radar2;
  const leaders = board.slice(0, 3).map((r) => `#${r.rank} ${r.slug} (${r.tier}) $${r.implied_value_usd.toLocaleString('en-US')}`).join(', ');
  return (
    `token radar: ${c.protocols} protocols accounted for: ${c.ranked} ranked (${c.watchlist} watchlist, ${c.early} early, ${c.adjacent} adjacent), ${c.live} live (${c.live_priced} priced), ${c.set_aside} set aside\n` +
    `token radar: backtest on ${v3.n} priced live protocols: radar-3 Spearman ${v3.spearman}, median error ${v3.median_ape}, band coverage ${v3.band_coverage}; radar-2 Spearman ${v2.spearman}, median error ${v2.median_ape}\n` +
    `token radar: leaders: ${leaders}\n` +
    `token radar: wrote ${join(out, 'board.json')}, ${join(out, 'data.js')}, ${join(out, 'dashboard')} (3 files), ${join(out, 'screenshots')} (${shots.length} images) and ${join(out, 'dossier.json')}\n`
  );
}

process.stdout.write(summarize());
