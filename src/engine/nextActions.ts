import type { Evaluation } from '../types'

type Action = 'short' | 'parcel' | 'lots' | 'blocker' | 'planning' | 'draft' | 'contact' | 'done' | 'report'

export function nextActions(result: Evaluation, pending: string[], needsLotCounts = pending.includes('lots'), short = false): Action[] {
  const actions: Action[] = result.ocean ? [] : ['parcel']
  if (short) actions.unshift('short')
  const blocker = result.knockouts[0]
  const zoning = result.categories.flatMap(category => category.metrics).find(metric => metric.id === 'zoning')
  const planning = pending.includes('planning')
  if (blocker) actions.push(blocker.code === 'residential' && planning ? 'planning' : 'blocker')
  if ((result.fit.itMw > 0 || result.powerAnswer) && pending.includes('utility')) actions.push('draft')
  if (!actions.includes('planning') && planning && (zoning?.knownFraction ?? (zoning?.verdict === 'unknown' ? 0 : 1)) < 0.5) actions.push('planning')
  if (needsLotCounts) actions.push('lots')
  if (pending.length) actions.push('contact')
  if (!actions.includes('blocker')) actions.push('report')
  if (!pending.length && !needsLotCounts && !short) actions.push('done')
  return actions
}
