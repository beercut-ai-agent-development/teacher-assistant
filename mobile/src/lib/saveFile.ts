// Saving a file the assistant made: it is fetched with the bearer header (never a link with the
// token), written to the downloads folder, and handed to the share sheet («Сохранить в Файлы»,
// AirDrop, Keynote). Sign-out removes the folder.
import * as Sharing from 'expo-sharing'

import { api, getAuthToken, type DownloadedFile } from '@/api/client'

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

/** The file was downloaded, but the share sheet could not show it. */
export class ShareError extends Error {
  constructor(readonly reason: 'unavailable' | 'failed') {
    super(reason === 'unavailable' ? 'Меню «Поделиться» недоступно на этом устройстве' : 'Меню «Поделиться» не открылось')
  }
}

/** The teacher signed out while the file was on its way; nothing of it is kept. */
export class AbandonedDownload extends Error {
  constructor() {
    super('Сеанс закончился, пока файл скачивался.')
  }
}

/** The title and the sentence for a failed «Скачать», by the step that failed. */
export function saveFailure(error: unknown, name: string): { title: string; description: string } | null {
  if (error instanceof AbandonedDownload) return null
  if (error instanceof ShareError) {
    return {
      title: error.message,
      description: error.reason === 'unavailable' ? `«${name}» скачан, но открыть его отсюда нельзя.` : `«${name}» скачан. Нажмите «Скачать» ещё раз.`,
    }
  }
  return { title: 'Файл не скачан', description: `«${name}» не скачан. ${error instanceof Error ? error.message : 'Запрос не выполнен.'}` }
}

/**
 * Downloads the file and opens the share sheet. Resolves when the sheet closes. Throws an
 * `ApiError` (its sentence is the server's) when the download fails, a `ShareError` when the
 * sheet cannot be shown, and an `AbandonedDownload` (the file removed) when the session ended
 * meanwhile: a sign-out leaves no file of the previous teacher behind.
 */
export async function saveFile(file: SavableFile): Promise<DownloadedFile> {
  const token = getAuthToken()
  const path = file.url && file.url.startsWith('/api/') ? file.url : `/api/files/${encodeURIComponent(file.id)}`
  const downloaded = await api.download(path)
  if (getAuthToken() !== token) {
    try {
      downloaded.file.delete()
    } catch {
      // Already removed with the downloads folder.
    }
    throw new AbandonedDownload()
  }
  if (!(await Sharing.isAvailableAsync())) throw new ShareError('unavailable')
  try {
    await Sharing.shareAsync(downloaded.file.uri, {
      mimeType: downloaded.mimeType ?? undefined,
      UTI: utiFor(downloaded.filename, downloaded.mimeType),
      dialogTitle: downloaded.filename,
    })
  } catch {
    throw new ShareError('failed')
  }
  return downloaded
}
