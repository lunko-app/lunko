// "Say hi" to Mia in the money the app is in: Mia answers this hello with a payment request on
// the same network, real money on mainnet and Practice money on devnet. The hello also names the
// language the person reads, and Mia picks the language of her script from it (C-113), so that the
// phone has something to translate. A plain 👋 or a typed "hi" still works; Mia then answers in
// real money when she can return it.

/** The hello as Mia reads it: the network, then the reader's language, if any (?lang=uk, ?lang=en-GB). */
const HELLO = /^lunko:\/\/hello\/(solana|solana-devnet)(?:\?lang=[A-Za-z]{2,3}(?:-[A-Za-z0-9]{1,8})*)?$/
const LANGUAGE = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{1,8})*$/

/** The hello for the app's network (devnet is Practice money, every other network real money). */
export function botHello(clusterId: string, readerLanguage?: string): string {
  const hello = clusterId === 'solana:devnet' ? 'lunko://hello/solana-devnet' : 'lunko://hello/solana'
  return readerLanguage && LANGUAGE.test(readerLanguage) ? `${hello}?lang=${readerLanguage}` : hello
}

/** Whether a message is the hello above; the chat shows it as 👋. */
export function isBotHello(text: string): boolean {
  return HELLO.test(text.trim())
}
