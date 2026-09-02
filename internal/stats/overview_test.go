package stats

import (
	"context"
	"fmt"
	"path/filepath"
	"testing"

	"github.com/edingc/roundly/internal/course"
	"github.com/edingc/roundly/internal/database"
	"github.com/edingc/roundly/internal/database/sqlc"
	"github.com/edingc/roundly/internal/id"
	"github.com/edingc/roundly/internal/round"
	"github.com/edingc/roundly/internal/timex"
)

type fixture struct {
	stats   *Service
	rounds  *round.Service
	courses *course.Service
	userID  string
	course  *course.CourseDetail
}

// A player and an eighteen-hole course whose only tee is rated 72.0/113. A
// slope of 113 makes the differential exactly (score - rating), so a test can
// state the number it expects rather than derive it.
func newFixture(t *testing.T) *fixture {
	t.Helper()
	db, err := database.Open(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatalf("open test database: %v", err)
	}
	t.Cleanup(func() { db.Close() })

	courses := course.NewService(db, nil)
	userID := id.New()
	now := timex.Now()
	if err := db.Queries.CreateUser(context.Background(), sqlc.CreateUserParams{
		ID:          userID,
		Email:       "player@example.com",
		DisplayName: "player",
		CreatedAt:   now,
		UpdatedAt:   now,
	}); err != nil {
		t.Fatalf("create user: %v", err)
	}

	rating, slope := 72.0, 113
	detail, err := courses.Create(context.Background(), userID, course.CreateCourseInput{
		Name:      "Rated Links",
		HoleCount: 18,
		Tees: []course.TeeInput{{
			Name:            "White",
			Color:           "#FFFFFF",
			CourseRatingMen: &rating,
			SlopeRatingMen:  &slope,
		}},
	})
	if err != nil {
		t.Fatalf("create course: %v", err)
	}

	f := &fixture{
		stats:   NewService(db),
		rounds:  round.NewService(db, courses),
		courses: courses,
		userID:  userID,
	}
	f.setPars(t, detail.ID, detail.Tees[0].ID)
	f.course = f.reload(t, detail.ID)
	return f
}

// addUnratedTee returns a second tee with no rating, which is the common case
// this app has to survive: a course somebody entered without looking up its
// rating produces rounds that cannot feed a handicap.
func (f *fixture) addUnratedTee(t *testing.T) string {
	t.Helper()
	tee, err := f.courses.AddTee(context.Background(), f.userID, f.course.ID, course.TeeInput{
		Name:  "Unrated",
		Color: "#000000",
	})
	if err != nil {
		t.Fatalf("add unrated tee: %v", err)
	}
	f.setPars(t, f.course.ID, tee.ID)
	f.course = f.reload(t, f.course.ID)
	return tee.ID
}

// Par 4 on every hole, so eighteen holes is a par 72.
func (f *fixture) setPars(t *testing.T, courseID, teeID string) {
	t.Helper()
	detail := f.reload(t, courseID)
	for _, h := range detail.Holes {
		if _, err := f.courses.SetTeeDetail(context.Background(), f.userID, h.ID, teeID, 4, 380); err != nil {
			t.Fatalf("set tee detail for hole %d: %v", h.HoleNumber, err)
		}
	}
}

func (f *fixture) reload(t *testing.T, courseID string) *course.CourseDetail {
	t.Helper()
	detail, err := f.courses.Get(context.Background(), courseID)
	if err != nil {
		t.Fatalf("reload course: %v", err)
	}
	return detail
}

