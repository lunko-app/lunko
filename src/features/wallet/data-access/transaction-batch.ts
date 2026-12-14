// The Activity list reads one transaction per row. Rows drawn together ask in the same moment, so their
// reads go out as one JSON-RPC batch: one request instead of one per row. Lunko Edge takes up to
// 20 calls in a batch, so a longer list goes out in parts of 20.

export const MAX_BATCH = 20

type Fetch = (
  url: string,
  init: { body: string; headers: Record<string, string>; method: 'POST' },
) => Promise<{
  json(): Promise<unknown>
  ok: boolean
  status: number
}>

interface Waiting {
  reject: (error: unknown) => void
  resolve: (value: unknown) => void
  signature: string
}

const waiting = new Map<string, Waiting[]>()

/**
 * The `getTransaction` answer (jsonParsed, confirmed) for one signature, read together with every other
 * read asked for in the same moment from the same address.
 */
export function readTransaction(url: string, signature: string, fetchOnce: Fetch = fetch): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let list = waiting.get(url)
    if (!list) {
      list = []
      waiting.set(url, list)
      setTimeout(() => {
        const asked = waiting.get(url) ?? []
        waiting.delete(url)
        for (let start = 0; start < asked.length; start += MAX_BATCH) {
          void sendBatch(url, asked.slice(start, start + MAX_BATCH), fetchOnce)
        }
      }, 0)
    }
    list.push({ reject, resolve, signature })
  })
}

async function sendBatch(url: string, part: Waiting[], fetchOnce: Fetch): Promise<void> {
  try {
    const response = await fetchOnce(url, {
      body: JSON.stringify(
        part.map((item, index) => ({
          id: index,
          jsonrpc: '2.0',
          method: 'getTransaction',
          // Version 1 is the newest the network serves; asking for less makes the RPC refuse a newer transaction.
          params: [
            item.signature,
            { commitment: 'confirmed', encoding: 'jsonParsed', maxSupportedTransactionVersion: 1 },
          ],
        })),
      ),
      headers: { 'content-type': 'application/json' },
      method: 'POST',
    })
    if (!response.ok) throw new Error(`The network answered ${response.status}.`)
    const answers = await response.json()
    if (!Array.isArray(answers)) throw new Error('The network did not answer the batch.')
    const byId = new Map<unknown, { error?: { message?: unknown }; result?: unknown }>()
    for (const answer of answers) {
      if (answer && typeof answer === 'object') byId.set((answer as { id?: unknown }).id, answer)
    }
    part.forEach((item, index) => {
      const answer = byId.get(index)
      if (!answer) item.reject(new Error('The network left a read unanswered.'))
      else if (answer.error) item.reject(new Error(String(answer.error.message ?? 'The network refused a read.')))
      else item.resolve(answer.result ?? null)
    })
  } catch (error) {
    for (const item of part) item.reject(error)
  }
}
