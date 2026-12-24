import { ChevronDownIcon, GraduationCapIcon } from 'lucide-react'
import { useId, useState } from 'react'
import type { ReactNode } from 'react'
import { unitLabel } from '@/lib/courseOutline'
import type { CourseGroup } from '@/lib/courseOutline'
import { cn } from '@/lib/utils'
import type { SourceListItem } from './SourceRow'

/** One course: its saved pages under their chapters and lessons, behind a button that folds the course. */
export function CourseSources({ group, children }: { group: CourseGroup<SourceListItem>; children: (item: SourceListItem) => ReactNode }) {
  const [folded, setFolded] = useState(false)
  const contentId = useId()
  return (
    <section aria-label={group.course || 'Course not named'} className="rounded-md border">
      <h3>
        <button
          type="button"
          aria-expanded={!folded}
          aria-controls={contentId}
          onClick={() => setFolded(!folded)}
          className="flex min-h-9 w-full items-center gap-2 px-3 py-2 text-left text-sm font-semibold hover:bg-muted/50 pointer-coarse:min-h-11"
        >
          <GraduationCapIcon className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 break-words">{group.course || 'Course not named'}</span>
          <span className="shrink-0 text-xs font-normal text-muted-foreground">
            {group.pageCount} {group.pageCount === 1 ? 'page' : 'pages'}
          </span>
          <ChevronDownIcon className={cn('size-4 shrink-0 text-muted-foreground transition-transform', folded && '-rotate-90')} />
        </button>
      </h3>
      <div id={contentId} hidden={folded} className="space-y-3 px-3 pt-1 pb-3">
        {group.chapters.map((chapter) => (
          <section key={chapter.key} className="space-y-1.5">
            <h4 className="text-xs font-semibold">{chapter.unit ? `Chapter ${unitLabel(chapter.unit)}` : 'No chapter'}</h4>
            {chapter.lessons.map((lesson) => (
              <section key={lesson.key} className="space-y-1.5">
                <h5 className="text-xs text-muted-foreground">{lesson.unit ? `Lesson ${unitLabel(lesson.unit)}` : 'No lesson'}</h5>
                <ul className="space-y-1.5">{lesson.pages.map(children)}</ul>
              </section>
            ))}
          </section>
        ))}
      </div>
    </section>
  )
}
