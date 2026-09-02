/**
 * A round laid out the way a paper card is: the holes run across, the numbers
 * you record run down, and each nine totals at its end.
 *
 * The score row is both the record and the entry. Its cells are inputs, and the
 * fill on one says how the hole went against par — a circle under, a square
 * over, nothing at all on a par, which is the notation a card already uses in
 * pencil. That is the whole reason for colouring it: eighteen numbers in a row
 * hide a round's shape, and eighteen circles and squares show it at a glance.
 *
 * Everything else a hole carries — the tee shot, the club, bunkers, penalties —
 * reads across its own row and is edited one hole at a time in the panel below.
 * A select does not fit in a forty pixel column, and pretending otherwise is
 * what made the old vertical table eleven columns wide.
 *
 * The totals here are column sums of what is on screen, so they follow an
 * unsaved edit rather than lagging a save behind. Nothing in this file is a
 * statistic: fairways, greens, scrambles and the rest stay the server's, in
 * RoundSummaryCard.
 */
import { Fragment, useMemo, useState, type ReactNode } from 'react'
import type { Club, Round, RoundHolePayload, TeeAccuracy } from '../types'
import {
  ACCURACY_LABELS,
  PENALTY_LABELS,
  PENALTY_TYPES,
  SCORE_OUTCOME_LABELS,
  formatToPar,
  scoreOutcome,
  targetLabel,
  type ScoreOutcome,
} from '../lib/rounds'
import { abbreviateClub } from '../lib/bag'
import { XIcon, cx } from './ui'

const ACCURACIES: TeeAccuracy[] = [
  'hit', 'left', 'far_left', 'right', 'far_right', 'long', 'short', 'mishit',
]

/**
 * How a score cell is drawn for each result.
 *
 * Colours follow the overview's scoring chart so a birdie is the same green in
 * both places, and the shape carries the same meaning without it: under par is
 * round, over par is square, and the two extremes take a second ring inside the
 * first — the double circle and double square a player already draws. That
 * redundancy is what keeps the card readable to anyone who cannot separate the
 * amber from the green.
 */
const OUTCOME_TONE: Record<ScoreOutcome, string> = {
  eagle:
    'rounded-full border-violet-500 bg-violet-500/20 text-violet-900 ring-2 ring-white ring-inset dark:border-violet-400 dark:bg-violet-400/25 dark:text-violet-50 dark:ring-slate-800',
  birdie:
    'rounded-full border-brand-600 bg-brand-500/20 text-brand-900 dark:border-brand-400 dark:bg-brand-400/25 dark:text-brand-50',
  par: 'rounded-md border-transparent bg-transparent text-slate-900 dark:text-slate-100',
  bogey:
    'rounded-sm border-amber-500 bg-amber-400/25 text-amber-900 dark:border-amber-400 dark:bg-amber-400/25 dark:text-amber-50',
  double:
    'rounded-sm border-red-600 bg-red-500/20 text-red-900 ring-2 ring-white ring-inset dark:border-red-400 dark:bg-red-400/25 dark:text-red-50',
}

/**
 * The empty cell, and the par cell, which are the two that draw no shape.
 *
 * Every tone below is complete — shape, border, fill and ink — because two
 * Tailwind utilities for the same property in one class list resolve by
 * stylesheet order rather than by the order they are written, so a base that
 * set `rounded-md` and a tone that set `rounded-full` would be a coin toss.
 */
const BLANK_TONE =
  'rounded-md border-transparent bg-transparent text-slate-900 hover:border-slate-300 dark:text-slate-100 dark:hover:border-slate-600'

/** The putts row: the same quiet box, in the ink of a number nobody scores by. */
const PUTT_TONE =
  'rounded-md border-transparent bg-transparent text-sm text-slate-600 hover:border-slate-300 dark:text-slate-300 dark:hover:border-slate-600'

/**
 * The card has two halves and they must not look alike: what the course printed
 * - hole, yardage, index, par - sits back on the page's own surface, and what
 * the player wrote sits forward on the card's, in darker ink and a size up.
 *
 * The bands are opaque colours rather than tints because the label column is
 * sticky, and anything translucent would show the holes sliding underneath it.
 */
