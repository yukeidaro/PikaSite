import { projectRead } from '../backend/cloudStore'

/**
 * The home conversation is saved per account, so another tab or device can change it.
 * A request this tab is running is never replaced by what was saved elsewhere, and an unfinished
 * run saved elsewhere is not shown here until it ends: only the tab running it can finish it.
 */
let running = false
export const setAgentRunning = (value: boolean) => { running = value }
export function acceptsSavedConversation() {
  if (running) return false
  try { return JSON.parse(projectRead('pika:agent-conversation', sessionStorage) || 'null')?.phase !== 'running' }
  catch { return true }
}
