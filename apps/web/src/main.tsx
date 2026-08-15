import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import { AppProvider } from './store/AppContext'
import './styles/tokens.css'
import './styles/global.css'
/*
 * 全站玻璃层放在最后一个 import —— ES 模块按声明顺序求值，组件 CSS 是通过
 * 上面的 `./App` 这条链先被注入的，所以这一句保证玻璃材质稳定地压过它们。
 * 顺序有意义，别调换。
 */
import './styles/glass.css'

const container = document.getElementById('root')
if (!container) throw new Error('#root not found')

ReactDOM.createRoot(container).render(
  <React.StrictMode>
    <AppProvider>
      <App />
    </AppProvider>
  </React.StrictMode>,
)