const COURSE_BAND = 'bg-slate-50 dark:bg-slate-900'
const PLAY_BAND = 'bg-white dark:bg-slate-800'
const SELECTED_BAND = 'bg-accent-50 dark:bg-accent-950'
/** The Out, In and Total columns, which a paper card also sets apart. */
const TOTAL_BAND = 'bg-slate-50 dark:bg-slate-900/60'

/**
 * The card is ruled rather than shaded: a hairline between every cell, a heavy
 * rule where the course's half ends, down the labels, and around the totals.
 * Lines do the work a fill was doing before, and take none of the page's
 * lightness to do it.
 */
const GRID = 'border-slate-200 dark:border-slate-700'
const RULE = 'border-slate-300 dark:border-slate-600'

const COURSE_INK = 'text-slate-500 dark:text-slate-400'
const PLAY_INK = 'text-slate-900 dark:text-slate-100'

const OUTCOMES: ScoreOutcome[] = ['eagle', 'birdie', 'par', 'bogey', 'double']

/** One row of the card: what it is called, what a hole puts in it, and what its
 *  nine adds up to. */
interface RowSpec {
  key: string
  label: string
  /** Which half of the card the row belongs to. */
  kind: 'course' | 'play'
  cell: (row: RoundHolePayload) => ReactNode
  /** `whole` is true for the round's own column, false for a nine's. */
  aggregate?: (rows: RoundHolePayload[], whole: boolean) => ReactNode
}

const LABEL_CELL =
  'sticky left-0 z-10 border-r-2 whitespace-nowrap px-3 py-1 text-left text-xs font-semibold tracking-wide uppercase'
const HOLE_CELL = 'px-0.5 py-1 text-center'
const TOTAL_CELL = 'border-l-2 px-2 py-1 text-center text-sm font-semibold tabular-nums'

