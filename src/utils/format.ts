import { VENUE_TYPE } from '@/types/index';
import type { Meeting, ProcessedMeeting, FilterState, Format, NowOffset } from '@/types/index';

// C (Closed) and O (Open) are pinned to the front so the open/closed status
// is the first thing read; everything else sorts alphabetically by key_string.
const FORMAT_KEY_PRIORITY = ['C', 'O'];

export function sortFormats(formats: Format[]): Format[] {
  const priority = FORMAT_KEY_PRIORITY.map((k) => formats.find((f) => f.key_string === k)).filter((f): f is Format => f != null);
  const rest = formats.filter((f) => !FORMAT_KEY_PRIORITY.includes(f.key_string)).sort((a, b) => (a.key_string ?? '').localeCompare(b.key_string ?? ''));
  return [...priority, ...rest];
}

function is24HourTime(locale?: string): boolean {
  return !new Intl.DateTimeFormat(locale, {
    hour: 'numeric'
  }).resolvedOptions().hour12;
}

export function formatTime(
  timeStr: string,
  options?: {
    locale?: string;
    force24Hour?: boolean;
  }
): string {
  const [hStr = '', mStr = ''] = timeStr.split(':');
  const hours = parseInt(hStr, 10);
  const minutes = parseInt(mStr, 10);

  if (Number.isNaN(hours) || Number.isNaN(minutes)) {
    return timeStr;
  }

  const use24Hour = options?.force24Hour ?? is24HourTime(options?.locale);

  const date = new Date();
  date.setHours(hours, minutes, 0, 0);

  return new Intl.DateTimeFormat(options?.locale, {
    hour: 'numeric',
    minute: '2-digit',
    hour12: !use24Hour
  }).format(date);
}

export function formatEndTime(startTimeStr: string, durationStr: string, options?: { locale?: string; force24Hour?: boolean }): string | null {
  const [sh = NaN, sm = NaN] = startTimeStr.split(':').map(Number);
  const [dh = NaN, dm = NaN] = durationStr.split(':').map(Number);
  if ([sh, sm, dh, dm].some(Number.isNaN)) return null;
  const totalMins = sh * 60 + sm + dh * 60 + dm;
  if (totalMins === sh * 60 + sm) return null; // zero duration
  const date = new Date();
  date.setHours(Math.floor(totalMins / 60) % 24, totalMins % 60, 0, 0);
  const use24Hour = options?.force24Hour ?? is24HourTime(options?.locale);
  return new Intl.DateTimeFormat(options?.locale, { hour: 'numeric', minute: '2-digit', hour12: !use24Hour }).format(date);
}

export function getTimezoneAbbr(timezone: string): string {
  try {
    const part = new Intl.DateTimeFormat('en', { timeZone: timezone, timeZoneName: 'short' }).formatToParts(new Date()).find((p) => p.type === 'timeZoneName');
    return part?.value ?? timezone;
  } catch {
    return timezone;
  }
}

export function getTimeOfDay(timeStr: string): 'morning' | 'afternoon' | 'evening' | 'night' {
  const h = parseInt(timeStr.split(':')[0] ?? '', 10);
  if (h >= 4 && h < 12) return 'morning';
  if (h >= 12 && h < 17) return 'afternoon';
  if (h >= 17 && h < 21) return 'evening';
  return 'night';
}

/** Tokens accepted by the `addressFormat` template, mapped to their BMLT fields. */
export const ADDRESS_TOKENS = {
  street: 'location_street',
  city: 'location_municipality',
  sub_province: 'location_sub_province',
  province: 'location_province',
  postal_code: 'location_postal_code_1'
} as const satisfies Record<string, keyof Meeting>;

function applyAddressTemplate(meeting: Meeting, template: string): string {
  let hasValue = false;
  const filled = template.replace(/\{(\w+)\}/g, (match, token: string) => {
    if (!Object.hasOwn(ADDRESS_TOKENS, token)) return match;
    const value = (meeting[ADDRESS_TOKENS[token as keyof typeof ADDRESS_TOKENS]] ?? '').trim();
    if (value) hasValue = true;
    return value;
  });
  if (!hasValue) return '';
  // Tidy up what empty tokens leave behind: "()", doubled or dangling separators.
  return filled
    .replace(/\(\s*\)|\[\s*\]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/ ?,(?: ?,)*/g, ',')
    .replace(/^[\s,–-]+|[\s,–-]+$/g, '');
}

