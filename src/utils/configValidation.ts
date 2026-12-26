import type { Column, NowOffset, ViewType } from '@/types';
import { ADDRESS_TOKENS } from '@utils/format';

const PREFIX = '[crumb-widget]';
const VIEWS: readonly ViewType[] = ['list', 'map', 'both'];
const COLUMNS: readonly Column[] = ['time', 'distance', 'name', 'location', 'address', 'service_body', 'formats'];

function warn(field: string, value: unknown, expected: string, fallback: unknown): void {
  console.warn(`${PREFIX} invalid ${field} (${JSON.stringify(value)}); expected ${expected}. Using ${JSON.stringify(fallback)}.`);
}

const isPositive = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;
const isNonNegative = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
// Positive finite number (fixed radius) or negative integer (BMLT auto-radius: find ~N meetings).
const isRadius = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v !== 0 && (v > 0 || Number.isInteger(v));

export function validView(value: unknown, fallback: ViewType): ViewType {
  if (value == null) return fallback;
  if (typeof value === 'string' && (VIEWS as readonly string[]).includes(value)) return value as ViewType;
  warn('view', value, "'list', 'map', or 'both'", fallback);
  return fallback;
}

export function validPositive(field: string, value: unknown, fallback: number): number {
  if (value == null) return fallback;
  if (isPositive(value)) return value;
  warn(field, value, 'a positive number', fallback);
  return fallback;
}

export function validRadius(field: string, value: unknown, fallback: number): number {
  if (value == null) return fallback;
  if (isRadius(value)) return value;
  warn(field, value, 'a positive number or a negative integer for BMLT auto-radius', fallback);
  return fallback;
}

export function validNonNegative(field: string, value: unknown, fallback: number): number {
  if (value == null) return fallback;
  if (isNonNegative(value)) return value;
  warn(field, value, 'a non-negative number', fallback);
  return fallback;
}

export function validNowOffset(value: unknown, fallback: NowOffset): NowOffset {
  if (value == null) return fallback;
  if (value === 'duration' || isNonNegative(value)) return value;
  warn('nowOffset', value, "a non-negative number or 'duration'", fallback);
  return fallback;
}

export function validHeight(value: unknown): number | undefined {
  if (value == null) return undefined;
  if (isPositive(value)) return value;
  warn('height', value, 'a positive number', 'auto');
  return undefined;
}

export function validDistanceUnit(value: unknown, fallback: 'mi' | 'km'): 'mi' | 'km' {
  if (value == null) return fallback;
  if (value === 'mi' || value === 'km') return value;
  warn('distanceUnit', value, "'mi' or 'km'", fallback);
  return fallback;
}

export function validDistanceOptions(value: unknown, fallback: number[]): number[] {
  if (value == null) return [...fallback];
  if (Array.isArray(value) && value.length > 0 && value.every(isPositive)) return value;
  warn('distanceOptions', value, 'a non-empty array of positive numbers', fallback);
  return [...fallback];
}

export function validColumns(value: unknown, fallback: Column[]): Column[] {
  if (value == null) return [...fallback];
  if (Array.isArray(value) && value.length > 0 && value.every((x): x is Column => (COLUMNS as readonly string[]).includes(x as string))) {
    return value;
  }
  warn('columns', value, `a non-empty array of ${COLUMNS.join('|')}`, fallback);
  return [...fallback];
}

export function validDarkMode(value: unknown, fallback: 'auto' | true | false): 'auto' | true | false {
  if (value == null) return fallback;
  if (typeof value === 'boolean' || value === 'auto') return value;
  if (value === '1' || value === 'true') return true;
  if (value === '0' || value === 'false') return false;
  warn('darkMode', value, "true, false, or 'auto'", fallback);
  return fallback;
}

export function validDefaultDay(value: unknown): 'today' | undefined {
  if (value == null || value === '') return undefined;
  if (value === 'today') return 'today';
  warn('defaultDay', value, "'today'", undefined);
  return undefined;
}

export function validBoolean(field: string, value: unknown, fallback: boolean): boolean {
  if (value == null) return fallback;
  if (typeof value === 'boolean') return value;
  // WordPress serializes booleans as "1" / "0"
  if (value === '1' || value === 'true') return true;
  if (value === '0' || value === 'false') return false;
  warn(field, value, 'a boolean', fallback);
  return fallback;
}

