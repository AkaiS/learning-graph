import { useId } from 'react'
import { CourseInput } from '@/components/CourseInput'
import { Input } from '@/components/ui/input'
import type { PlaceField, PlaceFields } from '@/lib/coursePlaceFields'
import { cn } from '@/lib/utils'

const NUMBERS: ReadonlySet<PlaceField> = new Set(['chapterNumber', 'lessonNumber', 'page'])

const ROWS: Array<Array<{ field: PlaceField; label: string }>> = [
  [{ field: 'course', label: 'Course' }],
  [{ field: 'chapterNumber', label: 'Chapter' }, { field: 'chapterTitle', label: 'Chapter name' }],
  [{ field: 'lessonNumber', label: 'Lesson' }, { field: 'lessonTitle', label: 'Lesson name' }],
  [{ field: 'page', label: 'Page' }, { field: 'pageTitle', label: 'Page title' }],
]

/** The Course Place of a page, for the learner to correct. */
export function CoursePlaceForm({
  fields,
  disabled,
  onEdit,
}: {
  fields: PlaceFields
  disabled: boolean
  onEdit: (field: PlaceField, text: string) => void
}) {
  const id = useId()
  return (
    <fieldset disabled={disabled} className="space-y-1.5">
      <legend className="sr-only">Place in the course</legend>
      {ROWS.map((row) => (
        <div key={row[0].field} className="flex gap-2">
          {row.map(({ field, label }) => (
            <div key={field} className={cn('min-w-0', NUMBERS.has(field) ? 'w-16 shrink-0' : 'flex-1')}>
              <label htmlFor={`${id}-${field}`} className="text-xs text-muted-foreground">{label}</label>
              {field === 'course' ? (
                <CourseInput id={`${id}-${field}`} value={fields.course} disabled={disabled} onChange={(text) => onEdit('course', text)} />
              ) : (
                <Input
                  id={`${id}-${field}`}
                  value={fields[field]}
                  inputMode={NUMBERS.has(field) ? 'numeric' : undefined}
                  autoComplete="off"
                  onChange={(e) => onEdit(field, e.target.value)}
                  className="h-8 px-2 text-sm"
                />
              )}
            </div>
          ))}
        </div>
      ))}
    </fieldset>
  )
}
