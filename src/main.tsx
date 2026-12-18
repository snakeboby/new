import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { registerSW } from 'virtual:pwa-register'
import { AppProvider } from './store/AppContext'
import { ToastProvider } from './components/Toast'
import { App } from './App'
import { applyTextSize, loadTextSize } from './lib/textSize'
import './styles.css'

applyTextSize(loadTextSize())
registerSW({ immediate: true })

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppProvider>
      <ToastProvider>
        <App />
      </ToastProvider>
    </AppProvider>
  </StrictMode>,
)