// play records one finished round of `strokes` shots over eighteen holes. On the
// rated tee its differential is strokes - 72.
func (f *fixture) play(t *testing.T, playedOn string, strokes int, teeID string) {
	t.Helper()
	ctx := context.Background()

	r, err := f.rounds.Start(ctx, f.userID, round.StartInput{
		CourseID:  f.course.ID,
		TeeID:     teeID,
		PlayedOn:  playedOn,
		Holes:     18,
		EntryMode: round.EntryManual,
	})
	if err != nil {
		t.Fatalf("start round on %s: %v", playedOn, err)
	}

	// Spread the total: the holes over par 72 take a fifth shot.
	holes := make([]round.HoleInput, 0, 18)
	for i := 1; i <= 18; i++ {
		shots := 4
		if i <= strokes-72 {
			shots = 5
		}
		putts := 2
		holes = append(holes, round.HoleInput{HoleNumber: i, Strokes: &shots, Putts: &putts})
	}
	if _, err := f.rounds.SaveHoles(ctx, f.userID, r.ID, holes); err != nil {
		t.Fatalf("save holes on %s: %v", playedOn, err)
	}
	if _, err := f.rounds.SetStatus(ctx, f.userID, r.ID, round.StatusComplete); err != nil {
		t.Fatalf("complete round on %s: %v", playedOn, err)
	}
}

// playNine records one finished nine-hole round of `strokes` shots on the front
// or the back, so a test can check what the series says a round was rather than
// only what it scored. Every hole is a par 4, so the round is a par 36.
func (f *fixture) playNine(t *testing.T, playedOn, nine string, strokes int, teeID string) {
	t.Helper()
	ctx := context.Background()

	r, err := f.rounds.Start(ctx, f.userID, round.StartInput{
		CourseID:  f.course.ID,
		TeeID:     teeID,
		PlayedOn:  playedOn,
		Holes:     9,
		Nine:      nine,
		EntryMode: round.EntryManual,
	})
	if err != nil {
		t.Fatalf("start %s nine on %s: %v", nine, playedOn, err)
	}

	first := 1
	if nine == "back" {
		first = 10
	}
	// Spread the total the way play does: the holes over par 36 take a fifth
	// shot.
	holes := make([]round.HoleInput, 0, 9)
	for n := range 9 {
		shots := 4
		if n < strokes-36 {
			shots = 5
		}
		putts := 2
		holes = append(holes, round.HoleInput{HoleNumber: first + n, Strokes: &shots, Putts: &putts})
	}
	if _, err := f.rounds.SaveHoles(ctx, f.userID, r.ID, holes); err != nil {
		t.Fatalf("save holes on %s: %v", playedOn, err)
	}
	if _, err := f.rounds.SetStatus(ctx, f.userID, r.ID, round.StatusComplete); err != nil {
		t.Fatalf("complete round on %s: %v", playedOn, err)
	}
}

// A date and a course do not identify a round on a day somebody played both
// nines, so the series has to carry which nine it was.
func TestSeriesCarriesTheNine(t *testing.T) {
	f := newFixture(t)
	rated := f.course.Tees[0].ID

	f.playNine(t, "2026-05-01", "front", 36, rated)
	f.playNine(t, "2026-05-02", "back", 36, rated)
	f.play(t, "2026-05-03", 90, rated)

	out, err := f.stats.Overview(context.Background(), f.userID, 0)
	if err != nil {
		t.Fatalf("overview: %v", err)
	}
	if len(out.Series) != 3 {
		t.Fatalf("series has %d points, want 3", len(out.Series))
	}

	// Oldest first, so the front nine leads and the full round closes.
	want := []struct {
		holes int
		nine  string
	}{{9, "front"}, {9, "back"}, {18, ""}}
	for i, w := range want {
		got := out.Series[i]
		if got.Holes != w.holes {
			t.Errorf("series[%d].Holes = %d, want %d", i, got.Holes, w.holes)
		}
		switch {
		case w.nine == "" && got.Nine != nil:
			t.Errorf("series[%d].Nine = %q, want nil on a full round", i, *got.Nine)
		case w.nine != "" && got.Nine == nil:
			t.Errorf("series[%d].Nine = nil, want %q", i, w.nine)
		case w.nine != "" && *got.Nine != w.nine:
			t.Errorf("series[%d].Nine = %q, want %q", i, *got.Nine, w.nine)
		}
	}
}

