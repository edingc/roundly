import { formatPhone } from '../lib/phone'
import { Field } from './ui'

/**
 * The contact and classification fields of a course form — name and address
 * are not here. Name renders above the address fields and this renders below
 * them, so bundling either in would reorder the form; this is shared by "Add
 * a course" and the detail page's edit form so the two cannot drift apart.
 */
export interface CourseDetailsFormValues {
  phone: string
  website: string
  facilityType: string
  notes: string
  pinned: boolean
}

export function emptyCourseDetailsForm(): CourseDetailsFormValues {
  return { phone: '', website: '', facilityType: '', notes: '', pinned: false }
}

export function courseDetailsToForm(course: {
  phone: string | null
  website: string | null
  notes: string | null
  facility_type: string | null
  pinned: boolean
}): CourseDetailsFormValues {
  return {
    phone: course.phone ?? '',
    website: course.website ?? '',
    facilityType: course.facility_type ?? '',
    notes: course.notes ?? '',
    pinned: course.pinned,
  }
}

export function courseDetailsFormToPayload(values: CourseDetailsFormValues) {
  return {
    phone: values.phone.trim() === '' ? null : formatPhone(values.phone),
    website: values.website.trim() === '' ? null : values.website,
    notes: values.notes.trim() === '' ? null : values.notes,
    facility_type: values.facilityType === '' ? null : values.facilityType,
    pinned: values.pinned,
  }
}

export function CourseDetailsFields({
  values,
  errors,
  onChange,
  idPrefix,
}: {
  values: CourseDetailsFormValues
  errors: Record<string, string>
  onChange: (values: CourseDetailsFormValues) => void
  idPrefix: string
}) {
  function set<K extends keyof CourseDetailsFormValues>(key: K, value: CourseDetailsFormValues[K]) {
    onChange({ ...values, [key]: value })
  }

  return (
    <>
      <Field
        label="Phone number"
        type="tel"
        value={values.phone}
        onChange={(e) => set('phone', e.target.value)}
        error={errors.phone}
        maxLength={30}
        placeholder="Optional"
      />
      <Field
        label="Website"
        type="url"
        value={values.website}
        onChange={(e) => set('website', e.target.value)}
        error={errors.website}
        maxLength={2048}
        placeholder="Optional"
      />
      <div>
        <label htmlFor={`${idPrefix}-facility-type`} className="label">
          Facility type
        </label>
        <select
          id={`${idPrefix}-facility-type`}
          value={values.facilityType}
          onChange={(e) => set('facilityType', e.target.value)}
          className="input"
        >
          <option value="">—</option>
          <option value="public">Public</option>
          <option value="private">Private</option>
          <option value="military">Military</option>
          <option value="resort">Resort</option>
        </select>
        {errors.facility_type && <p className="field-error">{errors.facility_type}</p>}
      </div>
      <div>
        <label className="label">Notes</label>
        <textarea
          value={values.notes}
          onChange={(e) => set('notes', e.target.value)}
          className="input"
          rows={3}
          maxLength={2000}
          placeholder="Optional"
        />
        {errors.notes && <p className="field-error">{errors.notes}</p>}
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={values.pinned}
          onChange={(e) => set('pinned', e.target.checked)}
          className="rounded border-slate-300 text-brand-600 focus:ring-accent-500 dark:border-slate-600 dark:bg-slate-800"
        />
        Pin this course
      </label>
    </>
  )
}
