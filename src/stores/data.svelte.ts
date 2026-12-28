import { get } from 'svelte/store';
import { SvelteMap } from 'svelte/reactivity';
import { BmltClient, BmltErrorType, Language, VenueType, Weekday } from 'bmlt-query-client';
import type { Meeting, Format, MeetingsWithFormats } from 'bmlt-query-client';
import { VENUE_TYPE } from '@/types';
import type { ProcessedMeeting } from '@/types';
import { formatTime, formatAddress, getTimeOfDay, isAggregatorServer, sortMeetings, normalizeVirtualLink } from '@utils/format';
import { geocodeViaGeoApi } from '@utils/geocode';
import type { GeocodeResult } from '@utils/geocode';
import { coverageViewbox, likelyCountry } from '@utils/searchArea';
import type { Viewbox } from '@utils/searchArea';
import { toViewerSchedule, viewerTimeZone } from '@utils/timezone';
import { config } from '@stores/config.svelte';
import { getLanguage, t } from '@stores/localization';

const PAGE_SIZE = 5000;

// Restrict the GetSearchResults response to only the meeting fields the widget
// actually reads. The BMLT `json` handler otherwise returns all ~44 fields per
// meeting (admin notes, contact info, world IDs, etc.), roughly doubling the
// payload vs what we render. Keep this in sync with field reads across the
// components/utils — notably countUniqueGroups (service_body_bigint,
// virtual_meeting_link, virtual_meeting_additional_info, latitude, longitude),
// processMeetings (format_shared_id_list, venue_type), and formatAddress
// (location_* fields). The top-level `formats` array (get_used_formats) is
// unaffected by data_field_key.
//
// `service_body_name` is requested here: modern BMLT servers (and the aggregator)
// now return it inline as a data_field_key, so the name arrives with the meeting
// and no extra request is needed. Older servers that predate that fix silently
// omit it; for those, resolveServiceBodyNames() below still resolves the name
// client-side from service_body_bigint as a fallback (a no-op when the name is
// already present).
//
// `source_id` is the meeting's id on its own root server, returned only by the
// aggregator (where id_bigint is the aggregator's id). The service-body update-form
// link needs it; ordinary root servers just omit it.
const MEETING_DATA_FIELDS = [
  'id_bigint',
  'source_id',
  'meeting_name',
  'weekday_tinyint',
  'start_time',
  'duration_time',
  'time_zone',
  'venue_type',
  'service_body_bigint',
  'service_body_name',
  'latitude',
  'longitude',
  'distance_in_miles',
  'format_shared_id_list',
  'virtual_meeting_link',
  'virtual_meeting_additional_info',
  'phone_meeting_number',
  'location_text',
  'location_street',
  'location_municipality',
  'location_sub_province',
  'location_province',
  'location_postal_code_1',
  'location_info',
  'comments',
  'email_contact'
].join(',');

type SearchParams = Parameters<BmltClient['searchMeetingsWithFormats']>[0];

const BMLT_LANGS = new Set<string>(Object.values(Language));

function bmltLanguageFor(widgetLang: string): Language | undefined {
  const [base = ''] = widgetLang.split('-');
  const lower = base.toLowerCase();
  return BMLT_LANGS.has(lower) ? (lower as Language) : undefined;
}

interface DataState {
  meetings: ProcessedMeeting[];
  formats: SvelteMap<string, Format>;
  loading: boolean;
  error: string | null;
}

export const dataState = $state<DataState>({
  meetings: [],
  formats: new SvelteMap(),
  loading: false,
  error: null
});

// Monotonic token for in-flight searches: every search bumps it, and a
// response only writes to dataState when no newer search has started since —
// the latest *search* wins, not whichever response happens to land last.
let activeRequest = 0;

