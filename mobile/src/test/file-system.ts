// An in-memory file system with the shape of expo-file-system's `File`, `Directory` and `Paths`
// that the app uses: files written by `api.download`, the downloads folder cleared on sign-out, a
// picked work read for its upload.
type Part = string | { uri: string }

const entries = new Map<string, Uint8Array>()
const folders = new Set<string>()

function join(parts: Part[]): string {
  return parts
    .map(part => (typeof part === 'string' ? part : part.uri))
    .map((part, index) => (index === 0 ? part.replace(/\/+$/, '') : part.replace(/^\/+|\/+$/g, '')))
    .join('/')
}

class FakeDirectory {
  readonly uri: string
  constructor(...parts: Part[]) {
    this.uri = join(parts)
  }
  get exists(): boolean {
    return folders.has(this.uri) || [...entries.keys()].some(key => key.startsWith(`${this.uri}/`))
  }
  create() {
    folders.add(this.uri)
  }
  delete() {
    for (const key of [...entries.keys()]) if (key.startsWith(`${this.uri}/`)) entries.delete(key)
    for (const folder of [...folders]) if (folder === this.uri || folder.startsWith(`${this.uri}/`)) folders.delete(folder)
  }
}

class FakeFile {
  readonly uri: string
  constructor(...parts: Part[]) {
    this.uri = join(parts)
  }
  get name(): string {
    return this.uri.split('/').pop() ?? ''
  }
  get exists(): boolean {
    return entries.has(this.uri)
  }
  get size(): number {
    return entries.get(this.uri)?.length ?? 0
  }
  create() {
    entries.set(this.uri, new Uint8Array())
  }
  async write(bytes: Uint8Array | string) {
    entries.set(this.uri, typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes)
  }
  async text(): Promise<string> {
    return new TextDecoder().decode(entries.get(this.uri) ?? new Uint8Array())
  }
  /** The whole content, as the real `File` gives it (Blob's `bytes()`): what Expo's fetch sends. */
  async bytes(): Promise<Uint8Array> {
    return entries.get(this.uri) ?? new Uint8Array()
  }
  delete() {
    entries.delete(this.uri)
  }
}

export const fileSystemMock = {
  File: FakeFile,
  Directory: FakeDirectory,
  Paths: { cache: new FakeDirectory('file:///cache'), document: new FakeDirectory('file:///document') },
  /** Every file uri currently written. */
  __files(): string[] {
    return [...entries.keys()]
  },
  __reset() {
    entries.clear()
    folders.clear()
  },
}
