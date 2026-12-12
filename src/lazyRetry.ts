import { createElement, lazy, type ComponentProps, type ComponentType, type LazyExoticComponent } from 'react'

/** Marks an error raised because a code chunk could not be downloaded (network trouble or a new deploy). */
export type ChunkError = Error & { chunk: true }
export const isChunkError = (error: unknown): error is ChunkError => error instanceof Error && (error as Partial<ChunkError>).chunk === true

/**
 * React.lazy that survives a failed chunk download. On live, opening 調査成果表 downloads its code the first
 * time; one failed request (a busy network, or GitHub Pages swapping files during a deploy) used to reach the
 * whole-workspace boundary and show 「画面を復旧できませんでした」. The import is retried with backoff, and
 * after a final failure a boundary's retry button (retryFailedChunks) starts a fresh attempt.
 */
let epoch = 0
/** Called by an error boundary's retry button: failed chunks download again on the next render. */
export function retryFailedChunks() { epoch++ }

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the same constraint React.lazy uses
export function lazyRetry<T extends ComponentType<any>>(factory: () => Promise<{ default: T }>, delays = [500, 1500]) {
  const make = (): LazyExoticComponent<T> => lazy(async () => {
    for (let attempt = 0; ; attempt++) {
      try { return await factory() }
      catch (error) {
        if (attempt >= delays.length) {
          failedEpoch = epoch
          const failure = (error instanceof Error ? error : new Error(String(error))) as ChunkError
          failure.chunk = true
          throw failure
        }
        await new Promise(resolve => setTimeout(resolve, delays[attempt]))
      }
    }
  })
  let current = make()
  let failedEpoch = -1
  return function LazyRetry(props: ComponentProps<T>) {
    // React re-renders a failed subtree at once before showing the boundary; only a render after the
    // boundary's retry button gets a fresh download, so a lasting failure shows the message, not a spinner.
    if (failedEpoch >= 0 && epoch > failedEpoch) { current = make(); failedEpoch = -1 }
    return createElement(current as ComponentType<ComponentProps<T>>, props)
  }
}
