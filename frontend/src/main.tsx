import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import AccountGate from './components/AccountGate'
import { ErrorBoundary } from './components/ErrorBoundary'
import './styles.css'
import './account.css'

createRoot(document.getElementById('root')!).render(<StrictMode><ErrorBoundary><AccountGate /></ErrorBoundary></StrictMode>)
