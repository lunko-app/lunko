import { importPKCS8, SignJWT } from 'jose'

import type { emptyWake, WakeAnswer } from './notification-signal.ts'

export interface WakeConfig {
  client: { project: string; appId: string; sender: string; key: string }
  issuer: string
  signingPem: string
}

export function wakeConfig(env: NodeJS.ProcessEnv): WakeConfig | null {
  if (env.NOTIFICATIONS === undefined || env.NOTIFICATIONS === 'off') return null
  if (env.NOTIFICATIONS !== 'on' || env.DEVICES !== 'on') throw new Error('Notifications require the devices registry')
  const project = env.FCM_PROJECT_ID?.trim()
  const sender = env.FCM_SENDER_ID?.trim()
  const appId = env.FCM_ANDROID_APP_ID?.trim()
  const key = env.FCM_ANDROID_CLIENT_KEY?.trim()
  const issuer = env.FCM_SERVICE_EMAIL?.trim()
  const signingPem = env.FCM_SERVICE_PRIVATE_KEY?.replaceAll('\\n', '\n')
  if (
    !project ||
    !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(project) ||
    !sender ||
    !/^\d{5,20}$/.test(sender) ||
    !appId ||
    !appId.startsWith('1:' + sender + ':android:') ||
    !key ||
    !/^AIza[\w-]{35}$/.test(key) ||
    !issuer ||
    !issuer.endsWith('@' + project + '.iam.gserviceaccount.com') ||
    !signingPem ||
    !signingPem.includes('BEGIN PRIVATE KEY')
  )
    throw new Error('Incomplete notification configuration')
  return { client: { project, sender, appId, key }, issuer, signingPem }
}

/** One server-side credential, one scope. No provider body ever reaches a log or a caller. */
export function wakeSender(config: WakeConfig, request: typeof fetch = fetch) {
  const endpoint = 'https://oauth2.googleapis.com/token'
  const scope = 'https://www.googleapis.com/auth/firebase.messaging'
  let cached: { value: string; until: number } | undefined
  let pending: Promise<string> | undefined
  async function issue() {
    const signing = await importPKCS8(config.signingPem, 'RS256')
    const assertion = await new SignJWT({ scope })
      .setProtectedHeader({ alg: 'RS256' })
      .setIssuer(config.issuer)
      .setAudience(endpoint)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(signing)
    const res = await request(endpoint, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
    })
    if (!res.ok) throw new Error('Wake authorization failed')
    const body = (await res.json()) as { access_token?: string; expires_in?: number }
    if (!body.access_token || typeof body.access_token !== 'string') throw new Error('Invalid wake authorization')
    cached = {
      value: body.access_token,
      until: Date.now() + Math.max(0, Math.min(3600, Number(body.expires_in) || 0) - 90) * 1000,
    }
    return cached.value
  }
  return async (payload: ReturnType<typeof emptyWake>): Promise<WakeAnswer> => {
    const token =
      cached && cached.until > Date.now()
        ? cached.value
        : await (pending ??= issue().finally(() => {
            pending = undefined
          }))
    const res = await request('https://fcm.googleapis.com/v1/projects/' + config.client.project + '/messages:send', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    })
    if (res.status === 404) {
      // Only FCM's own error code says the installation is gone; a 404 for a wrong project says nothing about it.
      const body = (await res.json().catch(() => null)) as {
        error?: { details?: { errorCode?: unknown }[] }
      } | null
      if (body?.error?.details?.some((detail) => detail?.errorCode === 'UNREGISTERED')) return 'gone'
      throw new Error('Wake delivery failed')
    }
    await res.body?.cancel()
    if (res.status === 401) cached = undefined
    if (!res.ok) throw new Error('Wake delivery failed')
    return 'sent'
  }
}
