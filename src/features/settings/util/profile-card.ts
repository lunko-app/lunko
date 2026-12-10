// How the Menu's card of the person fits a long name (T-216): beside the picture while the name is
// short and the text is the normal size; under the picture, across the whole card, when the name or
// the @name is long or the text is large. Either way the name takes up to two lines and shrinks a
// little before it would end in "…", and the pencil beside it stays in its place.

/** A name longer than this goes under the picture. */
export const NAME_BESIDE_PICTURE = 20

/** So does a name whose @name is longer than this, after the @: its line has less room beside it. */
export const HANDLE_BESIDE_PICTURE = 15

/** The name and the @name shrink to fit, to three quarters of their size at the least. */
export const NAME_LEAST_SHRINK = 0.75

/** `me` as the card shows it: the name, or the @name alone while there is no name. */
export function nameUnderPicture(me: { handleLine?: string; title: string }, largeText: boolean): boolean {
  const handle = me.handleLine ?? me.title
  return largeText || [...me.title].length > NAME_BESIDE_PICTURE || handle.length - 1 > HANDLE_BESIDE_PICTURE
}
