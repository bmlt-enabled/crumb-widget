/**
 * Hints that help the Nominatim address search pick the right place when the text
 * alone is ambiguous: "10115" is a postcode in Berlin, New York, and Santo Domingo.
 * Every hint is a preference. A place outside it must still be findable.
 */
import type { CoverageArea } from 'bmlt-query-client';

/** [west, south, east, north] */
export type Viewbox = [number, number, number, number];

/** Beyond this the server covers too much of the world for its area to say anything. */
const MAX_LONGITUDE_SPAN = 90;
const MAX_LATITUDE_SPAN = 45;

/** Room around the outermost meetings, in degrees (roughly 50 km). */
const PADDING = 0.5;

/** Country domains that are widely used for sites with no link to the country. */
const GENERIC_COUNTRY_DOMAINS = new Set(['ai', 'cc', 'co', 'fm', 'gg', 'io', 'la', 'ly', 'me', 'sh', 'so', 'to', 'tv', 'ws']);

/** Two-letter domains that are not a country code, with the code to use, if there is one. */
const DOMAIN_COUNTRY_CODES: Record<string, string | undefined> = { uk: 'gb', eu: undefined, su: undefined };

/** The area a server's meetings cover, or undefined when it is unknown or too wide to help. */
export function coverageViewbox(area: CoverageArea): Viewbox | undefined {
  const [west, south, east, north] = [area.nw_corner_longitude, area.se_corner_latitude, area.se_corner_longitude, area.nw_corner_latitude];
  if (![west, south, east, north].every(Number.isFinite)) return undefined;
  const width = east - west;
  const height = north - south;
  if (width < 0 || height < 0 || width > MAX_LONGITUDE_SPAN || height > MAX_LATITUDE_SPAN) return undefined;
  return [Math.max(-180, west - PADDING), Math.max(-90, south - PADDING), Math.min(180, east + PADDING), Math.min(90, north + PADDING)];
}

/**
 * The visitor's likely country (ISO code, lower case): from the site's domain (`na.de`),
 * otherwise from the region in the browser language (`de-AT`).
 */
export function likelyCountry(hostname: string, browserLanguage: string): string | undefined {
  const suffix = hostname.toLowerCase().split('.').slice(1).pop() ?? '';
  if (/^[a-z]{2}$/.test(suffix) && !GENERIC_COUNTRY_DOMAINS.has(suffix)) {
    const country = suffix in DOMAIN_COUNTRY_CODES ? DOMAIN_COUNTRY_CODES[suffix] : suffix;
    if (country) return country;
  }
  return browserLanguage
    .split('-')
    .slice(1)
    .find((part) => /^[a-z]{2}$/i.test(part))
    ?.toLowerCase();
}
