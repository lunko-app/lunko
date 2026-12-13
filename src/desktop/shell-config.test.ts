import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from '@jest/globals'

// The desktop shell's own settings, read as files: what the window may call, which addresses the
// shell will fetch or open for it, and what the content security policy lets the window run.

const SHELL = join(__dirname, '..', '..', 'desktop', 'src-tauri')
const read = (name: string) => readFileSync(join(SHELL, name), 'utf8')

type Permission = string | { identifier: string; allow?: { url: string }[] }

const capabilities = JSON.parse(read('capabilities/main.json')) as { permissions: Permission[]; windows: string[] }
const config = JSON.parse(read('tauri.conf.json')) as {
  app: { security: { csp: Record<string, string>; freezePrototype: boolean }; withGlobalTauri: boolean }
  plugins: { http?: { scopeRedirects?: boolean } }
}
const identifiers = capabilities.permissions.map((item) => (typeof item === 'string' ? item : item.identifier))
const scopeOf = (identifier: string) =>
  capabilities.permissions.flatMap((item) =>
    typeof item !== 'string' && item.identifier === identifier ? (item.allow ?? []).map((entry) => entry.url) : [],
  )

describe('the desktop shell', () => {
  it('lets the window call its secret store, Edge, the system browser and closing, nothing else', () => {
    expect(capabilities.windows).toEqual(['main'])
    expect(identifiers.sort()).toEqual(
      [
        'allow-secure-kv-clear',
        'allow-secure-kv-delete',
        'allow-secure-kv-get',
        'allow-secure-kv-set',
        'core:event:allow-listen',
        'core:event:allow-unlisten',
        'core:window:allow-destroy',
        'http:default',
        'opener:allow-open-url',
      ].sort(),
    )
  })

  it('fetches Lunko Edge only, and follows no redirect out of that scope', () => {
    expect(scopeOf('http:default')).toEqual(['https://lunko-edge.vercel.app/*'])
    expect(config.plugins.http?.scopeRedirects).toBe(true)
  })

  it('keeps no cookie jar: the HTTP plugin is built without its cookies feature', () => {
    const line = read('Cargo.toml')
      .split('\n')
      .find((text) => text.startsWith('tauri-plugin-http'))
    expect(line).toContain('default-features = false')
    expect(line).not.toContain('cookies')
  })

  it('opens https pages only, in the system browser, never with a program the window names', () => {
    const scope = capabilities.permissions.find(
      (item): item is Exclude<Permission, string> =>
        typeof item !== 'string' && item.identifier === 'opener:allow-open-url',
    )
    expect(scope?.allow).toEqual([{ url: 'https://*' }])
    expect(identifiers).not.toContain('opener:default')
    expect(read('src/lib.rs')).toContain('open_js_links_on_click(false)')
  })

  it('runs only its own scripts and connects only to its own bridge', () => {
    const { csp, freezePrototype } = config.app.security
    expect(csp['script-src']).toBe("'self'")
    expect(csp['connect-src']).toBe("'self' ipc: http://ipc.localhost")
    expect(Object.values(csp).join(' ')).not.toContain('unsafe-eval')
    expect(freezePrototype).toBe(true)
    expect(config.app.withGlobalTauri).toBe(false)
  })
})
