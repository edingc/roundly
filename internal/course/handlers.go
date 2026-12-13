package course

import (
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/go-chi/chi/v5"

	"github.com/edingc/roundly/internal/auth"
	"github.com/edingc/roundly/internal/httpx"
)

// Validation bounds. Par and yardage ranges are wide enough for real courses
// (including par 6s and long par 5s) while still catching typos.
const (
	minPar     = 3
	maxPar     = 6
	minYardage = 1
	maxYardage = 1000

	minCourseRating = 50.0
	maxCourseRating = 90.0
	minSlopeRating  = 55
	maxSlopeRating  = 155

	// Front9/back9 course ratings estimate strokes over half as many holes, so
	// they run roughly half the 18-hole range. Slope rating is a relative
	// difficulty measure independent of hole count, so it keeps the same range.
	minCourseRating9 = 25.0
	maxCourseRating9 = 45.0

	// minStreetLen is a floor for a plausible street address, low enough not
	// to reject a real short one, high enough to catch a stray "n/a" or "-".
	minStreetLen = 4

	// The remaining address parts are single names or codes, so they get a
	// length cap and nothing else. A city can be one letter — Å, in Norway, is
	// a real place with a real golf course an hour away — so there is no
	// minimum to trip over.
	maxStreetLen     = 240
	maxCityLen       = 80
	maxRegionLen     = 80
	maxPostalCodeLen = 20
	maxCountryLen    = 80
)

// Handler exposes the course directory endpoints.
type Handler struct {
	service *Service
	// requireAdmin gates the one destructive action. Injected rather than
	// reached for, so this package does not need to know how an administrator
	// is identified.
	requireAdmin func(http.Handler) http.Handler
}

func NewHandler(service *Service, requireAdmin func(http.Handler) http.Handler) *Handler {
	return &Handler{service: service, requireAdmin: requireAdmin}
}

// Register attaches the course, tee, and hole endpoints to r, which the caller
// is expected to have wrapped in auth middleware.
//
// These are registered onto the caller's router rather than mounted as a
// subrouter at "/": a mount at the root installs a catch-all, which would
// swallow every unmatched /api path and answer it with this group's 401 instead
// of the API's own 404 and 405 handlers.
func (h *Handler) Register(r chi.Router) {
	r.Route("/courses", func(cr chi.Router) {
		cr.Get("/", h.list)
		cr.Post("/", h.create)
		cr.Post("/import", h.importCourse)

		cr.Route("/{courseID}", func(dr chi.Router) {
			dr.Get("/", h.get)
			dr.Put("/", h.update)
			dr.Get("/export", h.export)
			dr.Post("/tees", h.addTee)
			dr.Post("/holes", h.addHole)

			// Anyone may ask for a course to be removed. Nobody but the
			// administrator may actually remove one: it cascades away every
			// tee, hole, par, and yardage, and there is no history to restore
			// from.
			dr.Post("/removal-request", h.requestRemoval)
			dr.With(h.requireAdmin).Delete("/", h.delete)
		})
	})

	r.Route("/tees/{teeID}", func(tr chi.Router) {
		tr.Put("/", h.updateTee)
		tr.Delete("/", h.deleteTee)
	})

	r.Route("/holes/{holeID}", func(hr chi.Router) {
		hr.Put("/", h.updateHole)
		hr.Delete("/", h.deleteHole)
		hr.Put("/tee-details/{teeID}", h.setTeeDetail)
		hr.Delete("/tee-details/{teeID}", h.clearTeeDetail)
	})

	// The administrator's queue. internal/apikey blocks this whole prefix, and
	// its allow-list denies anything unlisted anyway, so an API key cannot
	// reach it by either route.
	r.Route("/admin/removal-requests", func(ar chi.Router) {
		ar.Use(h.requireAdmin)
		ar.Get("/", h.listRemovalRequests)
		ar.Post("/{requestID}/resolve", h.resolveRemovalRequest)
	})
}

func (h *Handler) list(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	limit := httpx.QueryInt(r, "limit", httpx.DefaultPageSize, 1, httpx.MaxPageSize)
	offset := httpx.QueryInt(r, "offset", 0, 0, httpx.MaxPageOffset)
	search := r.URL.Query().Get("q")

	page, err := h.service.List(ctx, auth.MustUserID(ctx), search, limit, offset)
	if err != nil {
		httpx.Error(w, r, err)
		return
	}
	httpx.JSON(w, http.StatusOK, page)
}

func (h *Handler) get(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	detail, err := h.service.Get(ctx, chi.URLParam(r, "courseID"))
	if err != nil {
		httpx.Error(w, r, err)
		return
	}
	httpx.JSON(w, http.StatusOK, detail)
}

