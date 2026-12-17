import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App.jsx'
import Dialogos from './components/Dialogos.jsx'
import { AuthProvider } from './auth.jsx'
import './styles.css'
import { registrarAppCaseta } from './appCaseta'

registrarAppCaseta()

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <App />
        <Dialogos />
      </AuthProvider>
    </BrowserRouter>
  </React.StrictMode>,
)