export function formatAddress(meeting: Meeting, template?: string): string {
  const templated = template ? applyAddressTemplate(meeting, template) : '';
  if (templated) return templated;
  const parts: string[] = [];
  if (meeting.location_street) parts.push(meeting.location_street);
  if (meeting.location_municipality) parts.push(meeting.location_municipality);
  if (meeting.location_province) parts.push(meeting.location_province);
  if (meeting.location_postal_code_1) parts.push(meeting.location_postal_code_1);
  return parts.join(', ') || meeting.location_text || '';
}

export function formatShortAddress(meeting: Meeting): string {
  const parts: string[] = [];
  if (meeting.location_street) parts.push(meeting.location_street);
  if (meeting.location_municipality) parts.push(meeting.location_municipality);
  return parts.join(', ') || meeting.location_text || '';
}

type ScheduledMeeting = { weekday_tinyint: number; start_time: string; duration_time?: string };

const MINUTES_PER_DAY = 24 * 60;
const MINUTES_PER_WEEK = 7 * MINUTES_PER_DAY;
export const DEFAULT_NOW_OFFSET = 10;

function toMinutes(time: string | undefined): number {
  const [h = NaN, m = NaN] = (time ?? '').split(':').map(Number);
  return h * 60 + m;
}

/**
 * With a numeric `nowOffset`, true for that many minutes after a meeting starts: a grace
 * period, however long the meeting lasts, that stops at midnight. With `'duration'`, true
 * until the meeting ends, including past midnight; a meeting with no usable duration gets
 * the default grace period.
 */
export function isInProgress(meeting: ScheduledMeeting, nowOffset: NowOffset = DEFAULT_NOW_OFFSET): boolean {
  const now = new Date();
  const today = now.getDay() + 1; // BMLT: 1=Sun…7=Sat
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const minutesSinceStart = (today - meeting.weekday_tinyint) * MINUTES_PER_DAY + nowMinutes - toMinutes(meeting.start_time);

  if (nowOffset !== 'duration') {
    return meeting.weekday_tinyint === today && minutesSinceStart > 0 && minutesSinceStart <= nowOffset;
  }

  const elapsed = (minutesSinceStart + MINUTES_PER_WEEK) % MINUTES_PER_WEEK; // wraps Saturday into Sunday
  if (!(elapsed > 0)) return false;
  const duration = toMinutes(meeting.duration_time);
  return duration > 0 ? elapsed < duration : elapsed <= DEFAULT_NOW_OFFSET;
}

export function sortMeetings<T extends ScheduledMeeting>(meetings: T[], nowOffset: NowOffset = DEFAULT_NOW_OFFSET): T[] {
  // Rotate so today's weekday sorts first; BMLT weekday_tinyint is 1=Sun…7=Sat
  // Today's meetings that have started and are no longer in progress are pushed to the end.
  const now = new Date();
  const today = now.getDay() + 1; // 1–7 matching BMLT
  const nowMinutes = now.getHours() * 60 + now.getMinutes();

  const effectiveOffset = (meeting: T) => {
    const dayOffset = (meeting.weekday_tinyint - today + 7) % 7;
    if (isInProgress(meeting, nowOffset)) return dayOffset === 0 ? 0 : -1; // -1: started yesterday, still on after midnight
    if (dayOffset === 0 && toMinutes(meeting.start_time) < nowMinutes) return 7; // push past meetings to end of the week cycle
    return dayOffset;
  };

  return meetings
    .map((meeting) => ({ meeting, offset: effectiveOffset(meeting) }))
    .sort((a, b) => a.offset - b.offset || a.meeting.start_time.localeCompare(b.meeting.start_time))
    .map(({ meeting }) => meeting);
}

type Platform = 'web' | 'ios' | 'android';

export function getPlatform(): Platform {
  if (typeof window === 'undefined') return 'web';
  const ua = window.navigator.userAgent.toLowerCase();
  if (/android/.test(ua)) return 'android';
  if (/iphone|ipad|ipod/.test(ua) || (window.navigator.platform === 'MacIntel' && window.navigator.maxTouchPoints > 1)) return 'ios';
  return 'web';
}