// The window selector changes the question the averages answer. It does not
// change the handicap, which is defined over the last twenty rated rounds
// rather than over the span somebody happens to be looking at.
func TestHandicapIgnoresTheWindow(t *testing.T) {
	f := newFixture(t)
	rated := f.course.Tees[0].ID

	// Twenty-five rounds, oldest first: five 100s, then twenty 90s. The newest
	// twenty are all 90s, so the 100s are out of the record entirely.
	for i := range 5 {
		f.play(t, fmt.Sprintf("2026-01-%02d", i+1), 100, rated)
	}
	for i := range 20 {
		f.play(t, fmt.Sprintf("2026-02-%02d", i+1), 90, rated)
	}

	// Best 8 of twenty differentials of 18.0 is 18.0, at every window.
	for _, window := range []int{5, 10, 20, 50, 0} {
		out, err := f.stats.Overview(context.Background(), f.userID, window)
		if err != nil {
			t.Fatalf("overview(window=%d): %v", window, err)
		}
		if out.Handicap == nil {
			t.Fatalf("overview(window=%d): handicap = nil", window)
		}
		closeTo(t, fmt.Sprintf("index at window %d", window), out.Handicap.Index, 18.0)
		if out.Handicap.IndexUsing != 8 || out.Handicap.DifferentialsAvailable != 20 {
			t.Errorf("overview(window=%d): best %d of %d, want best 8 of 20",
				window, out.Handicap.IndexUsing, out.Handicap.DifferentialsAvailable)
		}
		if out.Handicap.AntiCapUsing != 12 {
			t.Errorf("overview(window=%d): anti-cap used %d, want the worst 12", window, out.Handicap.AntiCapUsing)
		}
	}

	// The averages, meanwhile, are supposed to move with the window: five rounds
	// of 100 at the front, twenty-five rounds all told.
	narrow, err := f.stats.Overview(context.Background(), f.userID, 5)
	if err != nil {
		t.Fatalf("overview(window=5): %v", err)
	}
	if narrow.RoundsCounted != 5 {
		t.Errorf("rounds counted at window 5 = %d, want 5", narrow.RoundsCounted)
	}
	all, err := f.stats.Overview(context.Background(), f.userID, 0)
	if err != nil {
		t.Fatalf("overview(window=0): %v", err)
	}
	if all.RoundsCounted != 25 {
		t.Errorf("rounds counted at window 0 = %d, want 25", all.RoundsCounted)
	}
}

// A rated round is what feeds a handicap, so a stretch of rounds on an unrated
// course pushes the record further back rather than shrinking it.
func TestHandicapReachesPastUnratedRounds(t *testing.T) {
	f := newFixture(t)
	rated := f.course.Tees[0].ID
	unrated := f.addUnratedTee(t)

	// Three rated rounds, then twenty unrated ones on top of them - enough to
	// push the rated ones past the twentieth round played, which is where the
	// record used to stop looking.
	for i := range 3 {
		f.play(t, fmt.Sprintf("2026-03-%02d", i+1), 90, rated)
	}
	for i := range 20 {
		f.play(t, fmt.Sprintf("2026-04-%02d", i+1), 95, unrated)
	}

	out, err := f.stats.Overview(context.Background(), f.userID, 20)
	if err != nil {
		t.Fatalf("overview: %v", err)
	}
	if out.RoundsCounted != 20 {
		t.Errorf("rounds counted = %d, want the 20 the window asked for", out.RoundsCounted)
	}
	if out.Handicap == nil {
		t.Fatal("handicap = nil, want the three rated rounds found behind the unrated ones")
	}
	if out.Handicap.DifferentialsAvailable != 3 {
		t.Errorf("differentials available = %d, want 3", out.Handicap.DifferentialsAvailable)
	}
	// Best 1 of 3, minus 2.
	closeTo(t, "index", out.Handicap.Index, 16.0)
}

