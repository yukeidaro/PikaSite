#!/usr/bin/env node
// Runs what CI would run, opens the built site with and without login and compares browser tests with the known failures.
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const here = import.meta.dirname
const root = resolve(here, '../../..')
process.chdir(root)
if (!existsSync('node_modules')) { console.error('Run npm ci first.'); process.exit(2) }
if (['.env', '.env.local', '.env.production'].some(existsSync)) {
  console.error('This folder has an .env file, so the build could contain real settings. Run this in a clean worktree.')
  process.exit(2)
}

const only = process.argv.includes('--only') ? (process.argv[process.argv.indexOf('--only') + 1] ?? '').split(',').filter(Boolean) : []
const logs = mkdtempSync(join(tmpdir(), 'pikasite-verify-'))
const results = []
const node = process.execPath
// Real keys and settings must not reach a test build.
const env = Object.fromEntries(Object.entries(process.env)
  .filter(([name]) => !/KEY|TOKEN|SECRET|PASSWORD|^VITE_|^PIKA|^PLAYWRIGHT_|^SUPABASE_|^OPENAI_/.test(name)))

function run(name, args, extra = {}, command = node) {
  const log = join(logs, `${name}.log`)
  const started = Date.now()
  return new Promise(done => {
    const file = openSync(log, 'w')
    const child = spawn(command, args, { env: { ...env, ...extra }, stdio: ['ignore', file, file] })
    child.on('error', error => done({ name, ok: false, note: error.message, log }))
    child.on('close', code => done({ name, ok: code === 0, seconds: Math.round((Date.now() - started) / 1000), log }))
  })
}

function report(result) {
  results.push(result)
  const mark = result.ok === null ? 'SKIP' : result.ok ? 'PASS' : 'FAIL'
  console.log(`${mark}  ${result.name}${result.seconds === undefined ? '' : ` (${result.seconds}s)`}` +
    `${result.note ? `: ${result.note}` : ''}${result.ok === false ? `\n      log: ${result.log}` : ''}`)
}

const freePort = () => new Promise(done => {
  const server = createServer().listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => done(port)) })
})
const servers = []
process.on('exit', () => servers.forEach(server => server.kill()))
async function serve(folder, extra = {}) {
  const port = await freePort()
  servers.push(spawn(node, ['node_modules/vite/bin/vite.js', 'preview', '--outDir', folder, '--host', '127.0.0.1',
    '--port', String(port), '--strictPort'], { env: { ...env, ...extra }, stdio: 'ignore' }))
  const url = `http://127.0.0.1:${port}`
  for (let tries = 0; tries < 60; tries += 1) {
    if (await fetch(url).then(reply => reply.ok, () => false)) return url
    await new Promise(done => setTimeout(done, 250))
  }
  throw new Error('The built site did not start.')
}

