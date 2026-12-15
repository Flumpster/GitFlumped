/**
 * Replacement for lib/hooks/with-hooks-env: git simply runs repository hooks
 * itself (using the bundled shell), without Desktop's hook-progress proxy.
 */
export async function withHooksEnv<T>(
  fn: (env: Record<string, string | undefined> | undefined) => Promise<T>,
  _path: string,
  opts: { env?: Record<string, string | undefined> } | undefined
): Promise<T> {
  return fn(opts?.env)
}
