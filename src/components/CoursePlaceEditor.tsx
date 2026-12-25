import { Loader2Icon } from 'lucide-react'
import { useState } from 'react'
import { api } from '@/api'
import type { CoursePlace, WebSourceSummary } from '@/api'
import { CoursePlaceForm } from '@/components/CoursePlaceForm'
import { Button } from '@/components/ui/button'
import { rememberWebSourceRef } from '@/hooks/useWebSourceRef'
import { fieldsOf, placeOf, withField } from '@/lib/coursePlaceFields'
import { emitNotesChanged } from '@/lib/notesSignal'
import { emitSourcesChanged } from '@/lib/sourcesSignal'
import { errorMessage } from '../../shared/errorMessage'

/** Corrects the Course Place of the saved Web Source `id`. Its text and Notes do not change. */
export function CoursePlaceEditor({
  id,
  place,
  onSaved,
  onCancel,
}: {
  id: string
  place: CoursePlace
  onSaved: (source: WebSourceSummary) => void
  onCancel: () => void
}) {
  const [fields, setFields] = useState(() => fieldsOf(place))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function save() {
    setSaving(true)
    setError(null)
    try {
      const source = await api.setCoursePlace(id, placeOf(fields))
      rememberWebSourceRef(source)
      emitNotesChanged()
      emitSourcesChanged()
      onSaved(source)
    } catch (error_) {
      setError(errorMessage(error_))
      setSaving(false)
    }
  }

  return (
    <div className="space-y-2">
      <CoursePlaceForm fields={fields} disabled={saving} onEdit={(field, text) => setFields((f) => withField(f, field, text))} />
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      <div className="flex gap-1.5">
        <Button size="sm" onClick={() => void save()} disabled={saving}>
          {saving && <Loader2Icon className="animate-spin" />} Save details
        </Button>
        <Button size="sm" variant="outline" onClick={onCancel} disabled={saving}>Cancel</Button>
      </div>
    </div>
  )
}
