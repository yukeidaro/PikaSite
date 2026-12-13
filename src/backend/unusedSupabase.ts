// PikaSite uses Supabase for sign-in and database rows only. The build points the realtime and storage
// packages here (vite.config.ts) so their code, about 22 kB gzipped, stays out of the page.
const unused = (): never => { throw new Error('Supabase realtime and storage are not bundled') }
export class RealtimeClient {
  setAuth() { /* Called on every token change; there is no socket to update. */ }
  channel = unused
  getChannels = () => []
  removeChannel = unused
  removeAllChannels = async () => []
}
export class StorageClient { from = unused }
export class StorageApiError extends Error {}
