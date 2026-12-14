import { useStore } from '@nanostores/react'
import { atom } from 'nanostores'
import { openPhoneStore } from '@/adapters/storage/phone-store'

import { type FiatCurrency, isFiatCurrency, PHONE_CURRENCY } from '@/i18n/currency'

// The currency the person picked in Menu, kept on this phone. Until they pick one, the phone's country
// chooses each time the app starts, so a move abroad follows the phone; a pick stays until they change it.

export const CURRENCY_STORE_ID = 'lunko-currency'
const storage = openPhoneStore(CURRENCY_STORE_ID)
const KEY = 'currency'

function readCurrency(): FiatCurrency {
  try {
    const saved = storage.getString(KEY)
    return isFiatCurrency(saved) ? saved : PHONE_CURRENCY
  } catch {
    return PHONE_CURRENCY
  }
}

export const $currency = atom<FiatCurrency>(readCurrency())

/** Keeps the person's pick; a code outside the list changes nothing. */
export function chooseCurrency(code: string): void {
  if (!isFiatCurrency(code)) return
  storage.set(KEY, code)
  $currency.set(code)
}

export function useCurrency(): FiatCurrency {
  return useStore($currency)
}
