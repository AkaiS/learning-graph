import { useEffect, useState } from 'react'
import { api } from '@/api'
import { courseNames } from '@/lib/courseOutline'

/** The names of the courses the learner has saved pages from. */
export function useCourseNames(): Array<string> {
  const [names, setNames] = useState<Array<string>>([])

  useEffect(() => {
    let cancelled = false
    api.listWebSources().then(
      (sources) => {
        if (!cancelled) { setNames(courseNames(sources)) }
      },
      // The names are suggestions. The course can still be typed.
      () => {},
    )
    return () => { cancelled = true }
  }, [])

  return names
}
