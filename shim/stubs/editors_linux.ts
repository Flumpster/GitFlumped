/**
 * Replacement for lib/editors/linux: lists the Android code editors that are installed,
 * plus a "choose app" entry that lets Android offer every app that can open the file.
 */
import { call } from '../bridge'

export async function getAvailableEditors(): Promise<
  ReadonlyArray<{ readonly editor: string; readonly path: string }>
> {
  let found: Array<{ name: string; pkg: string }> = []
  try {
    found = (await call('app.listEditors')) as any
  } catch {
    // fall back to the chooser only
  }
  return [
    { editor: 'Editor', path: 'flump-editor' },
    ...found.map(e => ({ editor: e.name, path: 'android-editor:' + e.pkg })),
    { editor: found.length ? 'other app' : 'editor', path: 'android-open' },
  ]
}
