import { describe, test, expect, vi, beforeAll, beforeEach } from 'vitest';
import { render } from '@testing-library/svelte';
import * as L from 'leaflet';
import MapView from '@components/MapView.svelte';
import MeetingDetail from '@components/MeetingDetail.svelte';
import type { ProcessedMeeting } from '@/types/index';
import { buildDirectionsLinkHtml, escapeHtml } from '@utils/mapUtils';

// Real Leaflet, so this checks the markup popups actually receive.
const PAYLOAD = '<img src=x onerror="alert(1)">';

const meeting = {
  id_bigint: '1',
  meeting_name: PAYLOAD,
  weekday_tinyint: 2,
  venue_type: 1,
  start_time: PAYLOAD,
  formattedTime: PAYLOAD,
  duration_time: '01:00:00',
  location_text: PAYLOAD,
  location_street: PAYLOAD,
  formattedAddress: PAYLOAD,
  latitude: 34.05,
  longitude: -118.24,
  service_body_bigint: '0',
  resolvedFormats: [],
  timeOfDay: 'evening',
  isInPerson: true,
  isVirtual: false
} as unknown as ProcessedMeeting;

describe('map popups escape server data', () => {
  let bindPopup: ReturnType<typeof vi.spyOn>;

  beforeAll(() => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      }
    );
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  });

  beforeEach(() => {
    bindPopup = vi.spyOn(L.Marker.prototype, 'bindPopup');
  });

  test.each([
    ['MapView', () => render(MapView, { props: { meetings: [meeting] } })],
    ['MeetingDetail', () => render(MeetingDetail, { props: { meeting, allMeetings: [meeting] } })]
  ])('%s', (_name, mountIt) => {
    mountIt();
    const content = bindPopup.mock.lastCall?.[0] as string | HTMLElement;
    const popup = document.createElement('div');
    popup.append(typeof content === 'string' ? document.createRange().createContextualFragment(content) : content);
    expect(popup.querySelector('img')).toBeNull();
    expect(popup.textContent).toContain(PAYLOAD);
  });

  test('the directions link cannot break out of its attribute', () => {
    const div = document.createElement('div');
    div.innerHTML = buildDirectionsLinkHtml('https://example.org/?a=1&b="><img src=x>', '<b>Go</b>');
    expect(div.children).toHaveLength(1);
    expect(div.querySelector('a')?.getAttribute('href')).toBe('https://example.org/?a=1&b="><img src=x>');
    expect(div.textContent).toBe('<b>Go</b>');
  });

  test('escapeHtml handles missing values', () => {
    expect(escapeHtml(undefined)).toBe('');
  });
});
