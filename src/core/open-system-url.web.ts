import { openUrl } from '@tauri-apps/plugin-opener'
import { Linking } from 'react-native'

import { insideDesktopShell } from '@/adapters/storage/local-store'

// The desktop shell opens no second window, so the web build's `window.open` would do nothing
// there. Inside the shell a checked address goes to the system's own browser through the opener
// plugin, whose scope allows https pages only (desktop/src-tauri/capabilities). In a plain browser
// the page opens in a new tab, as before.

/** Hands an address the caller has already checked to the system's browser. */
export async function openSystemUrl(url: string): Promise<void> {
  if (insideDesktopShell()) await openUrl(url)
  else await Linking.openURL(url)
}
