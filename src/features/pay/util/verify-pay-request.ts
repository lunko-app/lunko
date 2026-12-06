import { getBase58Encoder, getPublicKeyFromAddress, type SignatureBytes, verifySignature } from '@solana/kit'

import { type PayRequest, proofText } from './pay-request'

/** True when `proof` is the recipient wallet's signature over the request's fields (FINANCE check 1, H-02). */
export async function verifyRequestProof(request: PayRequest): Promise<boolean> {
  try {
    const signature = getBase58Encoder().encode(request.proof)
    if (signature.length !== 64) return false
    const key = await getPublicKeyFromAddress(request.recipient)
    return await verifySignature(key, signature as SignatureBytes, new TextEncoder().encode(proofText(request)))
  } catch {
    return false
  }
}