type teeRequest struct {
	Name                    string   `json:"name"`
	Color                   string   `json:"color"`
	CourseRatingMen         *float64 `json:"course_rating_men"`
	SlopeRatingMen          *int     `json:"slope_rating_men"`
	CourseRatingWomen       *float64 `json:"course_rating_women"`
	SlopeRatingWomen        *int     `json:"slope_rating_women"`
	Front9CourseRatingMen   *float64 `json:"front9_course_rating_men"`
	Front9SlopeRatingMen    *int     `json:"front9_slope_rating_men"`
	Back9CourseRatingMen    *float64 `json:"back9_course_rating_men"`
	Back9SlopeRatingMen     *int     `json:"back9_slope_rating_men"`
	Front9CourseRatingWomen *float64 `json:"front9_course_rating_women"`
	Front9SlopeRatingWomen  *int     `json:"front9_slope_rating_women"`
	Back9CourseRatingWomen  *float64 `json:"back9_course_rating_women"`
	Back9SlopeRatingWomen   *int     `json:"back9_slope_rating_women"`
	DisplayOrder            *int     `json:"display_order"`
}

type createCourseRequest struct {
	Name string `json:"name"`
	Location
	Phone        *string      `json:"phone"`
	Website      *string      `json:"website"`
	Notes        *string      `json:"notes"`
	FacilityType *string      `json:"facility_type"`
	Latitude     *float64     `json:"latitude"`
	Longitude    *float64     `json:"longitude"`
	Pinned       bool         `json:"pinned"`
	HoleCount    int          `json:"hole_count"`
	Tees         []teeRequest `json:"tees"`
}

func (h *Handler) create(w http.ResponseWriter, r *http.Request) {
	var req createCourseRequest
	if err := httpx.Decode(w, r, &req); err != nil {
		httpx.Error(w, r, err)
		return
	}

	v := httpx.NewValidator()
	validateCourseFields(v, req.Name, req.Location, req.Phone, req.Website, req.Notes, req.FacilityType, req.Latitude, req.Longitude)

	// Nine- and eighteen-hole courses are the realistic cases, and the holes
	// table CHECK constraint caps hole numbers at 18 either way.
	if req.HoleCount != 0 && req.HoleCount != 9 && req.HoleCount != 18 {
		v.Add("hole_count", "Choose either 9 or 18 holes.")
	}

	tees := make([]TeeInput, 0, len(req.Tees))
	if len(req.Tees) > MaxTeesPerCourse {
		v.Add("tees", fmt.Sprintf("A course can have at most %d tees.", MaxTeesPerCourse))
	} else {
		for i, tee := range req.Tees {
			tees = append(tees, validateTee(v, fieldPath("tees", i), tee))
		}
	}
	if err := v.Err(); err != nil {
		httpx.Error(w, r, err)
		return
	}

	ctx := r.Context()
	detail, err := h.service.Create(ctx, auth.MustUserID(ctx), CreateCourseInput{
		Name:         req.Name,
		Location:     req.Location,
		Phone:        req.Phone,
		Website:      req.Website,
		Notes:        req.Notes,
		FacilityType: req.FacilityType,
		Latitude:     req.Latitude,
		Longitude:    req.Longitude,
		Pinned:       req.Pinned,
		HoleCount:    req.HoleCount,
		Tees:         tees,
	})
	if err != nil {
		httpx.Error(w, r, err)
		return
	}
	httpx.JSON(w, http.StatusCreated, detail)
}

type updateCourseRequest struct {
	Name string `json:"name"`
	Location
	Phone        *string  `json:"phone"`
	Website      *string  `json:"website"`
	Notes        *string  `json:"notes"`
	FacilityType *string  `json:"facility_type"`
	Latitude     *float64 `json:"latitude"`
	Longitude    *float64 `json:"longitude"`
	Pinned       bool     `json:"pinned"`
}

func (h *Handler) update(w http.ResponseWriter, r *http.Request) {
	var req updateCourseRequest
	if err := httpx.Decode(w, r, &req); err != nil {
		httpx.Error(w, r, err)
		return
	}

	v := httpx.NewValidator()
	validateCourseFields(v, req.Name, req.Location, req.Phone, req.Website, req.Notes, req.FacilityType, req.Latitude, req.Longitude)
	if err := v.Err(); err != nil {
		httpx.Error(w, r, err)
		return
	}

	ctx := r.Context()
	detail, err := h.service.Update(ctx, auth.MustUserID(ctx), chi.URLParam(r, "courseID"), UpdateCourseInput{
		Name:         req.Name,
		Location:     req.Location,
		Phone:        req.Phone,
		Website:      req.Website,
		Notes:        req.Notes,
		FacilityType: req.FacilityType,
		Latitude:     req.Latitude,
		Longitude:    req.Longitude,
		Pinned:       req.Pinned,
	})
	if err != nil {
		httpx.Error(w, r, err)
		return
	}
	httpx.JSON(w, http.StatusOK, detail)
}