function processMeetings(meetingsResp: Meeting[]): ProcessedMeeting[] {
  // Virtual finder mode: re-express every meeting's schedule in the viewer's
  // zone so the worldwide list reads in local time and sorts soonest-first.
  const viewerZone = config.virtual ? viewerTimeZone() : '';
  return meetingsResp.map((m) => {
    const weekday = Number(m.weekday_tinyint);
    const venueType = Number(m.venue_type);
    const formatIds = m.format_shared_id_list ? m.format_shared_id_list.split(',') : [];
    const resolvedFormats = formatIds.map((id) => dataState.formats.get(id.trim())).filter(Boolean) as Format[];
    const base: ProcessedMeeting = {
      ...m,
      weekday_tinyint: weekday,
      venue_type: venueType,
      formattedTime: formatTime(m.start_time),
      formattedAddress: formatAddress(m, config.addressFormat),
      timeOfDay: getTimeOfDay(m.start_time),
      resolvedFormats,
      isInPerson: venueType === VENUE_TYPE.IN_PERSON || venueType === VENUE_TYPE.HYBRID,
      isVirtual: venueType === VENUE_TYPE.VIRTUAL || venueType === VENUE_TYPE.HYBRID
    };

    // Only convert in virtual mode, and only when we know the meeting's own zone
    // and it differs from the viewer's. Overwriting weekday/start_time/time_zone
    // lets the existing sort, day-grouping, and "in progress" logic all operate
    // in local terms; the originals are preserved for display beneath.
    const sourceZone = m.time_zone || '';
    if (!config.virtual || !sourceZone || sourceZone === viewerZone) return base;
    const local = toViewerSchedule(weekday, m.start_time, sourceZone, viewerZone);
    if (!local) return base;
    return {
      ...base,
      weekday_tinyint: local.weekday,
      start_time: local.startTime,
      formattedTime: formatTime(local.startTime),
      timeOfDay: getTimeOfDay(local.startTime),
      time_zone: viewerZone,
      localConverted: true,
      originalStartTime: m.start_time,
      originalWeekday: weekday,
      originalTimeZone: sourceZone
    };
  });
}

// rawQuery() is a verbatim passthrough: unlike searchMeetingsWithFormats() it does
// not coerce BMLT's numeric fields, which the JSON interface returns as strings
// (latitude "34.05", published "1", …). Downstream code trusts the Meeting type's
// number fields as real numbers — e.g. latitude.toFixed() in the group key — so the
// raw path must coerce them itself to hand processMeetings() the same shape the
// structured path produces.
const toFloat = (v: unknown): number => (typeof v === 'number' ? v : parseFloat(v as string));
const toInt = (v: unknown): number => (typeof v === 'number' ? v : Number(v));
function normalizeRawMeetings(meetings: Meeting[]): Meeting[] {
  return meetings.map((m) => ({
    ...m,
    latitude: toFloat(m.latitude),
    longitude: toFloat(m.longitude),
    published: toInt(m.published),
    weekday_tinyint: toInt(m.weekday_tinyint),
    venue_type: toInt(m.venue_type)
  }));
}

// Fill in service_body_name from a GetServiceBodies lookup for any meeting the
// server did not supply one for. Used by the service_body column, the meeting
// detail panel, and the service body filter. Best-effort: if the lookup fails
// the names stay empty, exactly as they would have been anyway.
async function resolveServiceBodyNames(client: BmltClient, serverUrl: string, meetings: Meeting[]): Promise<void> {
  if (meetings.length === 0 || meetings.every((m) => m.service_body_name)) return;

  // Ask only for the service bodies actually referenced by the result set —
  // unfiltered, GetServiceBodies returns every body on the server (115 on a
  // typical region, ~1600 on the aggregator) to resolve a handful of names.
  const wanted = [...new Set(meetings.filter((m) => !m.service_body_name).map((m) => Number(m.service_body_bigint)))].filter((id) => Number.isFinite(id) && id > 0);
  if (wanted.length === 0) return;

  let bodies: Awaited<ReturnType<BmltClient['getServiceBodies']>>;
  try {
    bodies = await client.getServiceBodies({ services: wanted });
  } catch {
    return;
  }

  for (const b of bodies) cacheUpdateUrl(serverUrl, Number(b.id), b.meeting_update_url);

  const nameById = new Map(bodies.map((b) => [String(b.id), b.name]));
  for (const meeting of meetings) {
    if (meeting.service_body_name) continue;
    meeting.service_body_name = nameById.get(String(meeting.service_body_bigint)) ?? '';
  }
}

