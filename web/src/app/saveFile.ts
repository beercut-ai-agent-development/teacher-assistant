// Saving a downloaded file: the blob is handed to the browser under a sanitised name, so the
// bearer token never goes into a link.
import { safeFilename } from '../api/client'

export function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = safeFilename(filename)
  link.rel = 'noopener'
  document.body.append(link)
  link.click()
  link.remove()
  // Revoked on the next tick, after the browser has started the download.
  setTimeout(() => URL.revokeObjectURL(url), 0)
}