const [lint, unit, agent, build] = await Promise.all([
  run('lint', ['node_modules/eslint/bin/eslint.js', '.']),
  run('unit-tests', ['node_modules/vitest/vitest.mjs', 'run', '--testTimeout=30000']),
  run('agent-server-tests', ['--test', ...readdirSync('server').filter(name => name.endsWith('.test.mjs')).map(name => `server/${name}`)]),
  run('build', ['run', 'build'], {}, 'npm'),
])
// eslint-disable-next-line no-control-regex -- strips terminal colours
const passed = readFileSync(unit.log, 'utf8').replace(/\u001b\[[\d;]*m/g, '').match(/Tests\s+.*?(\d+) passed/)?.[1]
unit.note = passed ? `${passed} passed` : 'no test count in the log'
if (!Number(passed)) unit.ok = false
;[lint, unit, agent, build].forEach(report)

// Both the build and the preview server allow connections only to the backend they are told about. The tests answer
// every request to this invented one.
const backend = 'https://pikasite-verify.supabase.co'
const needsLogin = ['login-required', 'gmail-direct', 'office-mail-reload', 'workspaces', 'corridor-trial']
const listed = readFileSync(join(here, 'known-failures.txt'), 'utf8').split('\n').filter(line => line && !line.startsWith('#'))
const unstable = new Set(listed.filter(line => line.startsWith('unstable: ')).map(line => line.slice(10)))
const known = new Set(listed.map(line => line.replace(/^unstable: /, '')))

async function browserTests(open, closed) {
  const all = readdirSync('tests').filter(name => name.endsWith('.spec.ts')).map(name => name.replace('.spec.ts', ''))
    .filter(name => !only.length || only.includes(name))
  const missing = only.filter(name => !all.includes(name))
  if (missing.length) { report({ name: 'browser-tests', ok: false, note: `no such test file: ${missing.join(', ')}`, log: logs }); return }
  const loginEnv = { PLAYWRIGHT_BASE_URL: closed, VITE_SUPABASE_URL: backend, PIKA_E2E_REQUIRE_LOGIN: '1', PIKA_E2E_GOOGLE: '1' }
  const args = ['node_modules/@playwright/test/cli.js', 'test', '-c', join(here, 'playwright.config.ts'), '--project=1440x900']
  const files = names => names.map(name => `tests/${name}.spec.ts`)
  const openNames = all.filter(name => !needsLogin.includes(name))
  const closedNames = all.filter(name => needsLogin.includes(name))
  const jobs = []
  if (openNames.length) for (let part = 1; part <= 4; part += 1) jobs.push({ name: `browser-${part}`, args: [...args, ...files(openNames), `--shard=${part}/4`], env: { PLAYWRIGHT_BASE_URL: open } })
  if (closedNames.length) jobs.push({ name: 'browser-login', args: [...args, ...files(closedNames)], env: loginEnv })
  const seen = new Map()
  const broken = []
  const runs = await Promise.all(jobs.map(async job => {
    const json = join(logs, `${job.name}.json`)
    const result = await run(job.name, [...job.args, '--reporter=json', '--output', join(logs, `${job.name}-output`)],
      { ...job.env, PLAYWRIGHT_JSON_OUTPUT_NAME: json })
    if (!existsSync(json)) { broken.push(`${job.name} did not run`); return result }
    const data = JSON.parse(readFileSync(json, 'utf8'))
    for (const error of data.errors ?? []) if (!/No tests found/.test(error.message)) broken.push(`${job.name}: ${error.message?.split('\n')[0]}`)
    const walk = suite => {
      for (const spec of suite.specs ?? []) seen.set(`${spec.file} › ${spec.title}`, spec.tests[0]?.results.at(-1)?.status ?? 'not run')
      ;(suite.suites ?? []).forEach(walk)
    }
    data.suites.forEach(walk)
    return result
  }))
  const titles = status => [...seen].filter(([, value]) => status(value)).map(([title]) => title)
  const good = titles(value => value === 'passed')
  const skipped = titles(value => value === 'skipped')
  const failed = titles(value => value !== 'passed' && value !== 'skipped')
  const first = failed.filter(title => !known.has(title))
  // A new failure gets one more try on its own, so a busy computer is not reported as a bug.
  const added = []
  for (const title of first) {
    const [file, name] = title.split(' › ')
    const again = await run(`browser-again-${added.length}`, [...args, `tests/${file}`, '--output', join(logs, 'again-output'),
      '-g', `${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`],
    needsLogin.includes(file.replace('.spec.ts', '')) ? loginEnv : { PLAYWRIGHT_BASE_URL: open })
    if (again.ok) console.log(`      unstable, passed on the second try: ${title}`)
    else added.push(title)
  }
  report({ name: 'browser-tests', ok: !broken.length && !added.length && good.length > 0, log: logs,
    seconds: Math.max(...runs.map(item => item.seconds ?? 0)),
    note: `${good.length} passed, ${failed.length - first.length} known failures, ${added.length} new, ${skipped.length} not run (they need a special setup)` })
  broken.forEach(line => console.log(`      could not run: ${line}`))
  added.forEach(title => console.log(`      NEW FAILURE: ${title}`))
  for (const title of known) {
    if (seen.get(title) === 'passed' && !unstable.has(title)) console.log(`      now passes, delete it from known-failures.txt: ${title}`)
    if (!seen.has(title) && !only.length) console.log(`      no longer exists, delete it from known-failures.txt: ${title}`)
  }
}

async function review() {
  if (!process.argv.includes('--review')) return
  if (spawnSync('copilot', ['--version']).status !== 0) {
    report({ name: 'copilot-review', ok: null, note: 'Copilot CLI is not installed' })
    return
  }
  // Only these read-only commands run; anything else the reviewer tries is refused.
  const allowed = ['diff', 'status', 'merge-base', 'ls-files', 'log', 'show', 'rev-parse'].flatMap(name => ['--allow-tool', `shell(git ${name})`])
  const branches = spawnSync('git', ['remote', '-v']).stdout.toString()
  const remote = branches.match(/^(\S+)\s+\S*yukeidaro\/PikaSite/m)?.[1] ?? 'origin'
  const prompt = `Review the change on this branch: run "git diff $(git merge-base ${remote}/main HEAD)" and "git status --short"
(read untracked files too). Do not edit files, run the app or use the network. Read PRODUCT.md, DESIGN.md, SECURITY.md and
AGENTS.md, then look for bugs, broken rules, missing tests, missing Japanese or English text, and anything unsuitable for a
public repository. Report only problems you confirmed by reading the code, one per line: severity | file:line | what goes
wrong and when. End with exactly one line: "VERDICT: PROBLEMS" or "VERDICT: NONE FOUND".`
  const before = spawnSync('git', ['status', '--porcelain']).stdout.toString()
  const result = await run('copilot-review', ['--disable-builtin-mcps', '--no-ask-user', ...allowed, '-p', prompt], {}, 'copilot')
  const verdict = readFileSync(result.log, 'utf8').match(/VERDICT: (PROBLEMS|NONE FOUND)/g)?.at(-1)
  if (spawnSync('git', ['status', '--porcelain']).stdout.toString() !== before) {
    report({ ...result, ok: false, note: 'the reviewer changed files; check git status' })
  } else if (!result.ok || !verdict) {
    report({ ...result, ok: null, note: `no review result; log: ${result.log}` })
  } else {
    report({ ...result, ok: true, note: `finished, ${verdict}; confirm each finding yourself: ${result.log}` })
  }
}

if (build.ok) {
  const size = await run('site-size', ['scripts/check-site-size.mjs'])
  size.note = readFileSync(size.log, 'utf8').trim().split('\n').at(-1)
  report(size)
  const folder = join(logs, 'site-with-login')
  const loginBuild = await run('build-with-login', ['node_modules/vite/bin/vite.js', 'build', '--outDir', folder, '--emptyOutDir'], {
    VITE_SUPABASE_URL: backend, VITE_SUPABASE_PUBLISHABLE_KEY: 'stand-in', VITE_REQUIRE_LOGIN: '1',
    VITE_GOOGLE_CLIENT_ID: 'stand-in.apps.googleusercontent.com' })
  report(loginBuild)
  if (loginBuild.ok) {
    const [open, closed] = await Promise.all([serve('dist'), serve(folder, { VITE_SUPABASE_URL: backend })])
    mkdirSync(join(logs, 'screens'))
    const app = await run('real-site', [join(here, 'smoke.mjs'), open, closed, join(logs, 'screens')])
    app.note = readFileSync(app.log, 'utf8').trim().split('\n').at(-1)
    report(app)
    await Promise.all([browserTests(open, closed), review()])
  }
}
if (!results.some(result => result.name === 'browser-tests')) report({ name: 'browser-tests', ok: null, note: 'a build failed' })

const failed = results.filter(result => result.ok === false)
const skipped = results.filter(result => result.ok === null)
console.log(`\n${failed.length ? `FAILED: ${failed.map(result => result.name).join(', ')}` : 'Nothing new is broken.'}` +
  `${skipped.length ? ` Not checked: ${skipped.map(result => result.name).join(', ')}.` : ''}` +
  `${only.length ? ' Only some browser tests ran: finish with a full run.' : ''}`)
console.log(`Logs and screenshots: ${logs}`)
console.log('Not covered: your change itself (try it by hand), real login email, real Gmail, live outside data, voice calls.')
process.exit(failed.length ? 1 : 0)