func (h *Handler) delete(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	if err := h.service.Delete(ctx, auth.MustUserID(ctx), chi.URLParam(r, "courseID")); err != nil {
		httpx.Error(w, r, err)
		return
	}
	httpx.NoContent(w)
}

func (h *Handler) addTee(w http.ResponseWriter, r *http.Request) {
	var req teeRequest
	if err := httpx.Decode(w, r, &req); err != nil {
		httpx.Error(w, r, err)
		return
	}

	v := httpx.NewValidator()
	input := validateTee(v, "", req)
	if err := v.Err(); err != nil {
		httpx.Error(w, r, err)
		return
	}

	ctx := r.Context()
	tee, err := h.service.AddTee(ctx, auth.MustUserID(ctx), chi.URLParam(r, "courseID"), input)
	if err != nil {
		httpx.Error(w, r, err)
		return
	}
	httpx.JSON(w, http.StatusCreated, tee)
}

func (h *Handler) updateTee(w http.ResponseWriter, r *http.Request) {
	var req teeRequest
	if err := httpx.Decode(w, r, &req); err != nil {
		httpx.Error(w, r, err)
		return
	}

	v := httpx.NewValidator()
	input := validateTee(v, "", req)
	if err := v.Err(); err != nil {
		httpx.Error(w, r, err)
		return
	}

	ctx := r.Context()
	tee, err := h.service.UpdateTee(ctx, auth.MustUserID(ctx), chi.URLParam(r, "teeID"), input)
	if err != nil {
		httpx.Error(w, r, err)
		return
	}
	httpx.JSON(w, http.StatusOK, tee)
}

func (h *Handler) deleteTee(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	if err := h.service.DeleteTee(ctx, auth.MustUserID(ctx), chi.URLParam(r, "teeID")); err != nil {
		httpx.Error(w, r, err)
		return
	}
	httpx.NoContent(w)
}

type holeRequest struct {
	HoleNumber    int  `json:"hole_number"`
	HandicapIndex *int `json:"handicap_index"`
}

func (h *Handler) addHole(w http.ResponseWriter, r *http.Request) {
	var req holeRequest
	if err := httpx.Decode(w, r, &req); err != nil {
		httpx.Error(w, r, err)
		return
	}

	v := httpx.NewValidator()
	v.IntBetween("hole_number", req.HoleNumber, 1, MaxHoleNumber)
	validateHandicapIndex(v, req.HandicapIndex)
	if err := v.Err(); err != nil {
		httpx.Error(w, r, err)
		return
	}

	ctx := r.Context()
	hole, err := h.service.AddHole(ctx, auth.MustUserID(ctx), chi.URLParam(r, "courseID"), HoleInput{
		HoleNumber:    req.HoleNumber,
		HandicapIndex: req.HandicapIndex,
	})
	if err != nil {
		httpx.Error(w, r, err)
		return
	}
	httpx.JSON(w, http.StatusCreated, hole)
}

type updateHoleRequest struct {
	HandicapIndex *int `json:"handicap_index"`
}

func (h *Handler) updateHole(w http.ResponseWriter, r *http.Request) {
	var req updateHoleRequest
	if err := httpx.Decode(w, r, &req); err != nil {
		httpx.Error(w, r, err)
		return
	}

	v := httpx.NewValidator()
	validateHandicapIndex(v, req.HandicapIndex)
	if err := v.Err(); err != nil {
		httpx.Error(w, r, err)
		return
	}

	ctx := r.Context()
	hole, err := h.service.UpdateHole(ctx, auth.MustUserID(ctx), chi.URLParam(r, "holeID"), HoleInput{
		HandicapIndex: req.HandicapIndex,
	})
	if err != nil {
		httpx.Error(w, r, err)
		return
	}
	httpx.JSON(w, http.StatusOK, hole)
}

func (h *Handler) deleteHole(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	if err := h.service.DeleteHole(ctx, auth.MustUserID(ctx), chi.URLParam(r, "holeID")); err != nil {
		httpx.Error(w, r, err)
		return
	}
	httpx.NoContent(w)
}

