import { atom } from 'nanostores'

/** A token the person chose in the Lens to send to Mia, by mint; her chat sends it once and clears it. */
export const $cardForMia = atom<string | null>(null)
