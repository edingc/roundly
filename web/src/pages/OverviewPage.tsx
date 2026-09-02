/**
 * The landing screen: where the game is, at a glance.
 *
 * Everything here is computed server-side from completed rounds and nothing is
 * stored, so correcting a scorecard moves these numbers with it. The window
 * selector changes the question rather than the presentation - "the last five"
 * and "all time" are different figures, not the same one zoomed.
 */
import { useCallback, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ApiError, api } from '../lib/api'
import {
  formatPercent,
  formatPlayedOn,
  formatRoundLabel,
  formatToPar,
  tallyRate,
} from '../lib/rounds'
import type { Overview, Scoring, Tally } from '../types'
import { BarCompare, ChartCard, SERIES_COLORS } from '../components/charts'
import { Alert, EmptyState, HelpButton, PageSpinner, PlusIcon } from '../components/ui'

/** The windows the server offers. 0 means every round. */
const WINDOWS = [
  { value: 5, label: 'Last 5' },
  { value: 10, label: 'Last 10' },
  { value: 20, label: 'Last 20' },
  { value: 50, label: 'Last 50' },
  { value: 0, label: 'All time' },
]

function oneDecimal(v: number | null): string {
  return v === null ? '—' : v.toFixed(1)
}

export default function OverviewPage() {
  const [window, setWindow] = useState(20)
  const [overview, setOverview] = useState<Overview | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async (rounds: number) => {
    setError(null)
    try {
      setOverview(await api.overview(rounds))
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load your stats.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load(window)
  }, [load, window])

  if (loading) return <PageSpinner label="Loading your stats" />
  if (error && !overview) return <Alert>{error}</Alert>

  if (!overview || overview.rounds_counted === 0) {
    return (
      <div className="space-y-6">
        <h1 className="text-2xl font-bold tracking-tight">Overview</h1>
        <EmptyState
          title="No finished rounds yet"
          description="Play or enter a round and this fills in: scoring, greens, fairways, putting, and a handicap once there are three cards to compute one from."
          action={
            <Link to="/rounds/new" className="btn-primary">
              <PlusIcon className="size-5" />
              New round
            </Link>
          }
        />
      </div>
    )
  }

  // One row per round, shaped for the charts. Null rather than zero wherever a
  // round did not record something: Recharts skips a null point, and plotting a
  // missing fairway percentage as 0% would draw a cliff that never happened.
  const chartData = overview.series.map((p) => ({
    date: formatPlayedOn(p.played_on),
    // The axis has only room for the date. Which course, and which nine of it,
    // ride along on the row and surface in the tooltip.
    caption: formatRoundLabel(p.course_name, p.holes, p.nine),
    toPar: p.to_par,
    strokes: p.strokes,
    putts: p.putts,
    gir: tallyRate(p.greens_in_regulation),
    fir: tallyRate(p.fairways),
    differential: p.differential,
    eagles: p.scores.eagle_or_better,
    birdies: p.scores.birdies,
    pars: p.scores.pars,
    bogeys: p.scores.bogeys,
    doubles: p.scores.double_or_worse,
  }))
  const hasDifferentials = chartData.some((p) => p.differential !== null)

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Overview</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {overview.rounds_counted} finished {overview.rounds_counted === 1 ? 'round' : 'rounds'}
            {overview.window > 0 && overview.rounds_counted >= overview.window
              ? ` · most recent ${overview.window}`
              : ''}
          </p>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <span className="text-slate-600 dark:text-slate-400">Showing</span>
          <select
            className="input !min-h-0 !w-auto !py-2"
            value={window}
            onChange={(e) => setWindow(Number(e.target.value))}
            aria-label="How many rounds to include"
          >
            {WINDOWS.map((w) => (
              <option key={w.value} value={w.value}>
                {w.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {error && <Alert>{error}</Alert>}

      {/* Two headline cards, each holding a pair rather than a single figure.
          Neither pair collapses into one number: an index and an anti-cap say
          different things about the same swing, and a nine and an eighteen are
          not the same round. */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <HandicapCard overview={overview} />
        <ScoringCard overview={overview} />
      </section>

      <section className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <StatTile
          label="Greens in Regulation"
          value={formatPercent(overview.greens_in_regulation)}
          tally={overview.greens_in_regulation}
          help={
            <>
              <p>
                A green hit in regulation is one you reached with two strokes to spare for par:
                the first shot on a par 3, the second on a par 4, the third on a par 5.
              </p>
            </>
          }
        />
        <StatTile
          label="Fairways"
          value={formatPercent(overview.fairways)}
          tally={overview.fairways}
          help={
            <>
              <p>
                How often the tee shot finished in the fairway, counted over par 4s and 5s only.
              </p>
              <p>Holes where you did not record where the tee shot went are left out.</p>
            </>
          }
        />
        <PuttsTile overview={overview} />
        <StatTile
          label="Scrambling"
          value={formatPercent(overview.scrambles)}
          tally={overview.scrambles}
          help={
            <p>
              Of the holes where you missed the green in regulation, how often you still made par
              or better.
            </p>
          }
        />
        <StatTile
          label="Sand Saves"
          value={formatPercent(overview.sand_saves)}
          tally={overview.sand_saves}
          help={
            <p>
              Of the holes where you marked a greenside bunker, how often you made par or better.
              Fairway bunkers are not counted.
            </p>
          }
        />
        <StatTile
          label="Penalties / round"
          value={oneDecimal(overview.average_penalties)}
          help={
            <p>
              Penalty strokes divided by rounds in the window — every stroke added for a lost
              ball, water, or an unplayable lie. Each one is a shot that cost nothing to swing at,
              which makes this the cheapest number on the page to move.
            </p>
          }
        />
      </section>

      <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Bars rather than a line, throughout. A round is a discrete event -
            you played an 84 and then an 89 - and a line between them draws a
            path through scores that were never shot. */}
        <ChartCard
          title="Score to Par"
          help={
            <>
              <p>
                Your score against par.
              </p>
            </>
          }
          empty={chartData.length === 0}
        >
          <BarCompare
            data={chartData}
            xKey="date"
            tooltipCaption={(d) => d.caption}
            reference={{ value: 0, label: 'E' }}
            // Bars leave the zero line in the direction the score went, and the
            // colour says which without reading the axis.
            barColor={(v) => (v <= 0 ? SERIES_COLORS[0] : 'var(--chart-series-3)')}
            series={[{ key: 'toPar', label: 'To par', format: (v) => formatToPar(Math.round(v)) }]}
          />
        </ChartCard>

        <ChartCard
          title="Hole Result"
          help={
            <>
              <p>
                The outcome of each hole of your round.
              </p>
            </>
          }
          empty={chartData.length === 0}
        >
          {/* The one chart here that is honestly stacked: these five partition
              the holes, so the bar height is the round. Stacking greens against
              fairways would total two percentages of different denominators,
              which is a number about nothing. */}
          <BarCompare
            data={chartData}
            xKey="date"
            tooltipCaption={(d) => d.caption}
            stacked
            series={[
              { key: 'eagles', label: 'Eagle+', color: 'var(--chart-series-4)' },
              { key: 'birdies', label: 'Birdie', color: 'var(--chart-series-1)' },
              { key: 'pars', label: 'Par', color: 'var(--chart-series-2)' },
              { key: 'bogeys', label: 'Bogey', color: 'var(--chart-series-3)' },
              { key: 'doubles', label: 'Double+', color: 'var(--color-red-500)' },
            ]}
          />
        </ChartCard>

        <ChartCard
          title="Fairways and Greens Hit"
          help={
            <>
              <p>
                Expressed as a percentage of the holes counted per round. Fairways
                count par 4s and 5s only.
              </p>
            </>
          }
          empty={chartData.length === 0}
        >
          {/* Grouped, not stacked: two percentages of different denominators do
              not add up to anything. Side by side answers the question that is
              actually being asked - which one is carrying the other. */}
          <BarCompare
            data={chartData}
            xKey="date"
            tooltipCaption={(d) => d.caption}
            yDomain={[0, 100]}
            series={[
              { key: 'gir', label: 'Greens', format: (v) => `${Math.round(v)}%` },
              { key: 'fir', label: 'Fairways', format: (v) => `${Math.round(v)}%` },
            ]}
          />
        </ChartCard>

        <ChartCard
          title="Score Differential"
          help={
            <>
              <p>
                Your score measured against the course's rating and slope. 
                Each differential contributes to your handicap. Lower is better.
              </p>
              <p>
                Only rounds on a course with a published rating and slope appear here.
              </p>
            </>
          }
          empty={!hasDifferentials}
          emptyMessage="Needs complete rounds on courses with a published rating and slope."
        >
          <BarCompare
            data={chartData}
            xKey="date"
            tooltipCaption={(d) => d.caption}
            series={[{ key: 'differential', label: 'Differential', format: (v) => v.toFixed(1) }]}
          />
        </ChartCard>

        <ChartCard
          title="Putts"
          help={
            <p>
              Total putts per round. Lower is better, but only in the context of greens hit.
            </p>
          }
          empty={chartData.length === 0}
          className="lg:col-span-2"
        >
          <BarCompare
            data={chartData}
            xKey="date"
            tooltipCaption={(d) => d.caption}
            series={[{ key: 'putts', label: 'Putts', format: (v) => String(Math.round(v)) }]}
          />
        </ChartCard>
      </section>
    </div>
  )
}

function HandicapCard({ overview }: { overview: Overview }) {
  const h = overview.handicap

  if (!h || h.index === null) {
    return (
      <div className="card space-y-1 p-5">
        <CardLabel label="Handicap" help={<HandicapHelp />} />
        <p className="text-4xl font-bold text-slate-300 tabular-nums dark:text-slate-600">—</p>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          {h && h.differentials_available > 0
            ? `${h.differentials_available} of the 3 rounds needed.`
            : 'Needs three complete rounds on a course with a published rating and slope.'}
        </p>
      </div>
    )
  }

  return (
    <div className="card space-y-3 p-5">
      <div className="flex items-baseline gap-6">
        <div>
          <CardLabel label="Handicap" help={<HandicapHelp />} />
          <p className="text-4xl font-bold tabular-nums">{h.index.toFixed(1)}</p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            best {h.index_using} of {h.differentials_available}
          </p>
        </div>
        <div>
          <p className="text-xs tracking-wide text-slate-500 uppercase dark:text-slate-400">
            Anti-cap
          </p>
          <p className="text-4xl font-bold tabular-nums">
            {h.anti_cap === null ? '—' : h.anti_cap.toFixed(1)}
          </p>
          {h.anti_cap !== null && (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              worst {h.anti_cap_using} of {h.differentials_available}
            </p>
          )}
        </div>
      </div>
    </div>
  )
}

/**
 * The scoring card: an eighteen-hole average and a nine-hole one, side by side.
 *
 * Kept apart rather than combined, because the two do not average into anything
 * - a nine and an eighteen share a name and nothing else, and a summer of nines
 * would otherwise read as a player who suddenly got good. Eighteen leads,
 * because that is what "scoring average" means when nobody says which.
 */
function ScoringCard({ overview }: { overview: Overview }) {
  return (
    <div className="card space-y-3 p-5">
      <CardLabel
        label="Scoring Average"
        help={
          <>
            <p>
              Every stroke of every complete card in the window, divided by how many there were —
              counted separately for eighteens and nines. Averaging the two together produces a
              number that describes neither, and a stretch of nines would pull it down without
              your game changing.
            </p>
            <p>
              Complete cards only. A round with holes left blank is not a score, and is left out
              of this entirely rather than counted short — which is why a length can count fewer
              rounds than the window holds.
            </p>
            <p>“Best” is the lowest score to par at that length, not the lowest raw score.</p>
          </>
        }
      />
      <div className="flex items-baseline gap-6">
        <ScoringFigure label="18 hole" scoring={overview.eighteen_hole} />
        <ScoringFigure label="9 hole" scoring={overview.nine_hole} />
      </div>
    </div>
  )
}

/**
 * Putts, split by card length for the same reason scoring is: eighteen greens
 * give you roughly twice the putts of nine, so one combined figure would track
 * how often you went out for nine rather than how you putted.
 */
function PuttsTile({ overview }: { overview: Overview }) {
  return (
    <div className="card p-4">
      <CardLabel
        label="Putts / round"
        help={
          <>
            <p>
              Total putts divided by the number of rounds, counted separately for eighteens and
              nines. Averaged together the two say very little: eighteen holes give you roughly
              twice the putts of nine, so the combined figure moves with which length you happened
              to play.
            </p>
            <p>
              Complete cards only, the same rounds the scoring averages use. Half a round of putts
              is not a round's worth of putting.
            </p>
            <p>Read it against greens in regulation — greens you miss are greens you chip onto.</p>
          </>
        }
      />
      <div className="flex items-baseline gap-4">
        <PuttsFigure label="18 hole" scoring={overview.eighteen_hole} />
        <PuttsFigure label="9 hole" scoring={overview.nine_hole} />
      </div>
    </div>
  )
}

/**
 * One length's putting. No round count underneath: it is the same denominator
 * the scoring card above already spells out.
 */
function PuttsFigure({ label, scoring }: { label: string; scoring: Scoring }) {
  return (
    <div>
      <p className="text-xs tracking-wide text-slate-500 uppercase dark:text-slate-400">{label}</p>
      {scoring.rounds === 0 ? (
        <p className="text-2xl font-semibold text-slate-300 tabular-nums dark:text-slate-600">—</p>
      ) : (
        <p className="text-2xl font-semibold tabular-nums">{oneDecimal(scoring.average_putts)}</p>
      )}
    </div>
  )
}

/**
 * One length's figure. The round count rides underneath because this card's
 * denominator is not the window's: only complete cards of this length are in it.
 */
function ScoringFigure({ label, scoring }: { label: string; scoring: Scoring }) {
  return (
    <div>
      <p className="text-xs tracking-wide text-slate-500 uppercase dark:text-slate-400">{label}</p>
      {scoring.rounds === 0 ? (
        <>
          <p className="text-4xl font-bold text-slate-300 tabular-nums dark:text-slate-600">—</p>
          <p className="text-xs text-slate-500 dark:text-slate-400">None in this window.</p>
        </>
      ) : (
        <>
          <p className="text-4xl font-bold tabular-nums">{oneDecimal(scoring.average_score)}</p>
          {scoring.average_to_par !== null && (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {scoring.average_to_par > 0 ? '+' : ''}
              {scoring.average_to_par.toFixed(1)} to par
            </p>
          )}
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {scoring.rounds} {scoring.rounds === 1 ? 'round' : 'rounds'}
            {scoring.best_to_par !== null && <> · best {formatToPar(scoring.best_to_par)}</>}
          </p>
        </>
      )}
    </div>
  )
}

/**
 * Both caveats this card used to print under itself. Neither changes how the
 * number is read, and both matter exactly once - the first time somebody asks
 * why it does not match the app their club uses.
 */
function HandicapHelp() {
  return (
    <>
      <p>
        Each rated round produces a score differential — how far the round stood from the course's
        difficulty, so a 90 on a hard course can beat an 85 on an easy one. Your index is the
        average of the best of them, and the anti-cap the average of the worst: the gap between
        the two is your consistency.
      </p>
      {/* This card is the one thing on the screen the window selector does not
          move, so it says so. An index is defined over the last twenty rated
          rounds, not over whatever span is being looked at. */}
      <p>
        Read from your most recent rated rounds — up to twenty — whatever window the rest of this
        page is showing. Rounds on a course with no rating and slope cannot produce a
        differential, and are skipped rather than counted.
      </p>
      {/* Said plainly rather than buried: these are computed from gross scores,
          not the net-double-bogey-adjusted ones a governing body would use. */}
      <p>
        Unofficial. Computed from your gross scores rather than the adjusted ones the World
        Handicap System uses, so both read a little high — the trend is honest, the number is not
        postable.
      </p>
    </>
  )
}

/**
 * The small-caps heading every figure on this page wears, with its "?" sitting
 * on the same line rather than beneath the number - the explanation belongs to
 * the name of the stat, not to this particular reading of it.
 */
function CardLabel({ label, help }: { label: string; help?: ReactNode }) {
  return (
    <div className="flex items-center gap-1.5">
      <p className="text-xs tracking-wide text-slate-500 uppercase dark:text-slate-400">{label}</p>
      {help && <HelpButton title={label}>{help}</HelpButton>}
    </div>
  )
}

function StatTile({
  label,
  value,
  tally,
  help,
}: {
  label: string
  value: string
  tally?: Tally
  help?: ReactNode
}) {
  return (
    <div className="card p-4">
      <CardLabel label={label} help={help} />
      <p className="text-2xl font-semibold tabular-nums">{value}</p>
      {tally && tally.attempted > 0 && (
        <p className="text-xs text-slate-500 dark:text-slate-400">
          {tally.made} of {tally.attempted}
        </p>
      )}
    </div>
  )
}
