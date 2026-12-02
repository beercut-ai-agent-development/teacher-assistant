// The document picker for a student's work. A `.sql` file has no registered type on iOS (it is a
// dynamic type), so a list of text types greys it out: the picker offers every file and the server
// refuses what is not UTF-8 text, with its own sentence (a file over 64 KiB the upload refuses first,
// with the same sentence).
import * as DocumentPicker from 'expo-document-picker'

export const PICK_TYPES = ['*/*']

export interface PickedFile {
  uri: string
  name: string
  mimeType: string | null
}

/** The picked file, or null when the teacher closed the picker. Throws when the picker failed. */
export async function pickWorkFile(): Promise<PickedFile | null> {
  const result = await DocumentPicker.getDocumentAsync({ type: PICK_TYPES, copyToCacheDirectory: true, multiple: false })
  if (result.canceled || !result.assets?.length) return null
  const asset = result.assets[0]
  return { uri: asset.uri, name: asset.name, mimeType: asset.mimeType ?? null }
}

/** What to say when the picker itself failed (not the upload). */
export const PICK_FAILED = 'Файл не выбран'
export const PICK_FAILED_DESCRIPTION = 'Не удалось открыть выбор файла. Попробуйте ещё раз или вставьте текст работы.'
