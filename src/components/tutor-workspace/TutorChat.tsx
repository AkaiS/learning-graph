import { ArrowUpIcon, ChevronDownIcon, ChevronUpIcon, PaperclipIcon, XIcon } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import type { ClipboardEvent, Dispatch, DragEvent, FormEvent } from 'react'
import { MathText } from '@/components/MathText'
import { cn, isSubmitEnter } from '@/lib/utils'
import type { PendingAttachment, TutorAction, TutorMessage } from '@/lib/tutorModel'
import type { ChatLayout } from './useTutorWorkspace'

const TEXTAREA_MAX_HEIGHT = 120

// The resize handle, the scrolling conversation and the composer. The composer is a
// sibling below the conversation, so a long draft or new images take room from the
// experiment above, never from the messages.
export function TutorChat({
  messages,
  draft,
  pending,
  dispatch,
  layout,
}: {
  messages: Array<TutorMessage>
  draft: string
  pending: Array<PendingAttachment>
  dispatch: Dispatch<TutorAction>
  layout: ChatLayout
}) {
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const [dropping, setDropping] = useState(false)
  const canSend = draft.trim() !== '' || pending.length > 0

  useLayoutEffect(() => {
    const textarea = textareaRef.current
    if (!textarea) { return }
    textarea.style.height = 'auto'
    textarea.style.height = `${Math.min(textarea.scrollHeight, TEXTAREA_MAX_HEIGHT)}px`
  }, [draft])

  function addFiles(files: Iterable<File>) {
    const images = [...files].flatMap((f) =>
      f.type.startsWith('image/') ? [{ url: URL.createObjectURL(f), name: f.name || 'Pasted image' }] : [],
    )
    if (images.length > 0) { dispatch({ type: 'attach', files: images }) }
  }

  function removeAttachment(attachment: PendingAttachment) {
    if (attachment.url.startsWith('blob:')) { URL.revokeObjectURL(attachment.url) }
    dispatch({ type: 'removeAttachment', id: attachment.id })
  }

  function submit(e?: FormEvent) {
    e?.preventDefault()
    if (canSend) { dispatch({ type: 'send' }) }
  }

  function handlePaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    const images = [...e.clipboardData.files].filter((f) => f.type.startsWith('image/'))
    if (images.length === 0) { return }
    e.preventDefault()
    addFiles(images)
  }

  function handleDragOver(e: DragEvent<HTMLDivElement>) {
    if (!e.dataTransfer.types.includes('Files')) { return }
    e.preventDefault()
    setDropping(true)
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault()
    setDropping(false)
    addFiles(e.dataTransfer.files)
  }

  return (
    <>
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize chat"
        aria-valuenow={layout.height ?? undefined}
        tabIndex={0}
        onPointerDown={layout.startDrag}
        onDoubleClick={(e) => {
          if (e.target === e.currentTarget) { layout.toggleExpanded() }
        }}
        onKeyDown={layout.onHandleKeyDown}
        className="group relative h-[11px] flex-none cursor-row-resize touch-none border-t outline-none"
      >
        <span className="pointer-events-none absolute top-[3px] left-1/2 -ml-[18px] h-1 w-9 rounded-full bg-neutral-300 transition-colors group-hover:bg-blue-500 group-focus-visible:bg-blue-500 dark:bg-neutral-600" />
        <button
          type="button"
          onClick={layout.toggleExpanded}
          aria-label={layout.expanded ? 'Restore chat height' : 'Expand chat'}
          title={layout.expanded ? 'Restore chat height' : 'Expand chat'}
          className="absolute top-1/2 right-[22px] inline-flex h-5 -translate-y-1/2 cursor-pointer items-center gap-1 rounded-full border bg-background px-[7px] text-[11px] text-muted-foreground hover:text-foreground"
        >
          {layout.expanded ? <ChevronDownIcon className="size-3" /> : <ChevronUpIcon className="size-3" />}
          {layout.expanded ? 'Restore' : 'Expand'}
        </button>
      </div>

      <div
        ref={layout.listRef}
        aria-label="Tutor chat"
        role="region"
        className="flex-none overflow-y-auto overscroll-contain [scrollbar-gutter:stable]"
        style={{ height: layout.height ?? 220 }}
      >
        <ol className="mx-auto flex max-w-(--read-w) list-none flex-col gap-3.5 px-7 pt-1.5 pb-3.5">
          {messages.map((m) => (
            <MessageItem key={m.id} message={m} />
          ))}
        </ol>
      </div>

      <form ref={layout.composerRef} onSubmit={submit} autoComplete="off" className="flex-none px-7 pt-1 pb-3.5">
        <div
          onDragOver={handleDragOver}
          onDragLeave={() => setDropping(false)}
          onDrop={handleDrop}
          className={cn(
            'mx-auto max-w-[calc(var(--read-w)-56px)] rounded-[18px] border border-input bg-card shadow-sm transition-[border-color,box-shadow] focus-within:border-blue-500 focus-within:ring-3 focus-within:ring-blue-500/20',
            dropping && 'border-dashed border-blue-500',
          )}
        >
          {pending.length > 0 && (
            <div className="flex max-h-[72px] flex-wrap gap-2 overflow-y-auto px-2 pt-2">
              {pending.map((a) => (
                <div key={a.id} className="relative">
                  <img
                    src={a.url}
                    alt={a.name}
                    className="block h-[52px] w-auto max-w-24 rounded-lg border bg-white object-cover"
                  />
                  <button
                    type="button"
                    onClick={() => removeAttachment(a)}
                    aria-label={`Remove ${a.name}`}
                    className="absolute -top-1.5 -right-1.5 grid size-[18px] place-items-center rounded-full border bg-background"
                  >
                    <XIcon className="size-2.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
          <div className="flex items-end gap-1 p-1.5">
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              aria-label="Attach image"
              title="Attach image"
              className="grid size-[30px] flex-none place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <PaperclipIcon className="size-[17px]" />
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              multiple
              hidden
              onChange={(e) => {
                addFiles(e.currentTarget.files ?? [])
                e.currentTarget.value = ''
              }}
            />
            <textarea
              ref={textareaRef}
              rows={1}
              value={draft}
              placeholder="Reply to your tutor…"
              aria-label="Reply"
              onChange={(e) => dispatch({ type: 'setDraft', draft: e.target.value })}
              onKeyDown={(e) => {
                if (isSubmitEnter(e)) {
                  e.preventDefault()
                  submit()
                }
              }}
              onPaste={handlePaste}
              className="min-h-[30px] flex-1 resize-none border-0 bg-transparent px-1 py-[5px] leading-5 outline-none placeholder:text-muted-foreground"
              style={{ maxHeight: TEXTAREA_MAX_HEIGHT }}
            />
            <button
              type="submit"
              disabled={!canSend}
              aria-label="Send"
              className="grid size-[30px] flex-none place-items-center rounded-full bg-primary text-primary-foreground transition-[opacity,transform] active:scale-95 disabled:opacity-25"
            >
              <ArrowUpIcon className="size-4" strokeWidth={2.4} />
            </button>
          </div>
        </div>
      </form>
    </>
  )
}

function MessageItem({ message }: { message: TutorMessage }) {
  if (message.role === 'tutor') {
    return (
      <li data-tutor-message className="pr-[8%]">
        <div className="mb-0.5 text-[11.5px] font-medium text-muted-foreground">Tutor</div>
        {message.text.split(/\n{2,}/).map((paragraph, i) => (
          <p key={i} className="mb-1.5 last:mb-0">
            <MathText text={paragraph} />
          </p>
        ))}
        {message.stub && (
          <p className="mt-1 text-[11px] text-muted-foreground">Preview reply · the live tutor is not connected yet</p>
        )}
      </li>
    )
  }
  return (
    <li className="max-w-[78%] self-end">
      {message.images.length > 0 && (
        <div className="mb-1 flex flex-wrap justify-end gap-1.5">
          {message.images.map((img) => (
            <img key={img.id} src={img.url} alt={img.name} className="h-[84px] w-auto rounded-lg border bg-white" />
          ))}
        </div>
      )}
      {message.text && (
        <div className="rounded-[14px_14px_4px_14px] bg-muted px-3 py-2 whitespace-pre-wrap">
          <MathText text={message.text} />
        </div>
      )}
    </li>
  )
}
