import { lazyRetry } from './lazyRetry'
import { WorkspaceBoundary } from './components/ui'
import 'maplibre-gl/dist/maplibre-gl.css'

const Conversation = lazyRetry(() => import('./components/Conversation'))
const App = lazyRetry(() => import('./App'))
export default function Workspace() {
  return <WorkspaceBoundary>{new URLSearchParams(location.search).get('workspace') === 'research' ? <Conversation /> : <App />}</WorkspaceBoundary>
}
