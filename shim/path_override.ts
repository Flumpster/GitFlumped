/**
 * Replacement for app/src/lib/path.ts. Same helpers as upstream, except that
 * encodePathAsUrl turns files bundled with the app (images, workers) into URLs
 * served by the WebView instead of file:// URLs, which WebViews won't load
 * from an https page.
 */
import * as Path from 'path'
export * from '@desktop-orig/lib/path'

const ASSET_ORIGIN = 'https://appassets.androidplatform.net'

export const encodePathAsUrl = (...pathSegments: string[]) => {
  const resolved = Path.resolve(...pathSegments)
  const root = (window as any).__ghdDirname as string
  if (resolved === root || resolved.startsWith(`${root}/`)) {
    const rel = resolved.slice(root.length + 1)
    return `${ASSET_ORIGIN}/${rel.split('/').map(encodeURIComponent).join('/')}`
  }
  return `file://${resolved.split('/').map(encodeURIComponent).join('/')}`
}
