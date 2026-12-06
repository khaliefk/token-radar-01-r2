[![make.fun](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/khaliefk/token-radar-01-r2/rank.svg)](https://make.fun/bounty/token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/khaliefk/token-radar-01-r2/reward.svg)](https://make.fun/bounty/token-radar-01)

# Token Radar — pre-token protocols ranked by implied value

A token launch radar: it reads a sealed snapshot of DefiLlama's protocol index
(758 protocols, fetched 2026-11-14), accounts for every protocol in it, and
ranks the pre-token ones by what a token launch would be worth if their record
stayed as it is. Each ranked protocol carries a point value, a low-high band
and an eight-step farm plan with costs and times.

## The accounting

Every protocol lands in exactly one set:

- **198 ranked**: 40 watchlist protocols (the house list, at or above the
  $50M floor with no token on record), 138 early protocols below the floor
  that pass the same visible heuristics, and 20 adjacent protocols at or
  above the floor that pass every visible heuristic and sit off the house
  list only on DefiLlama's parent-protocol record, which the snapshot does
  not carry. Adjacent rows are flagged wherever they appear.
- **416 live**: protocols that record a token, shown at market cap and never
  ranked. 128 of them carry a market cap and a category; those priced
  protocols are what the category multiples and the backtest run on.
- **144 set aside**: protocols that record no token but are wrapped, staked,
  bridged, versioned or exchange products of tokens that already trade, each
  listed with the watchlist rule's reason. Ranking them as launches would
  double-count those tokens.

## The model (radar-3)

```
multiple  = clamp(exp((n * ln(catGeo) + 5 * ln(globalGeo)) / (n + 5)), 0.05, 1.5)
implied   = round( tvl_usd x multiple
  x (1 + clamp(change_7d, -60, 120) / 100 * 0.5)
  x (0.6 + min(age_days, 1095) / 1095 * 0.4) )
```

- **Category multiple.** `catGeo` is the geometric mean of market-cap-to-TVL
  over the category's priced live protocols, `globalGeo` the same over all
  128 priced protocols. Log-space shrinkage with K = 5 pulls a thin category
  toward the global rate, so one live protocol cannot set a multiple alone.
  A category with no priced live protocol uses the global geometric mean
  itself: the fallback is the snapshot's rate, not a constant.
- **The band.** The same shrinkage on the category's p10 and p90 ratios
  gives low and high multiples; each row carries its low-high value beside
  the point value.
- **Growth.** The seven-day TVL change, clamped to `[-60, 120]` per cent,
  weighted by 0.5. An unreported change counts as flat and is flagged.
- **Maturity.** Days since first listing: 0.6 rising to 1.0 at three years.
  An unlisted age uses 365 days and is flagged.

`lib/model.ts` backtests the formula leave-one-out on the 128 priced live
protocols, and the dashboard recomputes that backtest in the page and shows
radar-3 next to radar-2 (category median, clamped, flat 0.25 fallback) on
the same figures: rank correlation, median error, mean log error and band
coverage. The dashboard also carries a model sandbox: move the shrinkage,
the growth weight or the maturity range and the board re-ranks, each row
showing its sandbox rank beside its board rank.

No protocol name is special-cased. One classification and one scoring
function handle every row, and the detail view recomputes each value in the
page and says whether it agrees. Implied value is a model, not a promise:
it says what a token would be worth if the protocol's record stayed as it
is, never whether or when a token is issued, and a protocol that records no
token may still have one its record does not carry.

## Farm plans

Each ranked row carries eight steps derived from the protocol's own record
(category, chains, TVL, seven-day move, age): a wallet and gas setup priced
by its first chain's cost tier, a main action with capital from its TVL tier
(staged down when its TVL fell more than 15% in the week), a second-chain or
second-position step, a weekly action, a hold duration, a weekly risk check
against the snapshot TVL, a claim-safety check, and a log-and-unwind step.
Each step states what it costs and how long it takes, and the plan's
estimated all-in outlay is summed from its own figures.

## Run it

Node 22, standard library only, no network, nothing to install:

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../token-radar-01-kit/input/snapshot.json
```

That writes `out/board.json` (198 rows), `out/data.js` (the dashboard's
data), `out/dashboard/` (the static page: `index.html`, `app.css`, `app.js`),
`out/screenshots/` (board, detail, filtered), and `out/dossier.json`
(the judge's dossier, built by `vendor/makefun-board.ts`).

## Layout

- `main.ts` — the entry point: reads the snapshot, writes the outputs.
- `lib/model.ts` — classification, the model, the backtest, the board
  builder, and the farm-plan generator.
- `dashboard/` — the static page, no network: tiered sortable/filterable
  board with log-scaled value bars and bands, live and set-aside sets,
  per-protocol detail drawer with peers and farm totals, TVL-versus-value
  scatter, category multiples chart, backtest table and model sandbox.
- `vendor/makefun-board.ts` — make.fun's dossier library (vendored).
- `screenshots/` — the three screenshots of the dashboard, 1440x900.

## License

MIT. See `LICENSE`.
