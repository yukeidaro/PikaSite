import type { Candidate } from './corridor'
import type { Proposal, ProposalContext } from './corridorProposal'

export async function proposalWorker(context: ProposalContext, signal: AbortSignal) {
  const { proposalModuleUrl } = await import('./corridorProposal')
  signal.throwIfAborted()
  const worker = new Worker(proposalModuleUrl, { type: 'module' })
  worker.postMessage({ context })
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