/**
 * Validates `geolocationOnLoad`. Skipping the location request means loading the
 * full meeting list, so `false` is refused where that list is worldwide (the
 * aggregator with no service body).
 */
export function validGeolocationOnLoad(value: unknown, fallback: boolean, isUnscopedAggregator: boolean): boolean {
  const onLoad = validBoolean('geolocationOnLoad', value, fallback);
  if (!onLoad && isUnscopedAggregator) {
    warn('geolocationOnLoad', value, 'true on the aggregator unless a service body is set', true);
    return true;
  }
  return onLoad;
}

/** Validates the `addressFormat` template: at least one token, and only known ones. */
export function validAddressFormat(value: unknown): string | undefined {
  if (value == null || value === '') return undefined;
  const tokens = typeof value === 'string' ? [...value.matchAll(/\{(\w+)\}/g)].map((m) => m[1] ?? '') : [];
  if (tokens.length > 0 && tokens.every((token) => Object.hasOwn(ADDRESS_TOKENS, token))) return value as string;
  const known = Object.keys(ADDRESS_TOKENS).map((token) => `{${token}}`);
  warn('addressFormat', value, `a template using only ${known.join(', ')}`, undefined);
  return undefined;
}

/**
 * Validates an explicitly configured language code. Returns `undefined` for nullish
 * values so callers can fall back to `navigator.language`. Warns and returns
 * `undefined` for non-string or unsupported codes — those are user-facing config
 * mistakes worth flagging. Auto-detected `navigator.language` codes are not run
 * through this function, so unsupported browser locales fall back silently.
 */
export function validLanguage(value: unknown, supported: readonly string[]): string | undefined {
  if (value == null) return undefined;
  if (typeof value !== 'string') {
    warn('language', value, 'a string', 'auto-detect');
    return undefined;
  }
  const base = (value.split('-')[0] ?? '').toLowerCase();
  if (!supported.includes(base)) {
    warn('language', value, `one of ${supported.join(', ')}`, 'auto-detect');
    return undefined;
  }
  return value;
}

export function validServerUrl(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0) {
    return '';
  }
  if (!URL.canParse(value)) {
    warn('serverUrl', value, 'a valid URL', '');
    return '';
  }
  return value;
}

/**
 * Validates the optional `updateUrl` template. Accepts any non-empty string with at least one
 * `{...}` token — the template is only useful if it interpolates something. Validating the
 * template *after* substitution would require a sample meeting, so we do a structural check
 * here and let the runtime decide whether the substituted URL is something the browser will
 * follow (http(s)/mailto/etc).
 */
export function validUpdateUrl(value: unknown): string | undefined {
  if (value == null) return undefined;
  if (typeof value !== 'string' || value.trim().length === 0) {
    warn('updateUrl', value, 'a non-empty URL template string', undefined);
    return undefined;
  }
  if (!/\{\w+\}/.test(value)) {
    warn('updateUrl', value, 'a URL template containing at least one {token} (e.g. {meeting_id})', undefined);
    return undefined;
  }
  return value;
}

export function validQuery(value: unknown): string | undefined {
  if (value == null) return undefined;
  if (typeof value !== 'string' || value.trim().length === 0) {
    warn('query', value, 'a non-empty BMLT query string', undefined);
    return undefined;
  }
  return value.trim().replace(/^[?&]+/, '');
}

function parsePositiveIntList(value: string): number[] {
  if (!value) return [];
  return value
    .split(',')
    .map((s) => parseInt(s.trim(), 10))
    .filter((n) => Number.isFinite(n) && n > 0);
}

export function parseServiceBodyIds(value: string): number[] {
  return parsePositiveIntList(value);
}

export function parseFormatIds(value: string): number[] {
  return parsePositiveIntList(value);
}

export function parseFormatKeys(value: string): string[] {
  if (!value) return [];
  return value
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

export function validFormatKeys(value: unknown, fallback: string[], field = 'formats'): string[] {
  if (value == null) return [...fallback];
  if (Array.isArray(value) && value.every((x) => typeof x === 'string' && x.trim().length > 0)) {
    return (value as string[]).map((s) => s.trim());
  }
  warn(field, value, 'an array of non-empty strings', fallback);
  return [...fallback];
}
