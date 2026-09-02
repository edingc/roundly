// Package stats aggregates rounds into the numbers the overview screen shows.
//
// Nothing here is stored. Every figure is computed from the rounds on each
// request, for the same reason a round's own summary is: there is then no
// second copy to go stale when a scorecard is corrected. The work is two
// queries and a pass over a few hundred rows, which is nothing beside the cost
// of keeping a cache honest.
//
// Per-round statistics live in internal/round and are reused here rather than
// reimplemented. This package only knows how to combine them and how to turn a
// score into a handicap differential.
package stats

import (
	"context"
	"fmt"
	"math"
	"sort"

	"github.com/edingc/roundly/internal/database"
	"github.com/edingc/roundly/internal/database/sqlc"
	"github.com/edingc/roundly/internal/httpx"
	"github.com/edingc/roundly/internal/round"
)

// Windows the overview offers. Anything else is rejected rather than clamped,
// so a typo in a query string does not silently answer a different question.
var Windows = []int{5, 10, 20, 50, 0} // 0 means every round

// Service computes the overview.
type Service struct {
	db *database.DB
}

func NewService(db *database.DB) *Service { return &Service{db: db} }

// Tally mirrors round.Tally: made out of attempted, with the percentage left
// to the client because a percentage has to invent an answer when nothing was
// attempted.
type Tally struct {
	Made      int `json:"made"`
	Attempted int `json:"attempted"`
}

func (t *Tally) add(other round.Tally) {
	t.Made += other.Made
	t.Attempted += other.Attempted
}

// Point is one round, for the charts. Oldest first, so a line reads left to
// right the way time does.
type Point struct {
	RoundID    string `json:"round_id"`
	PlayedOn   string `json:"played_on"`
	CourseName string `json:"course_name"`
	Holes      int    `json:"holes"`
	// Nine is "front" or "back" on a nine-hole round, and nil on a full one. A
	// date and a course do not identify a round on a day somebody played both
	// nines, and the two halves of a course rarely play alike.
	Nine *string `json:"nine"`

	Strokes int `json:"strokes"`
	ToPar   int `json:"to_par"`
	Putts   int `json:"putts"`

	Fairways    Tally `json:"fairways"`
	GreensInReg Tally `json:"greens_in_regulation"`
	// Scores partitions the holes by result against par, which is what makes it
	// the one breakdown here that can be stacked honestly.
	Scores round.ScoreCounts `json:"scores"`

	// Differential is nil when the round has no rating and slope to compute it
	// from. A course with no published rating is common enough that this cannot
	// be an error.
	Differential *float64 `json:"differential"`
}

// Scoring is the scoring average over one length of card.
//
// Nines and eighteens are never averaged together. Their totals are not
// comparable, so a combined figure describes neither round: a stretch of nines
// drags it down without the game having changed, and it recovers when the
// player happens to go back to full rounds. Two figures side by side each
// answer the question the player was actually asking.
type Scoring struct {
	// Rounds is how many complete cards of this length the window held, and is
	// what the averages below divide by. It is not RoundsCounted: a card with a
	// hole left blank is not a score, and sits out the averages rather than
	// being counted short.
	Rounds int `json:"rounds"`

	AverageScore *float64 `json:"average_score"`
	AverageToPar *float64 `json:"average_to_par"`
	// BestToPar is the lowest score to par at this length, which is why it has
	// to be split too - a good nine would otherwise take the honour from every
	// eighteen on the strength of being half as long.
	BestToPar *int `json:"best_to_par"`
	// AveragePutts is per round of this length, and so splits for the same
	// reason the score does: eighteen greens give you roughly twice the putts
	// of nine, and a figure averaged across both lengths tracks how often the
	// player went out for nine rather than how they putted.
	AveragePutts *float64 `json:"average_putts"`
}

// scoringTotals accumulates one length's rounds on the way through the window.
type scoringTotals struct {
	rounds  int
	strokes int
	toPar   int
	putts   int
	best    *int
}

func (t *scoringTotals) add(strokes, toPar, putts int) {
	t.rounds++
	t.strokes += strokes
	t.toPar += toPar
	t.putts += putts
	if t.best == nil || toPar < *t.best {
		t.best = &toPar
	}
}

func (t *scoringTotals) result() Scoring {
	out := Scoring{Rounds: t.rounds, BestToPar: t.best}
	if t.rounds > 0 {
		out.AverageScore = ptr(float64(t.strokes) / float64(t.rounds))
		out.AverageToPar = ptr(float64(t.toPar) / float64(t.rounds))
		out.AveragePutts = ptr(float64(t.putts) / float64(t.rounds))
	}
	return out
}

