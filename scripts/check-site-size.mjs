import { execFileSync } from 'node:child_process'

const limit = 950_000
const match = /^(\d+)\s/.exec(execFileSync('du', ['-sk', 'dist'], { encoding: 'utf8' }).trim())
if (!match) throw new Error('Could not measure the published site.')
const size = Number(match[1])
console.log(`Published site: ${size} / ${limit} KB (du -sk)`)
if (size > limit) process.exitCode = 1
