import { describe, test, expect } from 'vitest';
import { coverageViewbox, likelyCountry } from '@utils/searchArea';

const area = (west: number, south: number, east: number, north: number) => ({
  nw_corner_longitude: west,
  nw_corner_latitude: north,
  se_corner_longitude: east,
  se_corner_latitude: south
});

describe('coverageViewbox', () => {
  test('returns west, south, east, north with some padding', () => {
    expect(coverageViewbox(area(6, 47.5, 15, 55))).toEqual([5.5, 47, 15.5, 55.5]);
  });

  test('stays within valid coordinates', () => {
    expect(coverageViewbox(area(150, -89.9, 179.9, -60))).toEqual([149.5, -90, 180, -59.5]);
  });

  test('is undefined for a worldwide, reversed, or missing area', () => {
    expect(coverageViewbox(area(-170, -50, 175, 65))).toBeUndefined();
    expect(coverageViewbox(area(10, 40, 5, 50))).toBeUndefined();
    expect(coverageViewbox(area(NaN, NaN, NaN, NaN))).toBeUndefined();
  });
});

describe('likelyCountry', () => {
  test.each([
    ['www.na.de', 'en-US', 'de'],
    ['ukna.org.uk', 'en-US', 'gb'],
    ['na.org', 'de-AT', 'at'],
    ['na.org', 'zh-Hant-TW', 'tw'],
    ['na.io', 'it-IT', 'it'],
    ['na.eu', 'fr-FR', 'fr'],
    ['localhost', 'en-US', 'us'],
    ['192.168.1.20', 'sv-SE', 'se'],
    ['na.org', 'de', undefined],
    ['na.org', 'es-419', undefined]
  ])('%s with %s is %s', (hostname, language, expected) => {
    expect(likelyCountry(hostname, language)).toBe(expected);
  });
});