// A nine and an eighteen are not the same round, so they never share an
// average. Pooled, three nines among two eighteens would report a scoring
// average somewhere between 42 and 85 - a number nobody has ever shot.
func TestScoringAveragesSplitByCardLength(t *testing.T) {
	f := newFixture(t)
	rated := f.course.Tees[0].ID

	// Two eighteens off a par 72, and three nines off a par 36.
	f.play(t, "2026-06-01", 90, rated)
	f.play(t, "2026-06-02", 80, rated)
	f.playNine(t, "2026-06-03", "front", 40, rated)
	f.playNine(t, "2026-06-04", "back", 44, rated)
	f.playNine(t, "2026-06-05", "front", 42, rated)

	out, err := f.stats.Overview(context.Background(), f.userID, 0)
	if err != nil {
		t.Fatalf("overview: %v", err)
	}
	if out.RoundsCounted != 5 {
		t.Errorf("rounds counted = %d, want all 5 - the split is in the scoring, not in what counts", out.RoundsCounted)
	}

	// (90 + 80) / 2 = 85.0, which is +13.0 on a par 72.
	if out.EighteenHole.Rounds != 2 {
		t.Errorf("eighteen-hole rounds = %d, want 2", out.EighteenHole.Rounds)
	}
	closeTo(t, "eighteen-hole average", out.EighteenHole.AverageScore, 85.0)
	closeTo(t, "eighteen-hole average to par", out.EighteenHole.AverageToPar, 13.0)

	// (40 + 44 + 42) / 3 = 42.0, which is +6.0 on a par 36.
	if out.NineHole.Rounds != 3 {
		t.Errorf("nine-hole rounds = %d, want 3", out.NineHole.Rounds)
	}
	closeTo(t, "nine-hole average", out.NineHole.AverageScore, 42.0)
	closeTo(t, "nine-hole average to par", out.NineHole.AverageToPar, 6.0)

	// Best is split too. The best eighteen is +8 and the best nine +4: pooled,
	// the nine would take the honour on the strength of being half as long.
	if out.EighteenHole.BestToPar == nil || *out.EighteenHole.BestToPar != 8 {
		t.Errorf("best eighteen = %v, want +8", out.EighteenHole.BestToPar)
	}
	if out.NineHole.BestToPar == nil || *out.NineHole.BestToPar != 4 {
		t.Errorf("best nine = %v, want +4", out.NineHole.BestToPar)
	}

	// Two putts a hole throughout, so eighteens average 36 and nines 18. Pooled
	// across all five rounds that would be 25.2 - a putting figure describing
	// none of the rounds played, and one that would move if the player did
	// nothing but change how far they walked.
	closeTo(t, "eighteen-hole putts", out.EighteenHole.AveragePutts, 36.0)
	closeTo(t, "nine-hole putts", out.NineHole.AveragePutts, 18.0)
}

// A length with nothing in the window reports no average rather than a zero.
// Zero strokes is a claim about a round that was never played.
func TestScoringAverageIsAbsentForALengthNeverPlayed(t *testing.T) {
	f := newFixture(t)
	rated := f.course.Tees[0].ID

	f.play(t, "2026-07-01", 88, rated)

	out, err := f.stats.Overview(context.Background(), f.userID, 0)
	if err != nil {
		t.Fatalf("overview: %v", err)
	}
	if out.NineHole.Rounds != 0 {
		t.Errorf("nine-hole rounds = %d, want 0", out.NineHole.Rounds)
	}
	if out.NineHole.AverageScore != nil {
		t.Errorf("nine-hole average = %v, want nil with no nines played", *out.NineHole.AverageScore)
	}
	if out.NineHole.BestToPar != nil {
		t.Errorf("best nine = %v, want nil with no nines played", *out.NineHole.BestToPar)
	}
	if out.NineHole.AveragePutts != nil {
		t.Errorf("nine-hole putts = %v, want nil with no nines played", *out.NineHole.AveragePutts)
	}
	closeTo(t, "eighteen-hole average", out.EighteenHole.AverageScore, 88.0)
	closeTo(t, "eighteen-hole putts", out.EighteenHole.AveragePutts, 36.0)
}
