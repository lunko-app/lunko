// The tick under a risk line confirms that very line: a person confirms a danger themselves (A-11). When
// the line changes — the signals load, fail to load or change — the tick goes away and the person
// decides again for what is now on screen, even if the line later turns back.

export interface RiskTick<Line> {
  /** The risk line the tick belongs to. */
  line: Line
  given: boolean
}

/** The tick for the line now on screen: the same tick while the line stays, an empty one once it changes. */
export function tickFor<Line>(tick: RiskTick<Line>, line: Line): RiskTick<Line> {
  return Object.is(tick.line, line) ? tick : { given: false, line }
}