export function RoundScorecard({
  round,
  rows,
  clubs,
  onPatch,
}: {
  round: Round
  rows: RoundHolePayload[]
  clubs: Club[]
  onPatch: (holeNumber: number, changes: Partial<RoundHolePayload>) => void
}) {
  const [selected, setSelected] = useState<number | null>(null)

  // Par, yardage and stroke index are snapshots taken when the round started,
  // so they come off the round rather than out of the editable rows.
  const snapshots = useMemo(
    () => new Map(round.holes.map((h) => [h.hole_number, h])),
    [round.holes],
  )
  const clubsByID = useMemo(() => new Map(clubs.map((c) => [c.id, c])), [clubs])

  const parOf = (holeNumber: number) => snapshots.get(holeNumber)?.par ?? null

  // The front nine and the back, each with its own subtotal, and only the ones
  // the round actually visited: a back nine gets one block labelled In.
  const segments = useMemo(() => {
    const blocks = [
      { key: 'out', label: 'Out', rows: rows.filter((r) => r.hole_number <= 9) },
      { key: 'in', label: 'In', rows: rows.filter((r) => r.hole_number > 9) },
    ]
    return blocks.filter((b) => b.rows.length > 0)
  }, [rows])

  // A nine's subtotal is already the whole round; a second identical column
  // would say nothing.
  const showTotal = segments.length > 1

  const has = (test: (row: RoundHolePayload) => boolean) => rows.some(test)
  const specs: RowSpec[] = []

  if (round.holes.some((h) => h.yardage !== null)) {
    specs.push({
      key: 'yards',
      label: 'Yds',
      kind: 'course',
      cell: (r) => snapshots.get(r.hole_number)?.yardage ?? '—',
      aggregate: (rs) => sumOf(rs.map((r) => snapshots.get(r.hole_number)?.yardage ?? null)),
    })
  }

  if (round.holes.some((h) => h.stroke_index !== null)) {
    specs.push({
      key: 'index',
      label: 'Hcp',
      kind: 'course',
      cell: (r) => snapshots.get(r.hole_number)?.stroke_index ?? '—',
    })
  }

  specs.push({
    key: 'par',
    label: 'Par',
    kind: 'course',
    cell: (r) => parOf(r.hole_number) ?? '—',
    // Every hole's par, not just the played ones: this row is the course, and a
    // card prints its par before anyone tees off.
    aggregate: (rs) => sumOf(rs.map((r) => parOf(r.hole_number))),
  })

  specs.push({
    key: 'score',
    label: 'Score',
    kind: 'play',
    cell: (r) => (
      <ScoreInput
        holeNumber={r.hole_number}
        strokes={r.strokes}
        par={parOf(r.hole_number)}
        onChange={(v) => onPatch(r.hole_number, { strokes: v })}
      />
    ),
    aggregate: (rs, whole) => {
      const strokes = sumOf(rs.map((r) => r.strokes))
      if (strokes === '—' || !whole) return strokes
      return (
        <div className="leading-tight">
          <div>{strokes}</div>
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {formatToPar(toParOf(rs, parOf))}
          </div>
        </div>
      )
    },
  })

  specs.push({
    key: 'putts',
    label: 'Putts',
    kind: 'play',
    cell: (r) => (
      <CardInput
        label={`Putts for hole ${r.hole_number}`}
        value={r.putts}
        min={0}
        max={10}
        tone={PUTT_TONE}
        onChange={(v) => onPatch(r.hole_number, { putts: v })}
      />
    ),
    aggregate: (rs) => sumOf(rs.map((r) => r.putts)),
  })

  // The rows below are records, not entry: they appear once a hole carries the
  // thing, and the panel underneath is where one gets set.
  if (has((r) => r.tee_accuracy !== null)) {
    specs.push({
      key: 'tee',
      label: 'Tee',
      kind: 'play',
      cell: (r) => {
        const accuracy = r.tee_accuracy
        if (accuracy === null)
          return <HoleButton field="Tee shot" holeNumber={r.hole_number} onSelect={setSelected} />
        const label =
          accuracy === 'hit' ? targetLabel(parOf(r.hole_number)) : ACCURACY_LABELS[accuracy]
        return (
          <HoleButton
            field="Tee shot"
            holeNumber={r.hole_number}
            onSelect={setSelected}
            title={label}
            className={
              accuracy === 'hit'
                ? 'text-brand-500 dark:text-brand-400'
                : accuracy === 'mishit'
                  ? 'text-red-500 dark:text-red-400'
                  : 'text-amber-500 dark:text-amber-400'
            }
          >
            <AccuracyMark accuracy={accuracy} />
            <span className="sr-only">{label}</span>
          </HoleButton>
        )
      },
    })
  }

  if (has((r) => r.tee_club_id !== null)) {
    specs.push({
      key: 'club',
      label: 'Club',
      kind: 'play',
      cell: (r) => {
        const club = r.tee_club_id === null ? undefined : clubsByID.get(r.tee_club_id)
        return (
          <HoleButton
            field="Tee club"
            holeNumber={r.hole_number}
            onSelect={setSelected}
            title={club?.label}
          >
            {club ? abbreviateClub(club) : null}
          </HoleButton>
        )
      },
    })
  }

  if (has((r) => r.fairway_bunker || r.greenside_bunker)) {
    specs.push({
      key: 'bunkers',
      label: 'Sand',
      kind: 'play',
      cell: (r) => {
        const parts = [r.fairway_bunker && 'Fairway', r.greenside_bunker && 'Greenside'].filter(
          Boolean,
        ) as string[]
        return (
          <HoleButton
            field="Bunkers"
            holeNumber={r.hole_number}
            onSelect={setSelected}
            title={parts.length > 0 ? `${parts.join(' and ')} bunker` : undefined}
          >
            {parts.length > 0 ? parts.map((p) => p[0]).join('') : null}
          </HoleButton>
        )
      },
    })
  }

  if (has((r) => r.first_putt_feet !== null)) {
    specs.push({
      key: 'first_putt',
      label: '1st putt',
      kind: 'play',
      cell: (r) => (
        <HoleButton
          field="First putt"
          holeNumber={r.hole_number}
          onSelect={setSelected}
          title="First putt, in feet"
        >
          {r.first_putt_feet}
        </HoleButton>
      ),
    })
  }

  if (has((r) => r.penalties > 0)) {
    specs.push({
      key: 'penalties',
      label: 'Pen',
      kind: 'play',
      cell: (r) => (
        <HoleButton
          field="Penalties"
          holeNumber={r.hole_number}
          onSelect={setSelected}
          title={r.penalty_type ? PENALTY_LABELS[r.penalty_type] : undefined}
          className={r.penalties > 0 ? 'text-red-600 dark:text-red-400' : undefined}
        >
          {r.penalties > 0 ? r.penalties : null}
        </HoleButton>
      ),
      aggregate: (rs) => rs.reduce((total, r) => total + r.penalties, 0) || '—',
    })
  }

  // Columns are fixed width, so the card keeps a card's proportions and scrolls
  // sideways on a phone rather than squeezing eighteen holes into a thumb.
  const columns = rows.length + segments.length + (showTotal ? 1 : 0)

  const selectedRow = rows.find((r) => r.hole_number === selected) ?? null

  // The last row of the course's half, which is where the two halves are ruled
  // apart.
  const lastCourseKey = specs.filter((spec) => spec.kind === 'course').at(-1)?.key

  /** A cell's background: the row's band, unless its hole is the open one. */
  const bandFor = (holeNumber: number, band: string) =>
    selected === holeNumber ? SELECTED_BAND : band

  return (
    <div className="space-y-3">
      <div className="card overflow-x-auto">
        <table
          className="w-full border-separate border-spacing-0"
          style={{ minWidth: `${6 + columns * 2.5}rem` }}
        >
          <thead>
            <tr>
              <th scope="col" className={cx(LABEL_CELL, RULE, COURSE_BAND, PLAY_INK, 'border-b-2')}>
                Hole
              </th>
              {segments.map((segment, segmentIndex) => (
                <Fragment key={segment.key}>
                  {segment.rows.map((r, i) => (
                    <th
                      key={r.hole_number}
                      scope="col"
                      className={cx(
                        HOLE_CELL,
                        'border-b-2',
                        RULE,
                        bandFor(r.hole_number, COURSE_BAND),
                        i < segment.rows.length - 1 && cx('border-r', GRID),
                      )}
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setSelected((current) =>
                            current === r.hole_number ? null : r.hole_number,
                          )
                        }
                        aria-expanded={selected === r.hole_number}
                        aria-label={`Detail for hole ${r.hole_number}`}
                        className={cx(
                          'mx-auto flex size-7 items-center justify-center rounded-md text-xs font-bold tabular-nums transition-colors',
                          selected === r.hole_number
                            ? 'bg-accent-600 text-white'
                            : 'text-slate-700 hover:bg-slate-200 dark:text-slate-200 dark:hover:bg-slate-700',
                        )}
                      >
                        {r.hole_number}
                      </button>
                    </th>
                  ))}
                  <th
                    scope="col"
                    className={cx(
                      TOTAL_CELL,
                      RULE,
                      TOTAL_BAND,
                      PLAY_INK,
                      'border-b-2 text-xs tracking-wide uppercase',
                      segmentIndex < segments.length - 1 && 'border-r-2',
                    )}
                  >
                    {segment.label}
                  </th>
                </Fragment>
              ))}
              {showTotal && (
                <th
                  scope="col"
                  className={cx(
                    TOTAL_CELL,
                    RULE,
                    TOTAL_BAND,
                    PLAY_INK,
                    'border-b-2 text-xs tracking-wide uppercase',
                  )}
                >
                  Total
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {specs.map((spec, specIndex) => {
              const course = spec.kind === 'course'
              const band = course ? COURSE_BAND : PLAY_BAND
              const ink = course ? COURSE_INK : PLAY_INK
              // A hairline under every row, heavier where the course's half of
              // the card ends and the player's begins, and none at all under the
              // last one, which the card's own edge closes.
              const under =
                specIndex === specs.length - 1
                  ? undefined
                  : spec.key === lastCourseKey
                    ? cx('border-b-2', RULE)
                    : cx('border-b', GRID)
              return (
                <tr key={spec.key}>
                  <th scope="row" className={cx(LABEL_CELL, RULE, band, ink, under)}>
                    {spec.label}
                  </th>
                  {segments.map((segment, segmentIndex) => (
                    <Fragment key={segment.key}>
                      {segment.rows.map((r, i) => (
                        <td
                          key={r.hole_number}
                          className={cx(
                            HOLE_CELL,
                            bandFor(r.hole_number, band),
                            ink,
                            course ? 'text-xs' : 'text-sm',
                            'tabular-nums',
                            under,
                            i < segment.rows.length - 1 && cx('border-r', GRID),
                          )}
                        >
                          {spec.cell(r)}
                        </td>
                      ))}
                      {/* On a nine, the nine's column is the round, so it is the
                          one that carries the score against par. */}
                      <td
                        className={cx(
                          TOTAL_CELL,
                          RULE,
                          TOTAL_BAND,
                          course && ink,
                          under,
                          segmentIndex < segments.length - 1 && 'border-r-2',
                        )}
                      >
                        {spec.aggregate?.(segment.rows, !showTotal)}
                      </td>
                    </Fragment>
                  ))}
                  {showTotal && (
                    <td className={cx(TOTAL_CELL, RULE, TOTAL_BAND, course && ink, under)}>
                      {spec.aggregate?.(rows, true)}
                    </td>
                  )}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <ul className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-500 dark:text-slate-400">
          {OUTCOMES.map((outcome) => (
            <li key={outcome} className="flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className={cx(
                  'size-3.5 border',
                  outcome === 'par'
                    ? 'rounded-md border-slate-300 dark:border-slate-600'
                    : OUTCOME_TONE[outcome],
                )}
              />
              {SCORE_OUTCOME_LABELS[outcome]}
            </li>
          ))}
        </ul>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Type a score or a putt count straight into the card. Pick a hole number for the rest.
        </p>
      </div>

      {selectedRow && (
        <HoleDetail
          row={selectedRow}
          par={parOf(selectedRow.hole_number)}
          yardage={snapshots.get(selectedRow.hole_number)?.yardage ?? null}
          strokeIndex={snapshots.get(selectedRow.hole_number)?.stroke_index ?? null}
          clubs={clubs}
          holeNumbers={rows.map((r) => r.hole_number)}
          onSelect={setSelected}
          onClose={() => setSelected(null)}
          onPatch={onPatch}
        />
      )}
    </div>
  )
}

/**
 * A score cell: an input wearing the result.
 *
 * The shape is drawn on the input itself rather than around it, so the target
 * you tap is the circle you see.
 */
function ScoreInput({
  holeNumber,
  strokes,
  par,
  onChange,
}: {
  holeNumber: number
  strokes: number | null
  par: number | null
  onChange: (value: number | null) => void
}) {
  const outcome = scoreOutcome(strokes, par)
  return (
    <CardInput
      label={`Score for hole ${holeNumber}`}
      value={strokes}
      min={1}
      max={20}
      // A par draws nothing, the same as a blank, so only the holes that went
      // somewhere carry ink.
      tone={cx(
        'text-base font-semibold',
        outcome === null || outcome === 'par' ? BLANK_TONE : OUTCOME_TONE[outcome],
      )}
      onChange={onChange}
    />
  )
}

/** The one input shape the card uses, sized to a column. */
function CardInput({
  label,
  value,
  min,
  max,
  tone,
  onChange,
}: {
  label: string
  value: number | null
  min: number
  max: number
  /** Carries the whole look of the cell, size included - see BLANK_TONE. */
  tone: string
  onChange: (value: number | null) => void
}) {
  return (
    <input
      type="number"
      inputMode="numeric"
      aria-label={label}
      value={value ?? ''}
      min={min}
      max={max}
      className={cx(
        'mx-auto block size-9 border text-center tabular-nums transition-colors',
        'focus:outline-2 focus:outline-offset-1 focus:outline-accent-600',
        tone,
      )}
      onChange={(e) => onChange(clamp(e.target.value, min, max))}
    />
  )
}

/** A cell that is a record rather than an input: it reads, and it opens the
 *  hole's panel when there is something to change. */
function HoleButton({
  field,
  holeNumber,
  onSelect,
  title,
  className,
  children,
}: {
  field: string
  holeNumber: number
  onSelect: (holeNumber: number) => void
  title?: string
  className?: string
  children?: ReactNode
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={`${field} for hole ${holeNumber}`}
      onClick={() => onSelect(holeNumber)}
      className={cx(
        'mx-auto flex size-8 items-center justify-center rounded-md text-sm tabular-nums',
        'hover:bg-slate-100 dark:hover:bg-slate-700',
        className,
      )}
    >
      {children ?? <span aria-hidden="true">·</span>}
    </button>
  )
}

/**
 * The tee-shot mark: a target for finding it, an arrow pointing where the ball
 * actually went, doubled for the wilder miss, and a cross for a mishit.
 *
 * Drawn rather than typed. The arrow characters render as hairlines at this
 * size, several of them are missing from the fonts a phone ships with, and the
 * ones that survive are the least legible thing on the card. An SVG has the
 * weight to read at a glance and looks the same everywhere.
 */
function AccuracyMark({ accuracy }: { accuracy: TeeAccuracy }) {
  if (accuracy === 'hit') {
    return (
      <svg
        viewBox="0 0 24 24"
        className="size-5"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.25"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="7.5" />
        <circle cx="12" cy="12" r="2.25" fill="currentColor" stroke="none" />
      </svg>
    )
  }

  if (accuracy === 'mishit') {
    return (
      <svg
        viewBox="0 0 24 24"
        className="size-5"
        fill="none"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
        aria-hidden="true"
      >
        <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />
      </svg>
    )
  }

  const doubled = accuracy === 'far_left' || accuracy === 'far_right'
  return (
    <svg
      viewBox="0 0 24 24"
      className={cx('size-5', ROTATION[accuracy])}
      fill="none"
      stroke="currentColor"
      strokeWidth="2.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {doubled ? (
        <path d="M4 6l6 6-6 6M13 6l6 6-6 6" />
      ) : (
        <path d="M4 12h13M12.5 6.5L18 12l-5.5 5.5" />
      )}
    </svg>
  )
}

/** Which way the arrow points. One shape, turned - long is over the green and
 *  short is in front of it. */
const ROTATION: Partial<Record<TeeAccuracy, string>> = {
  left: 'rotate-180',
  far_left: 'rotate-180',
  long: '-rotate-90',
  short: 'rotate-90',
}

/**
 * One hole, opened out.
 *
 * This is where the fields that will not fit in a column live, and it is the
 * same set the live round screen asks for hole by hole. Previous and next are
 * here because the way this gets used is filling in a whole card's worth of
 * detail after the fact, not fixing one hole.
 */
function HoleDetail({
  row,
  par,
  yardage,
  strokeIndex,
  clubs,
  holeNumbers,
  onSelect,
  onClose,
  onPatch,
}: {
  row: RoundHolePayload
  par: number | null
  yardage: number | null
  strokeIndex: number | null
  clubs: Club[]
  holeNumbers: number[]
  onSelect: (holeNumber: number) => void
  onClose: () => void
  onPatch: (holeNumber: number, changes: Partial<RoundHolePayload>) => void
}) {
  const position = holeNumbers.indexOf(row.hole_number)
  const previous = position > 0 ? holeNumbers[position - 1] : null
  const next = position < holeNumbers.length - 1 ? holeNumbers[position + 1] : null

  const patch = (changes: Partial<RoundHolePayload>) => onPatch(row.hole_number, changes)

  const meta = [
    par === null ? null : `Par ${par}`,
    yardage === null ? null : `${yardage} yds`,
    strokeIndex === null ? null : `Stroke index ${strokeIndex}`,
  ].filter(Boolean)

  return (
    <div className="card space-y-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-semibold">Hole {row.hole_number}</h3>
          {meta.length > 0 && (
            <p className="text-xs text-slate-500 dark:text-slate-400">{meta.join(' · ')}</p>
          )}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            className="btn-secondary !min-h-0 !px-3 !py-1.5 !text-sm"
            disabled={previous === null}
            onClick={() => previous !== null && onSelect(previous)}
          >
            Previous
          </button>
          <button
            type="button"
            className="btn-secondary !min-h-0 !px-3 !py-1.5 !text-sm"
            disabled={next === null}
            onClick={() => next !== null && onSelect(next)}
          >
            Next
          </button>
          <button
            type="button"
            className="btn-ghost !min-h-0 !px-2 !py-1.5"
            aria-label="Close hole detail"
            onClick={onClose}
          >
            <XIcon className="size-4" />
          </button>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <div>
          <label className="label" htmlFor="hole-tee-accuracy">
            Tee shot
          </label>
          <select
            id="hole-tee-accuracy"
            className="input"
            value={row.tee_accuracy ?? ''}
            onChange={(e) =>
              patch({ tee_accuracy: (e.target.value || null) as TeeAccuracy | null })
            }
          >
            <option value="">Not recorded</option>
            {ACCURACIES.map((a) => (
              <option key={a} value={a}>
                {a === 'hit' ? targetLabel(par) : ACCURACY_LABELS[a]}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="label" htmlFor="hole-tee-club">
            Tee club
          </label>
          <select
            id="hole-tee-club"
            className="input"
            value={row.tee_club_id ?? ''}
            onChange={(e) => patch({ tee_club_id: e.target.value || null })}
          >
            <option value="">Not recorded</option>
            {clubs.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="label" htmlFor="hole-first-putt">
            First putt (ft)
          </label>
          <input
            id="hole-first-putt"
            type="number"
            inputMode="numeric"
            className="input tabular-nums"
            value={row.first_putt_feet ?? ''}
            min={0}
            max={200}
            onChange={(e) => patch({ first_putt_feet: clamp(e.target.value, 0, 200) })}
          />
        </div>

        <fieldset>
          <legend className="label">Bunkers</legend>
          <div className="flex items-center gap-4 py-2 text-sm">
            <label className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                checked={row.fairway_bunker}
                onChange={(e) => patch({ fairway_bunker: e.target.checked })}
              />
              Fairway
            </label>
            <label className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                checked={row.greenside_bunker}
                onChange={(e) => patch({ greenside_bunker: e.target.checked })}
              />
              Greenside
            </label>
          </div>
        </fieldset>

        <div>
          <label className="label" htmlFor="hole-penalties">
            Penalty strokes
          </label>
          <input
            id="hole-penalties"
            type="number"
            inputMode="numeric"
            className="input tabular-nums"
            value={row.penalties === 0 ? '' : row.penalties}
            min={0}
            max={10}
            onChange={(e) => {
              const penalties = clamp(e.target.value, 0, 10)
              patch({
                penalties: penalties ?? 0,
                // A reason with no penalty is a contradiction the server
                // rejects, so clear it here too.
                penalty_type: penalties ? row.penalty_type : null,
              })
            }}
          />
        </div>

        {row.penalties > 0 && (
          <div>
            <label className="label" htmlFor="hole-penalty-type">
              Penalty reason
            </label>
            <select
              id="hole-penalty-type"
              className="input"
              value={row.penalty_type ?? ''}
              onChange={(e) => patch({ penalty_type: (e.target.value || null) as never })}
            >
              <option value="">Not recorded</option>
              {PENALTY_TYPES.map((p) => (
                <option key={p} value={p}>
                  {PENALTY_LABELS[p]}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
    </div>
  )
}

/**
 * Reads a number out of an input, treating an empty box as "no value" rather
 * than as zero.
 *
 * That distinction is the whole reason this exists: a hole with no score is a
 * hole that was picked up, and a hole with a score of zero does not exist.
 */
function clamp(raw: string, min: number, max: number): number | null {
  if (raw === '') return null
  const parsed = Number(raw)
  if (Number.isNaN(parsed)) return null
  return Math.min(max, Math.max(min, Math.trunc(parsed)))
}

/** A column's sum, or a dash when the column is empty. */
function sumOf(values: Array<number | null>): string {
  const present = values.filter((v): v is number => v !== null)
  if (present.length === 0) return '—'
  return String(present.reduce((total, v) => total + v, 0))
}

/**
 * The card's own score against par: the same arithmetic the server does, over
 * the holes with both a score and a par, so the figure moves as a score is
 * typed instead of waiting for the save.
 */
function toParOf(rows: RoundHolePayload[], parOf: (holeNumber: number) => number | null): number {
  return rows.reduce((total, r) => {
    const par = parOf(r.hole_number)
    if (r.strokes === null || par === null) return total
    return total + (r.strokes - par)
  }, 0)
}
