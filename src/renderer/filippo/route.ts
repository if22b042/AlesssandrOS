/** Filippo's slice of the hash route: `#filippo/<root>/<path>`, each piece URI-encoded. Pure: no DOM. */
export interface FilippoRoute {
  /** `data` or a Fabio project id; null = the default (data). */
  root: string | null
  /** Open file, relative to the root; '' = none. */
  path: string
}

export const DEFAULT_ROOT = 'data'

function decode(piece: string): string | null {
  try {
    return decodeURIComponent(piece)
  } catch {
    return null
  }
}

export function parseFilippoRoute(hash: string): FilippoRoute {
  const [, root, ...rest] = hash.replace(/^#\/?/, '').split('/')
  const decodedRoot = root ? decode(root) : null
  if (decodedRoot === null || decodedRoot === '') return { root: null, path: '' }
  const pieces = rest.filter((p) => p !== '').map(decode)
  if (pieces.some((p) => p === null)) return { root: decodedRoot, path: '' }
  return { root: decodedRoot, path: pieces.join('/') }
}

export function formatFilippoHash(root: string, path = ''): string {
  const tail = path === '' ? '' : `/${path.split('/').map(encodeURIComponent).join('/')}`
  return `filippo/${encodeURIComponent(root)}${tail}`
}

/** The folder part of a path (`a/b.md` -> `a`, `b.md` -> ''). */
export const parentPath = (path: string): string => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '')

/** `a/b/c.md` -> ['a', 'a/b']: the folders that must be open to show the file. */
export function ancestorsOf(path: string): string[] {
  const parts = path.split('/').slice(0, -1)
  return parts.map((_, i) => parts.slice(0, i + 1).join('/'))
}

export const isMarkdown = (path: string): boolean => /\.md$/i.test(path)
export const isText = (path: string): boolean => /\.(md|txt)$/i.test(path)

/** A new name typed in the tree: `.md` is added to a note without an extension; a name with `/` is root-relative. */
export function targetPath(input: string, folder: string, kind: 'note' | 'folder' | 'rename', currentName = ''): string | null {
  let name = input.trim()
  if (name === '') return null
  if (kind === 'note' && !/\.[A-Za-z0-9]+$/.test(name)) name += '.md'
  if (kind === 'rename' && !/\.[A-Za-z0-9]+$/.test(name) && /\.md$/i.test(currentName)) name += '.md'
  if (name.includes('/')) return name.replace(/^\/+/, '')
  return folder === '' ? name : `${folder}/${name}`
}