const CONFERENCE_PROVIDERS: Record<string, string> = {
  'bluejeans.com': 'Bluejeans',
  'discord.gg': 'Discord',
  'freeconference.com': 'Free Conference',
  'freeconferencecall.com': 'FreeConferenceCall',
  'goto.com': 'GoTo',
  'gotomeet.me': 'GoTo',
  'gotomeeting.com': 'GoTo',
  'horizon.meta.com': 'Virtual Reality',
  'maps.secondlife.com': 'Virtual Reality',
  'meet.google.com': 'Google Meet',
  'meet.jit.si': 'Jitsi',
  'meetings.dialpad.com': 'Dialpad',
  'signal.group': 'Signal',
  'skype.com': 'Skype',
  'slurl.com': 'Virtual Reality',
  'teams.live.com': 'Teams',
  'teams.microsoft.com': 'Teams',
  'vrchat.com': 'Virtual Reality',
  'webex.com': 'WebEx',
  'zoho.com': 'Zoho',
  'zoom.us': 'Zoom'
};

export function normalizeVirtualLink(url: string): string | undefined {
  const normalized = url.includes('://') ? url : `https://${url}`;
  try {
    const { protocol } = new URL(normalized);
    return protocol === 'http:' || protocol === 'https:' ? normalized : undefined;
  } catch {
    return undefined;
  }
}

export function getConferenceProvider(url: string): string | undefined {
  try {
    const hostname = new URL(url).hostname;
    const match = Object.keys(CONFERENCE_PROVIDERS).find((domain) => hostname === domain || hostname.endsWith(`.${domain}`));
    return match ? CONFERENCE_PROVIDERS[match] : undefined;
  } catch {
    return undefined;
  }
}

export function meetingSlug(meeting: { meeting_name: string; id_bigint: string }): string {
  const name = meeting.meeting_name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${name || 'meeting'}-${meeting.id_bigint}`;
}

/**
 * Inverse of {@link meetingSlug} for routing: extract the meeting id from a router
 * location path such as `/some-meeting-42` or `/base/some-meeting-42/`. The id is
 * always the trailing `-<digits>` segment that meetingSlug appends, so any
 * base-path prefix or trailing slash is ignored. Returns `null` for non-meeting
 * paths (e.g. the list route `/`).
 */
export function meetingIdFromPath(path: string): string | null {
  return path.replace(/\/+$/, '').match(/-(\d+)$/)?.[1] ?? null;
}

export function haversineDistanceMiles(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 3958.8;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function filterMeetings(meetings: ProcessedMeeting[], filters: FilterState, userLocation?: { lat: number; lng: number }, geoRadiusMiles?: number): ProcessedMeeting[] {
  const { search, weekdays, venueTypes, timeOfDay, formatIds, serviceBodyNames } = filters;
  let result = meetings;

  if (weekdays.length > 0) {
    result = result.filter((m) => weekdays.includes(m.weekday_tinyint));
  }
  if (venueTypes.length > 0) {
    result = result.filter((m) => (venueTypes.includes(VENUE_TYPE.IN_PERSON) && m.isInPerson) || (venueTypes.includes(VENUE_TYPE.VIRTUAL) && m.isVirtual));
  }
  if (timeOfDay.length > 0) {
    result = result.filter((m) => timeOfDay.includes(m.timeOfDay));
  }
  if (formatIds.length > 0) {
    // Match by canonical format name, not id. On the aggregator the same world
    // format is returned once per root server (same name, different id), so a
    // single selection must match every server's copy — matching raw ids would
    // only catch one server's meetings.
    const idToName = new Map<string, string>();
    for (const m of meetings) for (const f of m.resolvedFormats) idToName.set(f.id, f.name_string.trim().toLowerCase());
    const selectedNames = new Set(formatIds.map((id) => idToName.get(id)).filter((n): n is string => !!n));
    if (selectedNames.size > 0) {
      result = result.filter((m) => m.resolvedFormats.some((f) => selectedNames.has(f.name_string.trim().toLowerCase())));
    }
  }
  if (serviceBodyNames.length > 0) {
    result = result.filter((m) => m.service_body_name && serviceBodyNames.includes(m.service_body_name));
  }
  if (search.trim()) {
    const q = search.toLowerCase().trim();
    result = result.filter(
      (m) =>
        m.meeting_name.toLowerCase().includes(q) ||
        m.formattedAddress.toLowerCase().includes(q) ||
        m.location_municipality?.toLowerCase().includes(q) ||
        // Matched directly because a custom addressFormat may leave them out of formattedAddress.
        m.location_province?.toLowerCase().includes(q) ||
        m.location_postal_code_1?.toLowerCase().includes(q) ||
        m.location_text?.toLowerCase().includes(q) ||
        m.comments?.toLowerCase().includes(q)
    );
  }
  if (userLocation && geoRadiusMiles && geoRadiusMiles > 0) {
    result = result.filter((m) => {
      const lat = Number(m.latitude);
      const lng = Number(m.longitude);
      if (Number.isNaN(lat) || Number.isNaN(lng)) return false;
      return haversineDistanceMiles(userLocation.lat, userLocation.lng, lat, lng) <= geoRadiusMiles;
    });
  }

  return result;
}

export function getGeoErrorMessage(
  code: number,
  t: {
    locationDenied: string;
    locationDeniedHint: string;
    locationUnavailable: string;
    locationUnavailableHint: string;
    locationTimeout: string;
    locationTimeoutHint: string;
    locationError: string;
    locationErrorHint: string;
  }
): { title: string; hint: string } {
  if (code === 1) return { title: t.locationDenied, hint: t.locationDeniedHint };
  if (code === 2) return { title: t.locationUnavailable, hint: t.locationUnavailableHint };
  if (code === 3) return { title: t.locationTimeout, hint: t.locationTimeoutHint };
  return { title: t.locationError, hint: t.locationErrorHint };
}

export function getDirectionsUrl(meeting: Meeting): string {
  const lat = meeting.latitude;
  const lng = meeting.longitude;
  const addr = encodeURIComponent(formatAddress(meeting));
  const platform = getPlatform();
  if (platform === 'ios') {
    return lat && lng ? `maps://?daddr=${lat},${lng}` : `maps://?q=${addr}`;
  } else if (platform === 'android') {
    return lat && lng ? `geo:${lat},${lng}?q=${lat},${lng}` : `geo:0,0?q=${addr}`;
  }
  return lat && lng ? `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}` : `https://www.google.com/maps/dir/?api=1&destination=${addr}`;
}

