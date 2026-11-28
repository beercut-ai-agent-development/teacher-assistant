// Saving a downloaded file: the blob is handed to the browser under a sanitised name, so the
// bearer token never goes into a link.
import { safeFilename } from '../api/client'

/** How long the object URL lives: long enough for a slow browser to start the download. */
export const REVOKE_DELAY_MS = 5_000

export function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = safeFilename(filename)
  link.rel = 'noopener'
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY_MS)
}