// Service body id → its `meeting_update_url` ('' when unset), keyed per server.
// Filled lazily when a meeting detail opens with no explicit updateUrl configured,
// or for free by resolveServiceBodyNames() when that lookup runs anyway. Storing the
// promise dedupes concurrent opens of meetings from the same body.
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- plain lookup cache, never rendered directly
const updateUrlCache = new Map<string, Promise<string>>();

function cacheUpdateUrl(serverUrl: string, serviceBodyId: number, url: string | undefined): void {
  updateUrlCache.set(`${serverUrl}|${serviceBodyId}`, Promise.resolve(url ?? ''));
}

/**
 * Resolves a service body's meeting update form URL via GetServiceBodies (one
 * body per request, cached for the session). Never rejects: a failed lookup
 * resolves to '' (so the button stays hidden) and is not cached, so a later open
 * can retry. The value is unvalidated server data — see buildServiceBodyUpdateUrl.
 */
export function getServiceBodyUpdateUrl(serverUrl: string, serviceBodyId: number): Promise<string> {
  if (!serverUrl || !Number.isFinite(serviceBodyId) || serviceBodyId <= 0) return Promise.resolve('');
  const key = `${serverUrl}|${serviceBodyId}`;
  const cached = updateUrlCache.get(key);
  if (cached) return cached;
  const pending = (async () => {
    try {
      const bodies = await new BmltClient({ serverURL: serverUrl }).getServiceBodies({ services: [serviceBodyId] });
      return bodies.find((b) => Number(b.id) === serviceBodyId)?.meeting_update_url ?? '';
    } catch {
      updateUrlCache.delete(key);
      return '';
    }
  })();
  updateUrlCache.set(key, pending);
  return pending;
}

function hasFormatKey(meeting: ProcessedMeeting, key: string): boolean {
  return meeting.resolvedFormats.some((f) => (f.key_string ?? '').trim().toUpperCase() === key);
}

// Quality filter for the virtual finder, mirroring na-meetings-near-me: drop
// area/service (administrative) meetings, and drop purely-virtual meetings that
// can't actually be joined (no valid link and no dial-in). Hybrid meetings have a
// physical venue, and temporarily-closed virtual meetings are kept with their
// info — both are exempt from the joinable check.
function filterVirtualMeetings(meetings: ProcessedMeeting[]): ProcessedMeeting[] {
  return meetings.filter((m) => {
    if (hasFormatKey(m, 'ASM')) return false; // Area Service Meeting / administrative
    const pureVirtual = m.venue_type === VENUE_TYPE.VIRTUAL;
    if (pureVirtual && !hasFormatKey(m, 'TC')) {
      const hasLink = !!normalizeVirtualLink(m.virtual_meeting_link ?? '');
      const hasPhone = !!(m.phone_meeting_number ?? '').trim();
      if (!hasLink && !hasPhone) return false;
    }
    return true;
  });
}

function applyFormatKeyLock(meetings: ProcessedMeeting[], formatKeys: string[]): ProcessedMeeting[] {
  if (formatKeys.length === 0) return meetings;
  const wanted = formatKeys.map((k) => k.toLowerCase());
  return meetings.filter((m) => {
    const have = new Set(m.resolvedFormats.map((f) => f.key_string.toLowerCase()));
    return wanted.every((k) => have.has(k));
  });
}