// Overview is the whole screen's worth of numbers.
type Overview struct {
	// Window is the number of rounds asked for; 0 means all of them.
	Window int `json:"window"`
	// RoundsCounted is how many were actually available, which is what the
	// penalties average divides by. Everything in Scoring has its own
	// denominator, since it counts only complete cards of one length.
	RoundsCounted int `json:"rounds_counted"`

	// Scoring, kept apart by card length. A nine and an eighteen average
	// together into a number that describes neither round, so the two are never
	// combined - see Scoring.
	NineHole     Scoring `json:"nine_hole"`
	EighteenHole Scoring `json:"eighteen_hole"`

	// AveragePenalties stays whole. A penalty stroke is a discrete mistake
	// rather than a count that scales with the holes played, so the two lengths
	// are comparable in a way putts and strokes are not.
	AveragePenalties *float64 `json:"average_penalties"`

	Fairways    Tally `json:"fairways"`
	GreensInReg Tally `json:"greens_in_regulation"`
	Scrambles   Tally `json:"scrambles"`
	SandSaves   Tally `json:"sand_saves"`

	Handicap *Handicap `json:"handicap"`

	Series []Point `json:"series"`
}

// Handicap is the pair of numbers computed from score differentials.
//
// Both read the last twenty rated rounds whatever window the overview is
// showing, because an index is defined over that record rather than over the
// span somebody happens to be looking at. See differentialRecord.
type Handicap struct {
	// Index is the World Handicap System calculation: the average of the best
	// differentials of the most recent twenty rated rounds, by the table in
	// handicapUsing. Nil until there are three rounds with a rating to compute
	// from.
	Index *float64 `json:"index"`
	// AntiCap is the mirror: the average of the *worst* twelve differentials.
	// Where the index says what a good day looks like, this says what a bad one
	// does, and the gap between them is the honest measure of consistency.
	AntiCap *float64 `json:"anti_cap"`

	// DifferentialsAvailable is how many differentials the record found, at most
	// twenty.
	DifferentialsAvailable int `json:"differentials_available"`
	// IndexUsing and AntiCapUsing are how many differentials each figure
	// averaged, so the screen can say "best 3 of 9" rather than implying twenty.
	IndexUsing   int `json:"index_using"`
	AntiCapUsing int `json:"anti_cap_using"`

	// Unofficial is always true, and says so in the payload rather than only in
	// the UI. See round.DifferentialFor.
	Unofficial bool `json:"unofficial"`
}

// Overview computes the screen for one player.
func (s *Service) Overview(ctx context.Context, userID string, window int) (*Overview, error) {
	roundRows, err := s.db.Queries.ListAllRounds(ctx, userID)
	if err != nil {
		return nil, httpx.Internal(fmt.Errorf("list rounds: %w", err))
	}
	holeRows, err := s.db.Queries.ListAllRoundHolesByUser(ctx, userID)
	if err != nil {
		return nil, httpx.Internal(fmt.Errorf("list round holes: %w", err))
	}

	holesByRound := make(map[string][]round.Hole, len(roundRows))
	for _, h := range holeRows {
		holesByRound[h.RoundID] = append(holesByRound[h.RoundID], round.HoleFromRow(h))
	}

	// Only finished rounds count. An in-progress round would drag every average
	// down by however many holes have not been played yet, and an abandoned one
	// is a round the player decided not to have.
	counted := make([]sqlc.Round, 0, len(roundRows))
	for _, r := range roundRows {
		if r.Status == round.StatusComplete {
			counted = append(counted, r)
		}
	}

	// ListAllRounds is newest first. The window takes from the front, and the
	// series is then reversed so a chart reads left to right. `counted` keeps
	// every finished round, because the handicap below deliberately ignores the
	// window.
	windowed := counted
	if window > 0 && len(windowed) > window {
		windowed = windowed[:window]
	}

	out := &Overview{Window: window, Series: []Point{}}
	var totalPenalties int
	var nine, eighteen scoringTotals

	for _, r := range windowed {
		summary := round.Summarize(holesByRound[r.ID])
		if summary.HolesCompleted == 0 {
			continue
		}
		out.RoundsCounted++

		out.Fairways.add(summary.Fairways)
		out.GreensInReg.add(summary.GreensInReg)
		out.Scrambles.add(summary.Scrambles)
		out.SandSaves.add(summary.SandSaves)
		totalPenalties += summary.Penalties

		// These count only rounds where every intended hole was played: a
		// half-finished card is not a score, and its putts are not a round's
		// worth of putting either. The two lengths are tallied apart, because a
		// nine and an eighteen cannot be averaged together. Rounds are 9 or 18
		// by database constraint; anything else would be a length with no
		// average to belong to, so it is left out rather than folded into the
		// wrong one.
		if summary.HolesCompleted == int(r.HolesIntended) {
			switch r.HolesIntended {
			case 9:
				nine.add(summary.Strokes, summary.ToPar, summary.Putts)
			case 18:
				eighteen.add(summary.Strokes, summary.ToPar, summary.Putts)
			}
		}

		// The round owns this calculation; aggregation only reads it.
		diff := round.DifferentialFor(r.CourseRating, int64PtrToIntPtr(r.SlopeRating), summary, int(r.HolesIntended))

		out.Series = append(out.Series, Point{
			RoundID:      r.ID,
			PlayedOn:     r.PlayedOn,
			CourseName:   r.CourseName,
			Holes:        int(r.HolesIntended),
			Nine:         r.Nine,
			Strokes:      summary.Strokes,
			ToPar:        summary.ToPar,
			Putts:        summary.Putts,
			Fairways:     Tally{summary.Fairways.Made, summary.Fairways.Attempted},
			GreensInReg:  Tally{summary.GreensInReg.Made, summary.GreensInReg.Attempted},
			Scores:       summary.Scores,
			Differential: diff,
		})
	}

	// Oldest first for the charts.
	for i, j := 0, len(out.Series)-1; i < j; i, j = i+1, j-1 {
		out.Series[i], out.Series[j] = out.Series[j], out.Series[i]
	}

	out.NineHole = nine.result()
	out.EighteenHole = eighteen.result()
	if out.RoundsCounted > 0 {
		out.AveragePenalties = ptr(float64(totalPenalties) / float64(out.RoundsCounted))
	}
	out.Handicap = handicapFrom(differentialRecord(counted, holesByRound))
	return out, nil
}

