import { version } from './package.json'
import { defineConfig } from 'vitest/config'
import { loadEnv } from 'vite'
import { agentApi } from './server/agent-api'
import react from '@vitejs/plugin-react'
import { cp, readFile, readdir, writeFile } from 'node:fs/promises'
import { join, relative, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { randomBytes } from 'node:crypto'
import tileLayers from './shared/tile-layers.json'

export default defineConfig(({ mode, command, isPreview }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  const origins = [env.VITE_VOICE_API_URL, env.VITE_SUPABASE_URL, env.VITE_LOT_TILES_URL?.startsWith('http') ? env.VITE_LOT_TILES_URL : '']
    .filter(value => value?.trim()).map(value => new URL(value.trim()).origin)
  const assistUrl = env.VITE_DRAFT_ASSIST_URL?.trim()
  if (assistUrl && /^(?:https?:)?\/\//i.test(assistUrl)) origins.push(new URL(assistUrl, 'https://localhost').origin)
  const overpassUrl = env.VITE_OVERPASS_URL?.trim()
  if (overpassUrl && /^https:\/\//i.test(overpassUrl)) origins.push(new URL(overpassUrl).origin)
  const nonce = command === 'serve' && !isPreview ? randomBytes(24).toString('base64') : undefined
  const connections = [
    "'self'", ...origins,
    'https://cyberjapandata.gsi.go.jp', 'https://disaportaldata.gsi.go.jp',
    'https://raw.githubusercontent.com/gsi-cyberjapan/gsimaps/gh-pages/js/muni.js',
    'https://msearch.gsi.go.jp', 'https://mreversegeocoder.gsi.go.jp',
    // Public Overpass servers tried in turn by src/overpass.ts.
    'https://overpass-api.de', 'https://maps.mail.ru', 'https://overpass.kumi.systems', 'https://overpass.private.coffee',
    'https://habs.rad.naro.go.jp', 'https://s3.amazonaws.com', 'http://localhost:8787',
    'http://127.0.0.1:8787', 'ws://localhost:7880',
    'wss://localhost:7880', 'wss://*.livekit.cloud',
    'https://*.livekit.cloud', 'https://pikasite-voice.fly.dev',
    // Gmail drafts and sending from the user's own account (office inquiry emails).
    'https://gmail.googleapis.com',
  ]
  const policy = [
    "default-src 'self'", `script-src 'self'${nonce ? ` 'nonce-${nonce}'` : ''}`,
    "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:", "worker-src 'self' blob:",
    'connect-src ' + [...new Set(connections)].join(' '), "object-src 'none'", "base-uri 'none'",
  ].join('; ')
  const securityHeaders = {
    'Content-Security-Policy': policy + "; frame-ancestors 'none'",
    'Referrer-Policy': 'no-referrer',
  }
  return {
    define: {
      __APP_VERSION__: JSON.stringify(version),
    },
    html: { cspNonce: nonce },
    resolve: { alias: {
      '@turf/jsts': resolve(import.meta.dirname, 'scripts/jsts.mjs'),
      // Sign-in and database rows only: see src/backend/unusedSupabase.ts.
      ...Object.fromEntries(['realtime', 'storage'].map(name => [`@supabase/${name}-js`, resolve(import.meta.dirname, 'src/backend/unusedSupabase.ts')])),
    } },
    plugins: [react(), {
      // Sign-in uses email links and Google only. Supabase's admin API and passkey code would add about 5 kB gzipped,
      // so the build replaces them: the admin client keeps only signOut (used when signing out), and passkeys report
      // that the browser does not support them.
      name: 'slim-supabase-auth',
      enforce: 'pre',
      load(id) {
        const file = id.split('?')[0].replaceAll('\\', '/')
        if (file.endsWith('/@supabase/auth-js/dist/module/GoTrueAdminApi.js')) return `import { _request } from './lib/fetch'
import { resolveFetch } from './lib/helpers'
import { SIGN_OUT_SCOPES } from './lib/types'
import { isAuthError } from './lib/errors'
const unused = () => { throw new Error('The Supabase admin API is not bundled') }
export default class GoTrueAdminApi {
  constructor({ url = '', headers = {}, fetch }) { this.url = url; this.headers = headers; this.fetch = resolveFetch(fetch); this.mfa = this.oauth = this.customProviders = this.passkey = new Proxy({}, { get: () => unused }) }
  async signOut(jwt, scope = SIGN_OUT_SCOPES[0]) {
    if (SIGN_OUT_SCOPES.indexOf(scope) < 0) throw new Error('@supabase/auth-js: Parameter scope must be one of ' + SIGN_OUT_SCOPES.join(', '))
    try { await _request(this.fetch, 'POST', this.url + '/logout?scope=' + scope, { headers: this.headers, jwt, noResolveJson: true }); return { data: null, error: null } }
    catch (error) { if (isAuthError(error)) return { data: null, error }; throw error }
  }
}`
        if (file.endsWith('/@supabase/auth-js/dist/module/lib/webauthn.js')) return `const unsupported = () => { throw new Error('Passkeys are not bundled') }
export const browserSupportsWebAuthn = () => false
export const createCredential = unsupported, getCredential = unsupported
export const deserializeCredentialCreationOptions = unsupported, deserializeCredentialRequestOptions = unsupported
export const serializeCredentialCreationResponse = unsupported, serializeCredentialRequestResponse = unsupported
export const webAuthnAbortService = { createNewAbortSignal: () => new AbortController().signal, cancelCeremony() {} }
export class WebAuthnApi { constructor() { this.enroll = this.challenge = this.verify = this.authenticate = this.register = unsupported } }`
      },
    }, {
      name: 'workspace-csp',
      transformIndexHtml: html => html.replace('__PIKA_CSP__', policy),
    }, {
      name: 'javascript-budgets',
      enforce: 'post',
      async writeBundle(options, bundle) {
        let total = 0
        for (const file of Object.values(bundle)) {
          if (file.type !== 'chunk') continue
          const bytes = gzipSync(await readFile(join(options.dir ?? 'dist', file.fileName))).length
          // The lazily loaded 3D seabed viewer (three.js) loads only when opened, so it has its own budget outside the total.
          // three.js and the close-up equipment viewer likewise load only when one of the 3D viewers opens.
          // Comparison and print maps use the same on-demand renderer, loaded only on request.
          // Reserve 4 kB of the existing viewer allowance for the optional ledger/EADAS form.
          // It loads only from those two evidence maps. Keep the combined viewer cap unchanged.
          const own = { 'parcel-maps': 13000, PublicCheck: 4000, SeabedView: 216000, three3d: 190000, FacilityView: 45000 }[file.name]
          if (own) { if (bytes > own) this.error(`${file.name} exceeds its gzip budget: ${bytes} > ${own} bytes`); continue }
          total += bytes
          const limit = file.isEntry ? 250000 : file.name === 'maplibre' ? 300000 : file.name === 'MapView' ? 21000 : Infinity
          if (bytes > limit) this.error(`${file.name} exceeds its gzip budget: ${bytes} > ${limit} bytes`)
        }
        const totalLimit = 900000
        console.info(`Total JavaScript: ${total} / ${totalLimit} gzip bytes`)
        if (total > totalLimit) this.error(`Total JavaScript exceeds its gzip budget: ${total} > ${totalLimit} bytes`)
      },
    }, {
      // Two files that each need the other first crash when opened ("Cannot access … before initialization").
      name: 'no-circular-files',
      generateBundle(_options, bundle) {
        const imports = (name: string) => {
          const file = bundle[name]
          return file?.type === 'chunk' ? file.imports : []
        }
        for (const start of Object.keys(bundle)) {
          const seen = new Set<string>()
          const queue = [...imports(start)]
          for (let name = queue.pop(); name; name = queue.pop()) {
            if (name === start) this.error(`Built files import each other in a circle through ${start}. Move the shared code to its own module.`)
            if (!seen.has(name)) { seen.add(name); queue.push(...imports(name)) }
          }
        }
      },
    }, {
      name: 'publish-data',
      async writeBundle(options) {
        const publicDir = resolve('public')
        const photos: { tiles: Record<string, { path?: string }> } = JSON.parse(await readFile(join(publicDir, 'data/corridor/photos.json'), 'utf8'))
        const thumbnails = new Set(Object.values(photos.tiles).flatMap(({path}) => path ? [`data/${path}`] : []))
        const photoFolders = new Set([...thumbnails].map(path => path.slice(0, path.lastIndexOf('/'))))
        const photoRoots = new Set([...photoFolders].map(path => path.slice(0, path.lastIndexOf('/'))))
        const planningFile = /^\d{5}\.json$/
        await cp(publicDir, options.dir ?? 'dist', {
          recursive: true,
          filter(source) {
            const path = relative(publicDir, source).replaceAll('\\', '/')
            if (path.startsWith('data/planning/') && planningFile.test(path.slice('data/planning/'.length))) return false
            const match = /^data\/tiles\/(pale|std|seamlessphoto)(?:\/(\d+))?(?:\/|$)/.exec(path)
            if (!match) return true
            if (match[1] === 'pale') return !match[2] || Number(match[2]) <= tileLayers.offlinePaleMaxZoom
            return match[1] === 'seamlessphoto' && (!match[2] || photoRoots.has(path) || photoFolders.has(path) || thumbnails.has(path))
          },
        })
        const planning = join('data', 'planning')
        for (const file of await readdir(join(publicDir, planning))) {
          if (!planningFile.test(file)) continue
          const raw = await readFile(join(publicDir, planning, file))
          await writeFile(join(options.dir ?? 'dist', planning, `${file}.gz`), gzipSync(raw))
        }
      },
      configurePreviewServer(server) {
        server.middlewares.use(async (request, response, next) => {
          for (const [header, value] of Object.entries(securityHeaders)) response.setHeader(header, value)
          const path = request.url?.split('?')[0]
          if (!path || !/^\/data\/(?:(?:roads|features|lots|registry|fill|landuse)\/)?[a-z0-9-]+\.(geo)?json$/.test(path)) return next()
          response.setHeader('Vary', 'Accept-Encoding')
          if (!request.headers['accept-encoding']?.includes('gzip')) return next()
          try {
            const bytes = gzipSync(await readFile(resolve(server.config.root, server.config.build.outDir, `.${path}`)))
            response.setHeader('Content-Type', path.endsWith('.geojson') ? 'application/geo+json' : 'application/json')
            response.setHeader('Content-Encoding', 'gzip')
            response.end(bytes)
          } catch (error) {
            if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return next()
            next(error)
          }
        })
      },
    }, agentApi()],
    preview: { headers: securityHeaders },
    server: { headers: securityHeaders },
    build: {
      copyPublicDir: false,
      // Modern browsers preload modules natively; older browsers still follow the import graph.
      modulePreload: { polyfill: false },
      minify: 'terser',
      terserOptions: { ecma: 2020, compress: { passes: 3 }, format: { comments: false } },
      rollupOptions: {
        output: {
          // Avoid repeating long chunk names throughout lazy import dependency lists.
          entryFileNames: 'assets/[hash].js',
          chunkFileNames: 'assets/[hash].js',
          assetFileNames: 'assets/[hash][extname]',
          // Vite preloads dependencies. Avoid repeating transitive side-effect imports in each lazy entry.
          hoistTransitiveImports: false,
          onlyExplicitManualChunks: true,
          // Amortize import and compression overhead across small compatible chunks.
          experimentalMinChunkSize: 50_000,
          manualChunks(id) {
            // Keep the separately budgeted check form out of the parcel-map dependency cycle.
            if (id.endsWith('/components/PublicCheck.tsx')) return 'PublicCheck'
            if (/[/]node_modules[/]three[/]/.test(id)) return 'three3d'
            if (/[/]components[/](FacilityView\.tsx|facility3d[/])/.test(id)) return 'FacilityView'
            if (/[/]components[/](campusModel|officeLens|SiteLens|siteLens|PlantEditor|Orbit|plant)\.(ts|tsx|css)$/.test(id)) return 'site-model'
            if (/[/]components[/](mapFrame|discipline)\.ts$/.test(id) || /[/]components[/](BriefMap|InquiryMapUpdates|InquiryUpdateVisual)\.tsx$/.test(id) || id.endsWith('/engine/inquiryMap.ts') || /[/]components[/]inquiry(Map|Updates)\.css$/.test(id)) return 'map-overlays'
            if (/[/]components[/](LayoutEditor|FacilityEditor|Assumptions)\.tsx$/.test(id)) return 'layout-editors'
            if (/[/]components[/](ParcelMap|SurveyMaps)\.tsx$/.test(id) || /[/]engine[/](surveyMap|fieldMap|waterDesk)\.ts$/.test(id)) return 'parcel-maps'
            // Keep the survey and comparison views in a shared on-demand bundle.
            if (id.endsWith('/engine/surveyForm.ts') || /[/]components[/](SurveyDeliverable|SurveyForm|Report|DraftEditor|DraftMail|Inquiries|Comparison|InquirySources|InquiryContact|StakeholderPacket|LiveInquiryCall|UtilityFormDraft|UtilityGuidance|InquiryAnswerEvidence)\.tsx$/.test(id)) return 'survey-reports'
            // MapLibre and React both use the CommonJS helper. Keep login independent of the map.
            if (id.includes('commonjsHelpers.js') || /[/]node_modules[/](?:react|react-dom|scheduler)[/]/.test(id)) return 'react-runtime'
            if (id.endsWith('/maplibre-gl/dist/maplibre-gl.js')) return 'maplibre'
          },
        },
      },
    },
    test: { include: ['src/**/*.test.ts', 'server/**/*.test.ts', 'shared/**/*.test.ts'] },
  }
})
