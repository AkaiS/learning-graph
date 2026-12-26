import { Autocomplete } from '@base-ui/react/autocomplete'
import { Input } from '@/components/ui/input'
import { useCourseNames } from '@/hooks/useCourseNames'

/** A course name: any text, or a course the learner already has. It lists every course, because a misspelled name matches none of them. */
export function CourseInput({ id, value, disabled, onChange }: { id: string; value: string; disabled: boolean; onChange: (text: string) => void }) {
  const names = useCourseNames()
  return (
    <Autocomplete.Root items={names} mode="none" openOnInputClick value={value} onValueChange={onChange} disabled={disabled}>
      <Autocomplete.Input id={id} render={<Input className="h-8 px-2 text-sm" />} />
      {names.length > 0 && (
        <Autocomplete.Portal>
          <Autocomplete.Positioner sideOffset={4} className="isolate z-50">
            <Autocomplete.Popup className="max-h-60 w-(--anchor-width) overflow-y-auto rounded-md bg-popover p-1 text-popover-foreground shadow-md ring-1 ring-foreground/10">
              <p className="px-2 py-1 text-xs text-muted-foreground">Your courses</p>
              <Autocomplete.List aria-label="Your courses">
                {(name: string) => (
                  <Autocomplete.Item
                    key={name}
                    value={name}
                    className="cursor-default rounded-sm px-2 py-1.5 text-sm break-words outline-hidden data-highlighted:bg-accent data-highlighted:text-accent-foreground pointer-coarse:min-h-11"
                  >
                    {name}
                  </Autocomplete.Item>
                )}
              </Autocomplete.List>
            </Autocomplete.Popup>
          </Autocomplete.Positioner>
        </Autocomplete.Portal>
      )}
    </Autocomplete.Root>
  )
}