// differentialRecord is the scoring record a handicap is computed from: the
// differentials of the most recent handicapRecordSize rounds that produced one,
// newest first.
//
// Two things it deliberately does not do. It does not look at the window, since
// an index is defined over the last twenty rated rounds and is not a figure the
// screen's "last 5" selector has an opinion about - the selector changes every
// other number on the overview and leaves this one alone. And it does not stop
// at the twentieth round *played*: a rated round is what feeds a handicap, so a
// season on unrated courses pushes the record further back rather than shrinking
// it. Rounds with no rating, or with holes left blank, produce no differential
// and are passed over.
func differentialRecord(counted []sqlc.Round, holesByRound map[string][]round.Hole) []float64 {
	differentials := make([]float64, 0, handicapRecordSize)
	for _, r := range counted {
		if len(differentials) == handicapRecordSize {
			break
		}
		summary := round.Summarize(holesByRound[r.ID])
		diff := round.DifferentialFor(r.CourseRating, int64PtrToIntPtr(r.SlopeRating), summary, int(r.HolesIntended))
		if diff != nil {
			differentials = append(differentials, *diff)
		}
	}
	return differentials
}

// handicapRecordSize is how many rounds a handicap reads, which is what the
// World Handicap System looks at.
const handicapRecordSize = 20

// handicapFrom turns a set of differentials into an index and its mirror.
//
// Newest first on the way in; only the most recent twenty are considered.
func handicapFrom(differentials []float64) *Handicap {
	if len(differentials) == 0 {
		return nil
	}
	if len(differentials) > handicapRecordSize {
		differentials = differentials[:handicapRecordSize]
	}

	h := &Handicap{DifferentialsAvailable: len(differentials), Unofficial: true}

	sorted := append([]float64(nil), differentials...)
	sort.Float64s(sorted)

	if using, adjustment, ok := handicapUsing(len(sorted)); ok {
		h.IndexUsing = using
		h.Index = ptr(round1(mean(sorted[:using]) + adjustment))
	}

	// The anti-cap: the average of the worst twelve, or of as many as there
	// are. Fewer than three is not a pattern, it is a bad afternoon.
	if len(sorted) >= 3 {
		using := min(12, len(sorted))
		h.AntiCapUsing = using
		h.AntiCap = ptr(round1(mean(sorted[len(sorted)-using:])))
	}
	return h
}

// handicapUsing is the World Handicap System's table for a short scoring
// record: how many of the best differentials to average, and what to add.
//
// Reproduced rather than approximated, because "the best 8 of 20" is only true
// once there are twenty. A player with nine rounds averages their best three,
// and one with three averages their single best minus two strokes.
func handicapUsing(n int) (using int, adjustment float64, ok bool) {
	switch {
	case n < 3:
		return 0, 0, false
	case n == 3:
		return 1, -2.0, true
	case n == 4:
		return 1, -1.0, true
	case n == 5:
		return 1, 0, true
	case n == 6:
		return 2, -1.0, true
	case n <= 8:
		return 2, 0, true
	case n <= 11:
		return 3, 0, true
	case n <= 14:
		return 4, 0, true
	case n <= 16:
		return 5, 0, true
	case n <= 18:
		return 6, 0, true
	case n == 19:
		return 7, 0, true
	default:
		return 8, 0, true
	}
}

func int64PtrToIntPtr(v *int64) *int {
	if v == nil {
		return nil
	}
	converted := int(*v)
	return &converted
}

func mean(values []float64) float64 {
	if len(values) == 0 {
		return 0
	}
	var total float64
	for _, v := range values {
		total += v
	}
	return total / float64(len(values))
}

// round1 keeps a differential to one decimal, which is how handicaps are
// published and precise enough for anything here.
func round1(v float64) float64 { return math.Round(v*10) / 10 }

func ptr[T any](v T) *T { return &v }
