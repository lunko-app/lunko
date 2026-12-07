import { describe, expect, it } from '@jest/globals'

import { marketWeather, weatherFreshness } from './market-weather'

describe('market colour', () => {
  it('reads the LIVING_COLORS examples', () => {
    expect(marketWeather(4.1)).toBe('sunny')
    expect(marketWeather(0.8)).toBe('calm')
    expect(marketWeather(-2.7)).toBe('cloudy')
    expect(marketWeather(-6.2)).toBe('rainy')
  })

  it('puts each boundary where the table does', () => {
    expect(marketWeather(3.0)).toBe('sunny')
    expect(marketWeather(2.99)).toBe('calm')
    expect(marketWeather(-1.49)).toBe('calm')
    expect(marketWeather(-1.5)).toBe('cloudy')
    expect(marketWeather(-4.99)).toBe('cloudy')
    expect(marketWeather(-5.0)).toBe('rainy')
  })

  it('crosses a boundary only with a margin of 0.3 points', () => {
    expect(marketWeather(3.1, 'calm')).toBe('calm')
    expect(marketWeather(3.3, 'calm')).toBe('sunny')
    expect(marketWeather(2.9, 'sunny')).toBe('sunny')
    expect(marketWeather(2.6, 'sunny')).toBe('calm')
    expect(marketWeather(-1.6, 'calm')).toBe('calm')
    expect(marketWeather(-1.9, 'calm')).toBe('cloudy')
    expect(marketWeather(-7, 'calm')).toBe('rainy')
  })

  it('goes quiet after an hour and disappears after a day', () => {
    const now = Date.parse('2026-12-07T12:00:00Z')
    expect(weatherFreshness('2026-12-07T11:30:00Z', now)).toBe('fresh')
    expect(weatherFreshness('2026-12-07T10:30:00Z', now)).toBe('quiet')
    expect(weatherFreshness('2026-12-06T11:00:00Z', now)).toBe('expired')
  })
})