function buildRawQuery(rawBase: string, extras: Record<string, string>): string {
  // Crouton query_strings carried over often start with '&' (crouton appended
  // them to its own query); a leading '?' is common too. Strip either.
  const base = rawBase.replace(/^[?&]+/, '');
  const existing = new Set(
    base
      .split('&')
      .map((kv) => kv.split('=')[0])
      .filter(Boolean)
  );
  const additions = Object.entries(extras)
    .filter(([k]) => !existing.has(k))
    .map(([k, v]) => `${k}=${v}`);
  // rawQuery() sends the string verbatim, and BMLT answers a query with no
  // switcher with a bare HTTP 422. Embedders (and Crouton query_strings carried
  // over) routinely leave it out, so default it to GetSearchResults.
  const withSwitcher = existing.has('switcher') ? base : `switcher=GetSearchResults&${base}`;
  return additions.length > 0 ? `${withSwitcher}&${additions.join('&')}` : withSwitcher;
}

async function load(serverUrl: string, params: SearchParams, opts: { byId?: boolean } = {}): Promise<void> {
  if (!serverUrl) {
    dataState.error = get(t).errorNoServer;
    return;
  }

  const request = ++activeRequest;
  dataState.loading = true;
  dataState.error = null;

  try {
    const client = new BmltClient({ serverURL: serverUrl });
    const langEnum = bmltLanguageFor(getLanguage());

    let meetingsResp: Meeting[];
    let formatsResp: Format[];

    // A by-id fetch (deep link to one meeting) ignores the embedder's raw query
    // and format locks — it must return exactly the requested meeting.
    if (config.query && !opts.byId) {
      // Raw query path: pass the embedder's query string through verbatim.
      // We append page_size + get_used_formats so meetings + formats still arrive
      // in a single round-trip, and langEnum to match the rest of the widget.
      const extras: Record<string, string> = {
        page_size: String(PAGE_SIZE),
        get_used_formats: '1'
      };
      if (langEnum) extras.lang_enum = langEnum;
      let resp = await client.rawQuery<MeetingsWithFormats>(buildRawQuery(config.query, extras));

      // Same lang-fallback as the structured path: a server with no translations
      // for the requested language returns empty formats and strips
      // format_shared_id_list from meetings. Retry once without langEnum.
      if (langEnum && langEnum !== Language.ENGLISH && resp.formats.length === 0 && resp.meetings.length > 0) {
        const { lang_enum: _omit, ...rest } = extras;
        resp = await client.rawQuery<MeetingsWithFormats>(buildRawQuery(config.query, rest));
      }
      meetingsResp = normalizeRawMeetings(resp.meetings);
      formatsResp = resp.formats;
    } else {
      const withFormatLock = !opts.byId && config.formatIds.length > 0 ? { ...params, formats: config.formatIds } : params;
      const baseParams = { ...withFormatLock, page_size: PAGE_SIZE, data_field_key: MEETING_DATA_FIELDS };
      ({ meetings: meetingsResp, formats: formatsResp } = await client.searchMeetingsWithFormats(langEnum ? { ...baseParams, lang_enum: langEnum } : baseParams));

      // If the server has no translations for the requested language it returns
      // an empty formats array AND strips format_shared_id_list from every
      // meeting. Retry once without langEnum so meetings come back with format
      // references and English format names.
      if (langEnum && langEnum !== Language.ENGLISH && formatsResp.length === 0 && meetingsResp.length > 0) {
        ({ meetings: meetingsResp, formats: formatsResp } = await client.searchMeetingsWithFormats(baseParams));
      }
    }

    // Fallback for older servers that don't return service_body_name inline:
    // resolve any still-missing names from service_body_bigint. A no-op when the
    // server already supplied every name (modern servers and the aggregator).
    await resolveServiceBodyNames(client, serverUrl, meetingsResp);

    if (request !== activeRequest) return;

    const formatsMap = new SvelteMap<string, Format>();
    for (const fmt of formatsResp) formatsMap.set(fmt.id, fmt);
    dataState.formats = formatsMap;

    let processed = opts.byId ? processMeetings(meetingsResp) : applyFormatKeyLock(processMeetings(meetingsResp), config.formatKeys);
    // Virtual finder: hide administrative (ASM) meetings and unjoinable virtual
    // meetings from the list. Skipped for a by-id deep link — a direct link to a
    // specific meeting should always resolve, even an ASM or link-less one.
    if (config.virtual && !opts.byId) processed = filterVirtualMeetings(processed);
    dataState.meetings = sortMeetings(processed, config.nowOffset);
  } catch (err) {
    if (request === activeRequest) dataState.error = err instanceof Error ? err.message : get(t).errorLoadingMeetings;
  } finally {
    if (request === activeRequest) dataState.loading = false;
  }
}