type teeDetailRequest struct {
	Par     int `json:"par"`
	Yardage int `json:"yardage"`
}

// setTeeDetail is the per-cell upsert the editable grid calls.
func (h *Handler) setTeeDetail(w http.ResponseWriter, r *http.Request) {
	var req teeDetailRequest
	if err := httpx.Decode(w, r, &req); err != nil {
		httpx.Error(w, r, err)
		return
	}

	v := httpx.NewValidator()
	v.IntBetween("par", req.Par, minPar, maxPar)
	v.IntBetween("yardage", req.Yardage, minYardage, maxYardage)
	if err := v.Err(); err != nil {
		httpx.Error(w, r, err)
		return
	}

	ctx := r.Context()
	hole, err := h.service.SetTeeDetail(
		ctx,
		auth.MustUserID(ctx),
		chi.URLParam(r, "holeID"),
		chi.URLParam(r, "teeID"),
		req.Par,
		req.Yardage,
	)
	if err != nil {
		httpx.Error(w, r, err)
		return
	}
	httpx.JSON(w, http.StatusOK, hole)
}

func (h *Handler) clearTeeDetail(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	err := h.service.ClearTeeDetail(ctx, auth.MustUserID(ctx), chi.URLParam(r, "holeID"), chi.URLParam(r, "teeID"))
	if err != nil {
		httpx.Error(w, r, err)
		return
	}
	httpx.NoContent(w)
}

var validFacilityTypes = map[string]bool{
	"public":   true,
	"private":  true,
	"military": true,
	"resort":   true,
}

func validateCourseFields(v *httpx.Validator, name string, loc Location, phone, website, notes, facilityType *string, latitude, longitude *float64) {
	v.Required("name", name)
	v.MaxLen("name", strings.TrimSpace(name), 120)
	validateLocation(v, loc)
	if phone != nil {
		v.MaxLen("phone", strings.TrimSpace(*phone), 30)
	}
	validateWebsite(v, website)
	if notes != nil && strings.TrimSpace(*notes) != "" {
		v.MaxLen("notes", strings.TrimSpace(*notes), 2000)
	}
	if facilityType != nil && strings.TrimSpace(*facilityType) != "" {
		if !validFacilityTypes[strings.TrimSpace(*facilityType)] {
			v.Add("facility_type", "Facility type must be public, private, military, or resort.")
		}
	}
	if latitude != nil && (*latitude < -90 || *latitude > 90) {
		v.Add("latitude", "Latitude must be between -90 and 90.")
	}
	if longitude != nil && (*longitude < -180 || *longitude > 180) {
		v.Add("longitude", "Longitude must be between -180 and 180.")
	}
}

// validateWebsite checks that a website, when provided and non-empty, looks
// like an HTTP(S) URL and is not unreasonably long.
func validateWebsite(v *httpx.Validator, website *string) {
	if website == nil {
		return
	}
	trimmed := strings.TrimSpace(*website)
	if trimmed == "" {
		return
	}
	v.MaxLen("website", trimmed, 2048)
	if !strings.HasPrefix(trimmed, "http://") && !strings.HasPrefix(trimmed, "https://") {
		v.Add("website", "Website must start with http:// or https://.")
	}
}

// validateLocation checks the shape of an address rather than whether the place
// exists: a blank value clears the field (same as phone and website), so only a
// non-blank part gets checked.
//
// Every part is independently optional. A course known only by its town is a
// perfectly good directory entry, and demanding the rest would leave people
// typing filler into fields they cannot answer.
func validateLocation(v *httpx.Validator, loc Location) {
	if street := strings.TrimSpace(deref(loc.Street)); street != "" {
		v.MaxLen("street", street, maxStreetLen)
		switch {
		case utf8.RuneCountInString(street) < minStreetLen:
			v.Add("street", "Enter a full street address.")
		case !containsLetter(street):
			v.Add("street", "Enter a valid street address.")
		}
	}

	// A city, region, or country made only of punctuation is a typo, so those
	// three still have to contain a letter. A postal code does not: "49435" is
	// entirely correct.
	validatePlaceName(v, "city", "city", loc.City, maxCityLen)
	validatePlaceName(v, "region", "state or province", loc.Region, maxRegionLen)
	validatePlaceName(v, "country", "country", loc.Country, maxCountryLen)

	if postal := strings.TrimSpace(deref(loc.PostalCode)); postal != "" {
		v.MaxLen("postal_code", postal, maxPostalCodeLen)
	}
}

