// polyfill.web.js — the web build's twin of polyfill.js. The browser's own WebCrypto is used as it is
// (react-native-quick-crypto is native only). Inside the desktop shell, requests to Lunko Edge go
// through the shell's HTTP client (src/desktop/edge-fetch.ts).
import { routeEdgeThroughShell } from './src/desktop/edge-fetch'

routeEdgeThroughShell()
