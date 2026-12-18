import { createHash } from 'node:crypto'

import { keySubject, SIGNED_MESSAGE } from './auth.ts'
import type { DeviceRouteDeps } from './device-routes.ts'
import { HttpError, readBodyBytes, readJsonBody, sendJson } from './http.ts'
import { onlyFields } from './name-lookup.ts'
import type { WakeConfig } from './notification-provider.ts'
import { relaySignal, type emptyWake, type WakeAnswer } from './notification-signal.ts'
import type { WakeRegistry } from './notification-store.ts'
import type { Route } from './route.ts'

type Dependencies = Pick<DeviceRouteDeps, 'signedKey' | 'spendChallenge' | 'deviceAccount' | 'names'> & {
  store: WakeRegistry
  client: WakeConfig['client']
  send: (payload: ReturnType<typeof emptyWake>) => Promise<WakeAnswer | void>
  now: () => number
}

export function notificationRoutes(deps: Dependencies): Route[] {
  const { store, client, send, now, signedKey, spendChallenge, deviceAccount, names } = deps
  return [
    {
      method: 'POST',
      name: '/devices/notifications',
      pattern: /^\/devices\/notifications$/,
      async handler({ req, res }) {
        const data = onlyFields(await readJsonBody(req, 8192), [
          'action',
          'route',
          'key',
          'token',
          'nonce',
          'publicKey',
          'signature',
        ])
        const { route, key, token } = data
        // 1.3.0 (10) signs the action but does not name it in the body. The signature covers the action, so the
        // text the key signed says which one it is; an unsigned guess ends at the signature check below.
        const signs = (guess: 'config') => {
          try {
            signedKey(data, (n) => SIGNED_MESSAGE.notifications(guess, '', n))
            return true
          } catch {
            return false
          }
        }
        const action = data.action ?? (token !== undefined ? 'enable' : signs('config') ? 'config' : 'disable')
        const invalid = () => new HttpError(400, 'invalid_registration', 'Invalid registration')
        if (action !== 'enable' && action !== 'disable' && action !== 'config') throw invalid()
        let payload = ''
        if (action === 'enable') {
          if (
            typeof route !== 'string' ||
            !/^[a-f0-9]{64}$/.test(route) ||
            typeof key !== 'string' ||
            !/^[a-f0-9]{64}$/.test(key) ||
            typeof token !== 'string' ||
            !/^[A-Za-z0-9._:-]{32,4096}$/.test(token)
          )
            throw invalid()
          payload = createHash('sha256').update([route, key, token].join('\n')).digest('hex')
        } else if (route !== undefined || key !== undefined || token !== undefined) throw invalid()
        const { publicKey, nonce } = signedKey(data, (n) => SIGNED_MESSAGE.notifications(action, payload, n))
        await spendChallenge(nonce)
        const account = await deviceAccount(publicKey)
        const subject = keySubject(publicKey)
        res.setHeader('cache-control', 'private, no-store')
        if (action === 'disable') {
          await store.drop(subject)
        } else {
          if ((await names.nameOf(account)) === null) throw new HttpError(403, 'no_name', 'Sign in first')
          if (action === 'config') return sendJson(res, 200, { client })
          if (!(await store.put(subject, route as string, Buffer.from(key as string, 'hex'), token as string))) {
            throw new HttpError(409, 'device_required', 'Finish setting up this device')
          }
        }
        sendJson(res, 200, { ok: true })
      },
    },
    {
      method: 'POST',
      name: '/notifications/wake/:route',
      pattern: /^\/notifications\/wake\/([a-f0-9]{64})$/,
      async handler({ req, res, params }) {
        const header = (name: string) => {
          const value = req.headers[name]
          return typeof value === 'string' ? value : ''
        }
        const raw = await readBodyBytes(req, 4096)
        const outcome = await relaySignal(
          store,
          params[0] ?? '',
          { id: header('webhook-id'), timestamp: header('webhook-timestamp'), signature: header('webhook-signature') },
          raw,
          now(),
          send,
        )
        // A route Edge no longer keeps: the messaging server deletes the registration, with the conversation topics
        // it holds for it, once every try of a delivery got 404 or 410. Only someone who holds the route learns this.
        if (outcome === 'gone') return sendJson(res, 410, { ok: false })
        // Identical reply for a stale, badly signed or already consumed delivery.
        sendJson(res, 200, { ok: true })
      },
    },
  ]
}
