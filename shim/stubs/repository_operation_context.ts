import { createContext } from '../async_context'

/** Replacement for lib/git/repository-operation-context (no async_hooks here). */
export function createRepositoryOperationContext<T>() {
  return createContext<T>()
}
