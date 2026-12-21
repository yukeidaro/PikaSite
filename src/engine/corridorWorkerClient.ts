import workerUrl from './corridorWorker.js?url&no-inline'
import type { Candidate } from './corridor'
import type { CorridorCity } from './corridorOptions'
import type { Proposal, ProposalEvidence } from './corridorProposal'

export async function proposalWorker(context: [ProposalEvidence, CorridorCity, number, boolean], signal: AbortSignal) {
  const module = await import('./corridorProposal')
  // The worker imports this built chunk by URL, so keep its evaluator in the public module namespace.
  if (typeof Reflect.get(module, 'evaluateProposal') !== 'function') throw new Error('Proposal evaluator is unavailable')
  signal.throwIfAborted()
  const worker = new Worker(workerUrl, { type: 'module' })
  worker.postMessage({ url: module.proposalModuleUrl, context })
  const close = () => worker.terminate()
  signal.addEventListener('abort', close, { once: true })
  return {
    close: () => { close(); signal.removeEventListener('abort', close) },
    evaluate: (candidate: Candidate) => new Promise<Proposal>((resolve, reject) => {
      if (signal.aborted) { reject(signal.reason); return }
      const complete = (error?: unknown, value?: Proposal) => {
        signal.removeEventListener('abort', cancel)
        worker.onmessage = worker.onerror = null
        if (error || !value) reject(error ?? new Error('Empty proposal response'))
        else resolve(value)
      }
      const cancel = () => complete(signal.reason)
      signal.addEventListener('abort', cancel, { once: true })
      worker.onmessage = (event: MessageEvent<{ error?: string; value?: Proposal }>) => complete(event.data.error, event.data.value)
      worker.onerror = event => complete(event.message || new Error('Proposal worker failed'))
      worker.postMessage({ candidate })
    }),
  }
}
