/**
 * A round's scorecard: the card you type into, and the card you read
 * afterwards. One screen for both, because they are the same card and a
 * finished round stays editable - this is a logbook, not a competition record.
 *
 * The card itself is in RoundScorecard; what is left here is the round: its
 * status, its statistics, and the save that puts an edit on the server.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ApiError, api } from '../lib/api'
import { describeRound, formatPlayedOn, toHolePayload } from '../lib/rounds'
import type { Bag, Club, Round, RoundHolePayload } from '../types'
import { RoundScorecard } from '../components/RoundScorecard'
import { RoundSummaryCard } from '../components/RoundSummaryCard'
import {
  Alert,
  ChevronLeftIcon,
  ConfirmDialog,
  PageSpinner,
  Spinner,
  TrashIcon,
} from '../components/ui'

export default function RoundDetailPage() {
  const { roundID = '' } = useParams()
  const navigate = useNavigate()

  const [round, setRound] = useState<Round | null>(null)
  const [clubs, setClubs] = useState<Club[]>([])
  const [rows, setRows] = useState<RoundHolePayload[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)

  const load = useCallback(async () => {
    try {
      const [loaded, bag] = await Promise.all([
        api.getRound(roundID),
        api.getBag().catch(() => ({
            active: [],
            benched: [],
            retired: [],
            active_count: 0,
            club_limit: 0,
            over_limit: false,
          }) as Bag),
      ])
      setRound(loaded)
      setRows(loaded.holes.map(toHolePayload))
      // Retired clubs included: a round played with a club you have since sold
      // still has to name it.
      setClubs([...bag.active, ...bag.benched, ...bag.retired])
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load that round.')
    } finally {
      setLoading(false)
    }
  }, [roundID])

  useEffect(() => {
    void load()
  }, [load])

  const dirty = useMemo(() => {
    if (!round) return false
    return JSON.stringify(rows) !== JSON.stringify(round.holes.map(toHolePayload))
  }, [rows, round])

  function patch(holeNumber: number, changes: Partial<RoundHolePayload>) {
    setRows((current) =>
      current.map((r) => (r.hole_number === holeNumber ? { ...r, ...changes } : r)),
    )
  }

  async function handleSave() {
    setSaving(true)
    setError(null)
    setNotice(null)
    try {
      const updated = await api.saveRoundHoles(roundID, rows)
      setRound(updated)
      setRows(updated.holes.map(toHolePayload))
      setNotice('Scorecard saved.')
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save that scorecard.')
    } finally {
      setSaving(false)
    }
  }

  async function changeStatus(fn: (id: string) => Promise<Round>) {
    setError(null)
    try {
      setRound(await fn(roundID))
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not update that round.')
    }
  }

  if (loading) return <PageSpinner label="Loading round" />
  if (!round) return <Alert>{error ?? 'That round could not be found.'}</Alert>

  return (
    <div className="space-y-6">
      <div>
        <Link to="/rounds" className="btn-ghost !min-h-0 !px-2 !py-1 text-sm">
          <ChevronLeftIcon className="size-4" />
          Rounds
        </Link>
      </div>

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{round.course_name}</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {formatPlayedOn(round.played_on)} · {describeRound(round)}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {round.status === 'in_progress' && (
            <>
              <Link to={`/rounds/${round.id}/play`} className="btn-secondary !min-h-0 !px-3 !py-2 !text-sm">
                Play hole by hole
              </Link>
              <button
                type="button"
                className="btn-primary !min-h-0 !px-3 !py-2 !text-sm"
                onClick={() => void changeStatus(api.completeRound)}
              >
                Finish round
              </button>
            </>
          )}
          {round.status !== 'in_progress' && (
            <button
              type="button"
              className="btn-secondary !min-h-0 !px-3 !py-2 !text-sm"
              onClick={() => void changeStatus(api.reopenRound)}
            >
              Reopen
            </button>
          )}
          <button
            type="button"
            className="btn-ghost !min-h-0 !px-2 !py-2"
            aria-label="Delete this round"
            onClick={() => setConfirmDelete(true)}
          >
            <TrashIcon className="size-4" />
          </button>
        </div>
      </div>

      {error && <Alert>{error}</Alert>}
      {notice && <Alert tone="success">{notice}</Alert>}
      {round.status === 'abandoned' && (
        <Alert tone="info">
          This round was abandoned. It keeps its holes and stays out of your averages.
        </Alert>
      )}

      <RoundSummaryCard round={round} />

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Scorecard</h2>

        <RoundScorecard round={round} rows={rows} clubs={clubs} onPatch={patch} />

        <div className="flex items-center gap-3">
          <button
            type="button"
            className="btn-primary"
            disabled={saving || !dirty}
            onClick={() => void handleSave()}
          >
            {saving ? <Spinner label="Saving" /> : 'Save scorecard'}
          </button>
          {dirty && (
            <p className="text-sm text-amber-700 dark:text-amber-300">Unsaved changes.</p>
          )}
        </div>
      </section>

      {confirmDelete && (
        <ConfirmDialog
          title="Delete this round?"
          message="The scorecard and every statistic from it go with it. This cannot be undone."
          onCancel={() => setConfirmDelete(false)}
          onConfirm={async () => {
            await api.deleteRound(roundID)
            navigate('/rounds', { replace: true })
          }}
        />
      )}
    </div>
  )
}
