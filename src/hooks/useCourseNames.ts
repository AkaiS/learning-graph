import { useEffect, useState } from 'react'
import { api } from '@/api'
import { courseNames } from '@/lib/courseOutline'
import { createLatest } from '@/lib/latest'

/** The names of the courses the learner has saved pages from. */
export function useCourseNames(): Array<string> {
  const [names, setNames] = useState<Array<string>>([])

  useEffect(() => {
    const latest = createLatest()
    void latest.start(api.listWebSources(), {
      done: (sources) => setNames(courseNames(sources)),
      // The names are suggestions. The course can still be typed.
      failed: () => {},
    })
    return () => latest.cancel()
  }, [])

  return names
}