/**
 * Substitutes meeting tokens into a URL template. Designed for the configurable
 * "Update meeting info" link — works with bmlt-workflow's `?meeting_id=` form,
 * arbitrary HTTP(S) endpoints, and `mailto:` URLs. Supported tokens (all values
 * are URL-encoded on substitution):
 *
 *   {meeting_id}    — BMLT meeting `id_bigint`
 *   {meeting_name}  — Meeting name
 *   {server_url}    — Configured BMLT root server URL
 *   {return_url}    — Current page URL (provided by caller)
 *
 * Unknown tokens are left intact so future tokens won't break existing templates.
 */
export function formatUpdateUrl(template: string, meeting: Pick<Meeting, 'id_bigint' | 'meeting_name'>, serverUrl: string, returnUrl: string): string {
  const tokens: Record<string, string> = {
    meeting_id: meeting.id_bigint ?? '',
    meeting_name: meeting.meeting_name ?? '',
    server_url: serverUrl,
    return_url: returnUrl
  };
  return template.replace(/\{(\w+)\}/g, (match, key: string) => (key in tokens ? encodeURIComponent(tokens[key] ?? '') : match));
}

// The BMLT aggregator re-serves meetings from many root servers under its own
// ids; `source_id` carries each meeting's id on its home server.
export function isAggregatorServer(serverUrl: string): boolean {
  return URL.canParse(serverUrl) && new URL(serverUrl).hostname === 'aggregator.bmltenabled.org';
}

/**
 * Builds the "Update meeting info" link from a service body's `meeting_update_url`
 * (BMLT Server 4.2.9+), following the BMLT Workflow / crouton convention of
 * `<form url>?meeting_id=<id on the meeting's own root server>`. The form URL is
 * third-party server data, so anything that isn't an absolute http(s) URL is
 * rejected. On the aggregator the id must be `source_id` — `id_bigint` there is the
 * aggregator's own id, which the form wouldn't recognise — so a meeting without
 * one gets no link. Returns null when no usable link can be built.
 */
export function buildServiceBodyUpdateUrl(formUrl: string, meeting: Pick<Meeting, 'id_bigint' | 'source_id'>, isAggregator: boolean): string | null {
  if (!URL.canParse(formUrl.trim())) return null;
  const url = new URL(formUrl.trim());
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  const id = isAggregator ? meeting.source_id : meeting.id_bigint;
  if (id == null || String(id).trim() === '' || !(Number(id) > 0)) return null;
  url.searchParams.set('meeting_id', String(id));
  return url.href;
}