// validatePlaceName checks one named part of an address. label is what the
// error message calls it, which is not always the field name: "region" is the
// column, but "state or province" is what the form says and what a person
// reading the error is looking at.
func validatePlaceName(v *httpx.Validator, field, label string, value *string, maxLen int) {
	trimmed := strings.TrimSpace(deref(value))
	if trimmed == "" {
		return
	}
	v.MaxLen(field, trimmed, maxLen)
	if !containsLetter(trimmed) {
		v.Add(field, "Enter a valid "+label+".")
	}
}

func deref(value *string) string {
	if value == nil {
		return ""
	}
	return *value
}

func containsLetter(s string) bool {
	for _, r := range s {
		if unicode.IsLetter(r) {
			return true
		}
	}
	return false
}

func validateTee(v *httpx.Validator, prefix string, req teeRequest) TeeInput {
	nameField := joinField(prefix, "name")
	colorField := joinField(prefix, "color")

	v.Required(nameField, req.Name)
	v.MaxLen(nameField, strings.TrimSpace(req.Name), 60)
	color := v.HexColor(colorField, req.Color)

	validateCourseRating(v, joinField(prefix, "course_rating_men"), req.CourseRatingMen, minCourseRating, maxCourseRating)
	validateSlopeRating(v, joinField(prefix, "slope_rating_men"), req.SlopeRatingMen)
	validateCourseRating(v, joinField(prefix, "course_rating_women"), req.CourseRatingWomen, minCourseRating, maxCourseRating)
	validateSlopeRating(v, joinField(prefix, "slope_rating_women"), req.SlopeRatingWomen)

	validateCourseRating(v, joinField(prefix, "front9_course_rating_men"), req.Front9CourseRatingMen, minCourseRating9, maxCourseRating9)
	validateSlopeRating(v, joinField(prefix, "front9_slope_rating_men"), req.Front9SlopeRatingMen)
	validateCourseRating(v, joinField(prefix, "back9_course_rating_men"), req.Back9CourseRatingMen, minCourseRating9, maxCourseRating9)
	validateSlopeRating(v, joinField(prefix, "back9_slope_rating_men"), req.Back9SlopeRatingMen)
	validateCourseRating(v, joinField(prefix, "front9_course_rating_women"), req.Front9CourseRatingWomen, minCourseRating9, maxCourseRating9)
	validateSlopeRating(v, joinField(prefix, "front9_slope_rating_women"), req.Front9SlopeRatingWomen)
	validateCourseRating(v, joinField(prefix, "back9_course_rating_women"), req.Back9CourseRatingWomen, minCourseRating9, maxCourseRating9)
	validateSlopeRating(v, joinField(prefix, "back9_slope_rating_women"), req.Back9SlopeRatingWomen)

	return TeeInput{
		Name:                    req.Name,
		Color:                   color,
		CourseRatingMen:         req.CourseRatingMen,
		SlopeRatingMen:          req.SlopeRatingMen,
		CourseRatingWomen:       req.CourseRatingWomen,
		SlopeRatingWomen:        req.SlopeRatingWomen,
		Front9CourseRatingMen:   req.Front9CourseRatingMen,
		Front9SlopeRatingMen:    req.Front9SlopeRatingMen,
		Back9CourseRatingMen:    req.Back9CourseRatingMen,
		Back9SlopeRatingMen:     req.Back9SlopeRatingMen,
		Front9CourseRatingWomen: req.Front9CourseRatingWomen,
		Front9SlopeRatingWomen:  req.Front9SlopeRatingWomen,
		Back9CourseRatingWomen:  req.Back9CourseRatingWomen,
		Back9SlopeRatingWomen:   req.Back9SlopeRatingWomen,
		DisplayOrder:            req.DisplayOrder,
	}
}

func validateCourseRating(v *httpx.Validator, field string, rating *float64, min, max float64) {
	if rating != nil && (*rating < min || *rating > max) {
		v.Add(field, fmt.Sprintf("Course rating is usually between %g and %g.", min, max))
	}
}

func validateSlopeRating(v *httpx.Validator, field string, slope *int) {
	if slope != nil {
		v.IntBetween(field, *slope, minSlopeRating, maxSlopeRating)
	}
}

func validateHandicapIndex(v *httpx.Validator, index *int) {
	if index != nil {
		v.IntBetween("handicap_index", *index, 1, MaxHoleNumber)
	}
}

// fieldPath names an element of a request array so validation errors point at
// the right row, e.g. "tees.0".
func fieldPath(base string, index int) string {
	return base + "." + strconv.Itoa(index)
}

func joinField(prefix, field string) string {
	if prefix == "" {
		return field
	}
	return prefix + "." + field
}
