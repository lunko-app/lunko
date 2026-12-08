// "Say hi" to Mia in the money the app is in: Mia answers this hello with a payment request on
// the same network, real money on mainnet and Practice money on devnet. A plain 👋 or a typed
// "hi" still works; Mia then answers in real money when she can return it.

const HELLO = /^lunko:\/\/hello\/(solana|solana-devnet)$/

/** The hello for the app's network: devnet is Practice money, every other network real money. */
export function botHello(clusterId: string): string {
  return clusterId === 'solana:devnet' ? 'lunko://hello/solana-devnet' : 'lunko://hello/solana'
}

/** Whether a message is the hello above; the chat shows it as 👋. */
export function isBotHello(text: string): boolean {
  return HELLO.test(text.trim())
}