export function loadData(serverUrl: string, serviceBodyIds: number[] = []): Promise<void> {
  return load(serverUrl, serviceBodyIds.length > 0 ? { services: serviceBodyIds, recursive: true } : {});
}

// Fetch a single meeting by id — used when a meeting detail page is opened
// directly (deep link) so we don't load the whole result set (or prompt for
// geolocation) just to show one meeting. The full set is loaded lazily only when
// the user navigates to the list ("Back to meetings"). Ignores service-body,
// format locks, geolocation, and the virtual day filter.
export function loadMeetingById(serverUrl: string, id: string | number): Promise<void> {
  const numId = Number(id);
  if (!Number.isFinite(numId) || numId <= 0) return Promise.resolve();
  return load(serverUrl, { meeting_ids: [numId] }, { byId: true });
}

// Session cache of already-loaded virtual days, keyed by weekday (1=Sun…7=Sat).
// The virtual finder loads one day at a time; caching lets you flip back to a day
// you've already viewed instantly, with no refetch. Session-only (not persisted);
// a page reload starts fresh. clearVirtualDayCache() drops it if inputs change.
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- plain lookup cache; results are copied into the reactive dataState, the cache itself is not rendered
const virtualDayCache = new Map<number, { meetings: ProcessedMeeting[]; formats: SvelteMap<string, Format> }>();
// Tracks the most recently requested virtual weekday so a superseded in-flight
// fetch never caches its (now stale) result under the wrong key.
let latestVirtualWeekday = 0;

export function clearVirtualDayCache(): void {
  virtualDayCache.clear();
}

// Virtual finder mode: virtual + hybrid meetings for a single weekday, ordered
// "starting soonest". Worldwide there are thousands of virtual meetings, so the
// finder loads one day at a time (default: today) rather than everything at once.
// On the aggregator the server buckets the day in the viewer's zone
// (target_time_zone) and orders soonest-first (sort_results_by_next_start);
// ordinary root servers ignore those and the client's local-time conversion +
// sort still produce a correct soonest-first list for that day.
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- transient read for the default weekday, not stored reactive state
export function loadVirtualData(serverUrl: string, serviceBodyIds: number[] = [], weekday: number = new Date().getDay() + 1): Promise<void> {
  latestVirtualWeekday = weekday;

  const cached = virtualDayCache.get(weekday);
  if (cached) {
    // Restore instantly. Bump the request token so any in-flight fetch for a
    // previously selected day can't overwrite the restored data when it lands.
    activeRequest++;
    dataState.error = null;
    dataState.loading = false;
    dataState.formats = cached.formats;
    // Re-sort against the current time so "starting soonest" stays fresh even if
    // the day was cached a while ago (isInProgress is recomputed at render).
    dataState.meetings = sortMeetings(cached.meetings, config.nowOffset);
    return Promise.resolve();
  }

  const params: SearchParams = {
    venue_types: [VenueType.VIRTUAL, VenueType.HYBRID],
    weekdays: [weekday as Weekday],
    sort_results_by_next_start: true,
    next_start_grace_minutes: 15,
    target_time_zone: viewerTimeZone()
  };
  if (serviceBodyIds.length > 0) {
    params.services = serviceBodyIds;
    params.recursive = true;
  }

  return load(serverUrl, params).then(() => {
    // Cache only a successful load that is still the selected day — guards against
    // a superseded fetch storing another day's data (now in dataState) under this key.
    if (!dataState.error && latestVirtualWeekday === weekday) {
      virtualDayCache.set(weekday, { meetings: dataState.meetings, formats: dataState.formats });
    }
  });
}

