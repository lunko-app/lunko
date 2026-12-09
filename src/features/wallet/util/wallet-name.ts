// The wallet's name as a person reads it. Mobile Wallet Adapter hands over an account label that is
// sometimes a slug ("phantom-wallet"): that is service text (B-09), so a slug becomes the wallet's
// name ("Phantom"). A label a wallet or a person wrote in words stays as it is.

const SLUG = /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/

export function walletName(label: string | undefined | null, fallback: string): string {
  const value = label?.trim()
  if (!value) return fallback
  if (!SLUG.test(value)) return value
  const words = value.split(/[-_]/)
  if (words.length > 1 && words[words.length - 1] === 'wallet') words.pop()
  return words.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(' ')
}
