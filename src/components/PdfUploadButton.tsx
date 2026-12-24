import { Loader2Icon, UploadIcon } from 'lucide-react'
import { useRef, useState } from 'react'
import { api } from '@/api'
import { Button } from '@/components/ui/button'
import { emitNotesChanged } from '@/lib/notesSignal'
import { emitSourcesChanged } from '@/lib/sourcesSignal'
import { errorMessage } from '../../shared/errorMessage'

export function PdfUploadButton({ onUploaded, onError }: { onUploaded: (id: string) => void; onError: (message: string) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(false)

  async function upload(file: File) {
    setUploading(true)
    try {
      const { source } = await api.uploadPdfSource(file)
      emitNotesChanged()
      emitSourcesChanged()
      onUploaded(source.id)
    } catch (error) {
      onError(errorMessage(error))
    } finally {
      setUploading(false)
    }
  }

  return (
    <>
      <input
        ref={input}
        type="file"
        accept="application/pdf,.pdf"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          // Cleared so choosing the same file again fires onChange.
          e.target.value = ''
          if (file) { void upload(file) }
        }}
      />
      <Button variant="outline" size="sm" disabled={uploading} onClick={() => input.current?.click()}>
        {uploading ? <Loader2Icon className="size-3.5 animate-spin" /> : <UploadIcon className="size-3.5" />}
        {uploading ? 'Reading PDF…' : 'Upload PDF'}
      </Button>
    </>
  )
}
