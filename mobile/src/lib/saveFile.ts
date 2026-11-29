// Saving a file the assistant made: it is fetched with the bearer header (never a link with the
// token), written to the downloads folder, and handed to the share sheet («Сохранить в Файлы»,
// AirDrop, Keynote). Sign-out removes the folder.
import * as Sharing from 'expo-sharing'

import { api, type DownloadedFile } from '@/api/client'

export interface SavableFile {
  id: string
  name: string
  /** The download path the server gave (`ReplyFile.url`); `/api/files/{id}` when absent. */
  url?: string
}

/** The Uniform Type Identifier iOS needs to offer the right apps for a file. */
function utiFor(filename: string, mimeType: string | null): string | undefined {
  if (/\.pptx$/i.test(filename) || mimeType?.includes('presentationml')) return 'org.openxmlformats.presentationml.presentation'
  if (/\.pdf$/i.test(filename) || mimeType === 'application/pdf') return 'com.adobe.pdf'
  if (mimeType?.startsWith('text/')) return 'public.plain-text'
  return undefined
}

/**
 * Downloads the file and opens the share sheet. Resolves when the sheet closes; throws an
 * `ApiError` (its sentence is the server's) when the download fails.
 */
export async function saveFile(file: SavableFile): Promise<DownloadedFile> {
  const path = file.url && file.url.startsWith('/api/') ? file.url : `/api/files/${encodeURIComponent(file.id)}`
  const downloaded = await api.download(path)
  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(downloaded.file.uri, {
      mimeType: downloaded.mimeType ?? undefined,
      UTI: utiFor(downloaded.filename, downloaded.mimeType),
      dialogTitle: downloaded.filename,
    })
  }
  return downloaded
}
