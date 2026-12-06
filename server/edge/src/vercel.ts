// Vercel entry: the same Edge app as `main.ts`, served as one Node function. Configuration is read
// once per instance; in production a missing secret stops the instance instead of serving.

import type { IncomingMessage, ServerResponse } from 'node:http'

import { createEdgeApp } from './app.ts'
import { loadConfig } from './config.ts'

const app = createEdgeApp(loadConfig())

export default function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  return app.handle(req, res)
}
