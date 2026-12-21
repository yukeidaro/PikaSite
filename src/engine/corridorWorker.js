let context
let evaluator

self.onmessage = async ({ data }) => {
  try {
    if (data.url) {
      context = data.context
      evaluator = import(data.url)
      return
    }
    const { evaluateProposal } = await evaluator
    const [scan, city, minimum, external] = context
    const value = await evaluateProposal(data.candidate, scan, city, minimum, external, AbortSignal.timeout(90000))
    self.postMessage({ value })
  } catch (error) {
    self.postMessage({ error: String(error) })
  }
}
