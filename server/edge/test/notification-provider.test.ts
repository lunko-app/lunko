// What Google answers to one empty signal (src/notification-provider.ts), on a fake transport: no request leaves.
import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { test } from 'node:test'

import { wakeSender, type WakeConfig } from '../src/notification-provider.ts'
import { emptyWake } from '../src/notification-signal.ts'

const config: WakeConfig = {
  client: { project: 'lunko-test', appId: '1:123456:android:abc', sender: '123456', key: 'client' },
  issuer: 'relay@lunko-test.iam.gserviceaccount.com',
  signingPem: generateKeyPairSync('rsa', { modulusLength: 2048 })
    .privateKey.export({ format: 'pem', type: 'pkcs8' })
    .toString(),
}
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

function sender(answer: () => Response) {
  const asked: string[] = []
  const send = wakeSender(config, async (input) => {
    const url = String(input)
    asked.push(new URL(url).hostname)
    if (url.startsWith('https://oauth2.googleapis.com/')) return json(200, { access_token: 'access', expires_in: 3600 })
    return answer()
  })
  return { send, asked }
}

test('an installation Google no longer knows is gone; every other refusal may pass and throws', async () => {
  const unregistered = {
    error: {
      code: 404,
      status: 'NOT_FOUND',
      details: [{ '@type': 'type.googleapis.com/google.firebase.fcm.v1.FcmError', errorCode: 'UNREGISTERED' }],
    },
  }
  assert.equal(await sender(() => json(200, { name: 'projects/lunko-test/messages/1' })).send(emptyWake('t')), 'sent')
  const gone = sender(() => json(404, unregistered))
  assert.equal(await gone.send(emptyWake('t')), 'gone')
  assert.deepEqual(gone.asked, ['oauth2.googleapis.com', 'fcm.googleapis.com'])
  // A 404 without FCM's code (a wrong project, say) drops nobody's registration.
  await assert.rejects(sender(() => json(404, { error: { code: 404, status: 'NOT_FOUND' } })).send(emptyWake('t')))
  await assert.rejects(sender(() => new Response('not json', { status: 404 })).send(emptyWake('t')))
  await assert.rejects(sender(() => json(503, { error: { code: 503 } })).send(emptyWake('t')), /Wake delivery failed/)
  await assert.rejects(sender(() => json(429, { error: { code: 429 } })).send(emptyWake('t')), /Wake delivery failed/)
})
