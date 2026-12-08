import { lazy } from 'react'
import { WorkspaceBoundary } from './components/ui'
import 'maplibre-gl/dist/maplibre-gl.css'

const Conversation = lazy(() => import('./components/Conversation'))
const App = lazy(() => import('./App'))
export default function Workspace() {
  return <WorkspaceBoundary>{new URLSearchParams(location.search).get('workspace') === 'research' ? <Conversation /> : <App />}</WorkspaceBoundary>
}
