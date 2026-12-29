import '@fontsource-variable/anek-devanagari/wght.css'
import './styles.css'
import { registerSW } from 'virtual:pwa-register'
import { startApp } from './app.ts'

registerSW({ immediate: true })
void startApp()