export function loadDataByCoordinates(serverUrl: string, latitude: number, longitude: number, geoWidth: number = 10): Promise<void> {
  return load(serverUrl, {
    lat_val: latitude,
    long_val: longitude,
    geo_width: geoWidth,
    sort_results_by_distance: true
  });
}

export interface GeocodedLocation {
  lat: number;
  lng: number;
  displayName: string;
}

// The area each server covers, looked up on its first address search. A failed lookup
// resolves to undefined and is not cached, so a later search can retry.
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- plain lookup cache, never rendered directly
const searchAreaCache = new Map<string, Promise<Viewbox | undefined>>();

function getSearchArea(client: BmltClient, serverUrl: string): Promise<Viewbox | undefined> {
  // The aggregator covers the whole world, so its area is no help
  if (isAggregatorServer(serverUrl)) return Promise.resolve(undefined);
  const cached = searchAreaCache.get(serverUrl);
  if (cached) return cached;
  const pending = (async () => {
    try {
      return coverageViewbox(await client.getCoverageArea());
    } catch {
      searchAreaCache.delete(serverUrl);
      return undefined;
    }
  })();
  searchAreaCache.set(serverUrl, pending);
  return pending;
}

function isNoMatch(err: unknown): boolean {
  return (err as { type?: string } | null)?.type === BmltErrorType.GEOCODING_ERROR;
}

// Geocode with Nominatim, preferring the area the server covers. Without a useful area,
// look in the visitor's likely country first and then worldwide: Nominatim treats a
// country as a hard limit, so on its own it would hide places everywhere else.
async function geocodeNearServer(client: BmltClient, serverUrl: string, address: string): Promise<GeocodeResult> {
  const viewbox = await getSearchArea(client, serverUrl);
  if (viewbox) return client.geocodeAddress(address, { viewbox });

  const countryCode = likelyCountry(window.location.hostname, navigator.language);
  if (countryCode) {
    try {
      return await client.geocodeAddress(address, { countryCode });
    } catch (err) {
      // Only "no match" is worth asking again; a timeout or rate limit is not
      if (!isNoMatch(err)) throw err;
    }
  }
  return client.geocodeAddress(address);
}

export async function loadDataByAddress(serverUrl: string, address: string, geoWidth: number = 10): Promise<GeocodedLocation | null> {
  if (!serverUrl) {
    dataState.error = get(t).errorNoServer;
    return null;
  }
  const trimmed = address.trim();
  if (!trimmed) return null;

  const request = ++activeRequest;
  dataState.loading = true;
  dataState.error = null;

  let coords: { latitude: number; longitude: number };
  let displayName: string;
  try {
    let result: GeocodeResult | null;
    if (config.geoApiKey) {
      // Optional BMLT geocoding service instead of Nominatim. Any failure (bad/revoked
      // key, rate limit, network, or no match) resolves to the "location not found"
      // message below — we do not silently fall back to Nominatim. The console.warn
      // helps embedders distinguish a geo-api misconfiguration from a genuine no-match.
      try {
        result = await geocodeViaGeoApi({
          baseUrl: config.geoApiUrl,
          apiKey: config.geoApiKey,
          application: config.geoApiApplication,
          search: trimmed,
          language: getLanguage()
        });
      } catch (err) {
        console.warn('[crumb-widget] geo-api geocode failed:', err);
        result = null;
      }
    } else {
      const client = new BmltClient({ serverURL: serverUrl });
      result = await geocodeNearServer(client, serverUrl, trimmed);
    }
    if (!result) {
      if (request === activeRequest) {
        dataState.error = get(t).locationNotFound;
        dataState.loading = false;
      }
      return null;
    }
    coords = result.coordinates;
    displayName = result.display_name;
  } catch (err) {
    if (request === activeRequest) {
      dataState.error = err instanceof Error && !isNoMatch(err) ? err.message : get(t).locationNotFound;
      dataState.loading = false;
    }
    return null;
  }

  if (request !== activeRequest) return null;

  await loadDataByCoordinates(serverUrl, coords.latitude, coords.longitude, geoWidth);
  return { lat: coords.latitude, lng: coords.longitude, displayName };
}
