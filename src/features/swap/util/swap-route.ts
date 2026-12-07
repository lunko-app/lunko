/**
 * The venues a swap goes through, as the provider names them, for the line under the network's info.
 * The route is shown before signing (CLAIMS section 8). An order priced by quote lists no venues: it
 * goes through DFlow, and the line says so.
 */
export function routeOf(venues: readonly string[]): string {
  const unique = [...new Set(venues.map((venue) => venue.trim()).filter((venue) => venue.length > 0))]
  return unique.length > 0 ? unique.join(', ') : 'DFlow'
}
