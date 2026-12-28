import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/svelte';
import App from '@/App.svelte';
import type { AppConfig, Format } from '@/types/index';
import { dataState, loadData, loadVirtualData, loadMeetingById, loadDataByAddress, loadDataByCoordinates } from '@stores/data.svelte';
import { uiState, resetFilters, todayWeekday } from '@stores/ui.svelte';
import { config } from '@stores/config.svelte';
import type { ProcessedMeeting } from '@/types/index';
import { routerLoc } from './helpers/router-location.svelte';

// Prevent real API calls in all tests
vi.mock('@stores/data.svelte', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@stores/data.svelte')>();
  return {
    ...actual,
    loadData: vi.fn(),
    loadVirtualData: vi.fn(),
    loadMeetingById: vi.fn(),
    loadDataByAddress: vi.fn(),
    loadDataByCoordinates: vi.fn()
  };
});

// Mock the router with a reactive location (see helpers/router-location.svelte.ts).
// The real router's `location` is reactive, so App's $derived re-runs on navigation.
// Reproducing that here lets tests drive the view by setting `routerLoc.value`
// (deep links) or by clicking (push updates it) — and push/pop are synchronous,
// avoiding the real push()'s `await tick()`.
vi.mock('@bmlt-enabled/svelte-spa-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@bmlt-enabled/svelte-spa-router')>();
  const { routerLoc } = await import('./helpers/router-location.svelte');
  return {
    ...actual,
    router: {
      get location() {
        return routerLoc.value;
      },
      get querystring() {
        return '';
      },
      get params() {
        return undefined;
      },
      get loc() {
        return { location: routerLoc.value, querystring: '' };
      }
    },
    push: vi.fn((path: string) => {
      routerLoc.value = path.startsWith('/') ? path : '/' + path;
    }),
    pop: vi.fn(() => {
      routerLoc.value = '/';
    })
  };
});

const baseConfig: AppConfig = {
  serverUrl: 'https://test.example.org/main_server',
  serviceBodyIds: [],
  formatIds: [],
  formatKeys: [],
  view: 'list',
  containerId: 'crumb-widget',
  columns: ['time', 'name', 'location', 'address'],
  geolocation: false,
  geolocationOnLoad: true,
  geoApiApplication: 'crumb-widget',
  geoApiUrl: 'https://geo.aws.bmlt.app',
  geolocationRadius: 75,
  distanceOptions: [5, 10, 15, 25, 50, 100],
  distanceUnit: 'mi',
  height: 600,
  showFormats: false,
  inlineFormats: [],
  virtual: false
};

function makeFormat(overrides: Partial<Format> = {}): Format {
  return {
    id: '1',
    key_string: 'O',
    name_string: 'Open',
    description_string: 'Open to all',
    lang: 'en',
    world_id: '',
    format_type_enum: '',
    ...overrides
  };
}

function makeMeeting(overrides: Partial<ProcessedMeeting> = {}): ProcessedMeeting {
  return {
    id_bigint: '1',
    weekday_tinyint: 2,
    venue_type: 1,
    start_time: '19:00:00',
    duration_time: '01:00:00',
    meeting_name: 'Monday Night Meeting',
    location_text: 'Community Center',
    location_street: '123 Main St',
    location_municipality: 'Anytown',
    location_province: 'CA',
    location_postal_code_1: '90210',
    latitude: 34.05,
    longitude: -118.24,
    published: 1,
    service_body_bigint: '1',
    formats: '',
    format_shared_id_list: '',
    phone_meeting_number: '',
    bus_lines: '',
    train_lines: '',
    formattedTime: '7:00 PM',
    formattedAddress: '123 Main St, Anytown, CA, 90210',
    timeOfDay: 'evening',
    resolvedFormats: [],
    isVirtual: false,
    isInPerson: true,
    ...overrides
  };
}

beforeEach(() => {
  // Pin to a Wednesday so the Monday 7 PM default meeting never falls in the
  // "in progress" window (and gets collapsed). Only Date is faked — waitFor and
  // geolocation timeouts still need real timers.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-04-08T12:00:00') });
  dataState.meetings = [];
  dataState.loading = false;
  dataState.error = null;
  resetFilters();
  uiState.view = 'list';
  uiState.geoActive = false;
  uiState.userLocation = undefined;
  uiState.geoRadius = 0;
  routerLoc.value = '/';
});

afterEach(() => {
  vi.useRealTimers();
});

describe('App', () => {
  test('renders header', () => {
    render(App, { props: { config: baseConfig } });
    expect(screen.getByText('Meeting Finder')).toBeInTheDocument();
  });

  test('delays the loading spinner so fast loads do not flash it', async () => {
    dataState.loading = true;
    render(App, { props: { config: baseConfig } });
    // Not shown immediately — only after the load drags past SPINNER_DELAY_MS.
    expect(screen.queryByText('Loading meetings…')).not.toBeInTheDocument();
    // Once the threshold elapses, the spinner appears.
    await waitFor(() => expect(screen.getByText('Loading meetings…')).toBeInTheDocument());
  });

  test('shows error message on failure', () => {
    dataState.error = 'Network error';
    render(App, { props: { config: baseConfig } });
    expect(screen.getByText('Network error')).toBeInTheDocument();
  });

  test('shows meeting list when data is loaded', () => {
    dataState.meetings = [makeMeeting()];
    render(App, { props: { config: baseConfig } });
    expect(screen.getAllByText('Monday Night Meeting')[0]).toBeInTheDocument();
    expect(screen.getAllByText('Monday')[0]).toBeInTheDocument();
    expect(screen.getAllByText('7:00 PM')[0]).toBeInTheDocument();
  });

  test('shows group and meeting count in header', () => {
    dataState.meetings = [makeMeeting(), makeMeeting({ id_bigint: '2', meeting_name: 'Second Meeting' })];
    render(App, { props: { config: baseConfig } });
    expect(screen.getByText(/2\s+groups\s+·\s+2\s+meetings/)).toBeInTheDocument();
  });

  test('shows no results message when list is empty', () => {
    dataState.meetings = [];
    render(App, { props: { config: baseConfig } });
    expect(screen.getByText('No meetings found')).toBeInTheDocument();
  });
});

describe('filtering', () => {
  test('filters meetings by weekday', async () => {
    dataState.meetings = [makeMeeting({ id_bigint: '1', meeting_name: 'Monday Meeting', weekday_tinyint: 2 }), makeMeeting({ id_bigint: '2', meeting_name: 'Wednesday Meeting', weekday_tinyint: 4 })];
    render(App, { props: { config: baseConfig } });

    // Open the Any Day dropdown and click Monday
    await fireEvent.click(screen.getByText('Any Day'));
    await fireEvent.click(screen.getByRole('button', { name: 'Monday' }));

    expect(screen.getAllByText('Monday Meeting')[0]).toBeInTheDocument();
    expect(screen.queryByText('Wednesday Meeting')).not.toBeInTheDocument();
  });

  test('filters meetings by venue type', async () => {
    dataState.meetings = [
      makeMeeting({ id_bigint: '1', meeting_name: 'In-Person Group', venue_type: 1, isInPerson: true, isVirtual: false }),
      makeMeeting({ id_bigint: '2', meeting_name: 'Zoom Group', venue_type: 2, isInPerson: false, isVirtual: true })
    ];
    render(App, { props: { config: baseConfig } });

    await fireEvent.click(screen.getByText('Any Format'));
    await fireEvent.click(screen.getByRole('button', { name: 'Virtual' }));

    expect(screen.getAllByText('Zoom Group')[0]).toBeInTheDocument();
    expect(screen.queryByText('In-Person Group')).not.toBeInTheDocument();
  });

  test('meetings with both in-person and virtual appear under In-Person filter', async () => {
    dataState.meetings = [
      makeMeeting({ id_bigint: '1', meeting_name: 'In-Person Only', venue_type: 1, isInPerson: true, isVirtual: false }),
      makeMeeting({ id_bigint: '2', meeting_name: 'Both Options', venue_type: 3, isInPerson: true, isVirtual: true })
    ];
    render(App, { props: { config: baseConfig } });

    await fireEvent.click(screen.getByText('Any Format'));
    await fireEvent.click(screen.getByRole('button', { name: 'In-Person' }));

    expect(screen.getAllByText('In-Person Only')[0]).toBeInTheDocument();
    expect(screen.getAllByText('Both Options')[0]).toBeInTheDocument();
  });

  test('meetings with both in-person and virtual appear under Virtual filter', async () => {
    dataState.meetings = [
      makeMeeting({ id_bigint: '1', meeting_name: 'Virtual Only', venue_type: 2, isInPerson: false, isVirtual: true }),
      makeMeeting({ id_bigint: '2', meeting_name: 'Both Options', venue_type: 3, isInPerson: true, isVirtual: true })
    ];
    render(App, { props: { config: baseConfig } });

    await fireEvent.click(screen.getByText('Any Format'));
    await fireEvent.click(screen.getByRole('button', { name: 'Virtual' }));

    expect(screen.getAllByText('Virtual Only')[0]).toBeInTheDocument();
    expect(screen.getAllByText('Both Options')[0]).toBeInTheDocument();
  });

  test('filters meetings by text search', async () => {
    dataState.meetings = [makeMeeting({ id_bigint: '1', meeting_name: 'Serenity Group' }), makeMeeting({ id_bigint: '2', meeting_name: 'Courage to Change' })];
    render(App, { props: { config: baseConfig } });

    const searchInput = screen.getByPlaceholderText('Search meetings...');
    await fireEvent.input(searchInput, { target: { value: 'serenity' } });

    expect(screen.getAllByText('Serenity Group')[0]).toBeInTheDocument();
    expect(screen.queryByText('Courage to Change')).not.toBeInTheDocument();
  });

  test('shows filtered count in footer', async () => {
    dataState.meetings = [makeMeeting({ id_bigint: '1', meeting_name: 'Monday Meeting', weekday_tinyint: 2 }), makeMeeting({ id_bigint: '2', meeting_name: 'Wednesday Meeting', weekday_tinyint: 4 })];
    render(App, { props: { config: baseConfig } });

    await fireEvent.click(screen.getByText('Any Day'));
    await fireEvent.click(screen.getByRole('button', { name: 'Monday' }));

    expect(screen.getByText('Showing 1 meeting')).toBeInTheDocument();
  });
});

describe('format filter', () => {
  test('format dropdown appears when meetings have formats', async () => {
    const fmt = makeFormat({ id: '1', name_string: 'Open' });
    dataState.meetings = [makeMeeting({ resolvedFormats: [fmt], format_shared_id_list: '1' })];
    render(App, { props: { config: baseConfig } });

    // Any Format button is always visible; open it to see the format item
    expect(screen.getByText('Any Format')).toBeInTheDocument();
    await fireEvent.click(screen.getByText('Any Format'));
    expect(screen.getByRole('button', { name: 'Open' })).toBeInTheDocument();
  });

  test('format dropdown is hidden when no meetings have formats', async () => {
    dataState.meetings = [makeMeeting({ resolvedFormats: [] })];
    render(App, { props: { config: baseConfig } });

    // Open the type dropdown — format items should not appear
    await fireEvent.click(screen.getByText('Any Format'));
    expect(screen.queryByRole('button', { name: 'Open' })).not.toBeInTheDocument();
  });

  test('selecting a format filters to meetings with that format', async () => {
    const openFmt = makeFormat({ id: '1', name_string: 'Open' });
    const closedFmt = makeFormat({ id: '2', name_string: 'Closed' });
    dataState.meetings = [
      makeMeeting({ id_bigint: '1', meeting_name: 'Open Meeting', resolvedFormats: [openFmt], format_shared_id_list: '1' }),
      makeMeeting({ id_bigint: '2', meeting_name: 'Closed Meeting', resolvedFormats: [closedFmt], format_shared_id_list: '2' })
    ];
    render(App, { props: { config: baseConfig } });

    await fireEvent.click(screen.getByText('Any Format'));
    await fireEvent.click(screen.getByRole('button', { name: 'Open' }));

    expect(screen.getAllByText('Open Meeting')[0]).toBeInTheDocument();
    expect(screen.queryByText('Closed Meeting')).not.toBeInTheDocument();
  });

  test('selecting multiple formats shows meetings matching any selected format (OR logic)', async () => {
    const openFmt = makeFormat({ id: '1', name_string: 'Open' });
    const closedFmt = makeFormat({ id: '2', name_string: 'Closed' });
    const candlelightFmt = makeFormat({ id: '3', name_string: 'Candlelight' });
    dataState.meetings = [
      makeMeeting({ id_bigint: '1', meeting_name: 'Open Meeting', resolvedFormats: [openFmt], format_shared_id_list: '1' }),
      makeMeeting({ id_bigint: '2', meeting_name: 'Closed Meeting', resolvedFormats: [closedFmt], format_shared_id_list: '2' }),
      makeMeeting({ id_bigint: '3', meeting_name: 'Candlelight Meeting', resolvedFormats: [candlelightFmt], format_shared_id_list: '3' })
    ];
    render(App, { props: { config: baseConfig } });

    await fireEvent.click(screen.getByText('Any Format'));
    await fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    await fireEvent.click(screen.getByRole('button', { name: 'Closed' }));

    expect(screen.getAllByText('Open Meeting')[0]).toBeInTheDocument();
    expect(screen.getAllByText('Closed Meeting')[0]).toBeInTheDocument();
    expect(screen.queryByText('Candlelight Meeting')).not.toBeInTheDocument();
  });

  test('format filter button shows selected format name', async () => {
    const openFmt = makeFormat({ id: '1', name_string: 'Open' });
    dataState.meetings = [makeMeeting({ resolvedFormats: [openFmt], format_shared_id_list: '1' })];
    render(App, { props: { config: baseConfig } });

    await fireEvent.click(screen.getByText('Any Format'));
    await fireEvent.click(screen.getByRole('button', { name: 'Open' }));

    // Button label updates to show the selected format name
    expect(screen.getAllByText('Open')[0]).toBeInTheDocument();
    expect(screen.queryByText('Any Format')).not.toBeInTheDocument();
  });

  test('active format filter shows clear all filters link', async () => {
    const fmt = makeFormat({ id: '1', name_string: 'Open' });
    dataState.meetings = [makeMeeting({ resolvedFormats: [fmt], format_shared_id_list: '1' })];
    render(App, { props: { config: baseConfig } });

    await fireEvent.click(screen.getByText('Any Format'));
    await fireEvent.click(screen.getByRole('button', { name: 'Open' }));

    expect(screen.getByText('Clear all filters')).toBeInTheDocument();
  });

  test('clear all filters resets format selection', async () => {
    const fmt = makeFormat({ id: '1', name_string: 'Open' });
    dataState.meetings = [makeMeeting({ resolvedFormats: [fmt], format_shared_id_list: '1' })];
    render(App, { props: { config: baseConfig } });

    await fireEvent.click(screen.getByText('Any Format'));
    await fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    await fireEvent.click(screen.getByText('Clear all filters'));

    expect(screen.getByText('Any Format')).toBeInTheDocument();
  });
});

describe('service body filter', () => {
  beforeEach(() => {
    config.columns = ['time', 'name', 'location', 'address', 'service_body'];
  });

  afterEach(() => {
    config.columns = ['time', 'name', 'location', 'address'];
  });

  test('service body dropdown is shown when service_body column is configured and multiple bodies exist', async () => {
    dataState.meetings = [makeMeeting({ id_bigint: '1', service_body_name: 'Area 1' }), makeMeeting({ id_bigint: '2', service_body_name: 'Area 2' })];
    render(App, { props: { config: baseConfig } });
    expect(screen.getByText('Any Service Body')).toBeInTheDocument();
  });

  test('service body dropdown is hidden when service_body column is not configured', async () => {
    config.columns = ['time', 'name', 'location', 'address'];
    dataState.meetings = [makeMeeting({ id_bigint: '1', service_body_name: 'Area 1' }), makeMeeting({ id_bigint: '2', service_body_name: 'Area 2' })];
    render(App, { props: { config: baseConfig } });
    expect(screen.queryByText('Any Service Body')).not.toBeInTheDocument();
  });

  test('service body dropdown is hidden when only one service body exists', async () => {
    dataState.meetings = [makeMeeting({ id_bigint: '1', service_body_name: 'Area 1' }), makeMeeting({ id_bigint: '2', service_body_name: 'Area 1' })];
    render(App, { props: { config: baseConfig } });
    expect(screen.queryByText('Any Service Body')).not.toBeInTheDocument();
  });

  test('selecting a service body filters meetings', async () => {
    dataState.meetings = [
      makeMeeting({ id_bigint: '1', meeting_name: 'Area 1 Meeting', service_body_name: 'Area 1' }),
      makeMeeting({ id_bigint: '2', meeting_name: 'Area 2 Meeting', service_body_name: 'Area 2' })
    ];
    render(App, { props: { config: baseConfig } });

    await fireEvent.click(screen.getByText('Any Service Body'));
    await fireEvent.click(screen.getByRole('button', { name: 'Area 1' }));

    expect(screen.getAllByText('Area 1 Meeting')[0]).toBeInTheDocument();
    expect(screen.queryByText('Area 2 Meeting')).not.toBeInTheDocument();
  });

  test('service body filter is included in active filter count and shows clear button', async () => {
    dataState.meetings = [
      makeMeeting({ id_bigint: '1', meeting_name: 'Area 1 Meeting', service_body_name: 'Area 1' }),
      makeMeeting({ id_bigint: '2', meeting_name: 'Area 2 Meeting', service_body_name: 'Area 2' })
    ];
    render(App, { props: { config: baseConfig } });

    await fireEvent.click(screen.getByText('Any Service Body'));
    await fireEvent.click(screen.getByRole('button', { name: 'Area 1' }));

    expect(screen.getByText('Clear all filters')).toBeInTheDocument();
  });

  test('clear all filters resets service body selection', async () => {
    dataState.meetings = [
      makeMeeting({ id_bigint: '1', meeting_name: 'Area 1 Meeting', service_body_name: 'Area 1' }),
      makeMeeting({ id_bigint: '2', meeting_name: 'Area 2 Meeting', service_body_name: 'Area 2' })
    ];
    render(App, { props: { config: baseConfig } });

    await fireEvent.click(screen.getByText('Any Service Body'));
    await fireEvent.click(screen.getByRole('button', { name: 'Area 1' }));
    await fireEvent.click(screen.getByText('Clear all filters'));

    expect(screen.getByText('Any Service Body')).toBeInTheDocument();
  });
});

describe('meeting detail', () => {
  async function navigateToDetail(meeting: ProcessedMeeting) {
    dataState.meetings = [meeting];
    render(App, { props: { config: baseConfig } });
    await fireEvent.click(screen.getAllByText(meeting.meeting_name)[0]!);
    await waitFor(() => expect(screen.getByText('Back to meetings')).toBeInTheDocument());
  }

  test('clicking a meeting shows detail view', async () => {
    await navigateToDetail(makeMeeting({ meeting_name: 'Monday Night Meeting' }));
    expect(screen.getByText(/7:00 PM/)).toBeInTheDocument();
  });

  test('back button returns to list', async () => {
    dataState.meetings = [makeMeeting({ meeting_name: 'Monday Night Meeting' })];
    render(App, { props: { config: baseConfig } });

    await fireEvent.click(screen.getAllByText('Monday Night Meeting')[0]!);
    await waitFor(() => screen.getByText('Back to meetings'));
    await fireEvent.click(screen.getByText('Back to meetings'));

    await waitFor(() => expect(screen.getAllByText('Monday Night Meeting')[0]).toBeInTheDocument());
  });

  test('browser Back (reactive URL change) closes the detail and returns to the list', async () => {
    dataState.meetings = [makeMeeting({ meeting_name: 'Monday Night Meeting' })];
    routerLoc.value = '/monday-night-meeting-1';
    render(App, { props: { config: baseConfig } });
    await waitFor(() => expect(screen.getByText('Back to meetings')).toBeInTheDocument());

    // Simulate the browser Back button: the router's reactive location changes,
    // with no in-app action. Selection is URL-derived, so the detail must close.
    routerLoc.value = '/';
    await waitFor(() => expect(screen.queryByText('Back to meetings')).not.toBeInTheDocument());
    expect(screen.getAllByText('Monday Night Meeting')[0]).toBeInTheDocument();
  });

  test('shows time range when duration is present', async () => {
    await navigateToDetail(makeMeeting({ start_time: '19:00:00', duration_time: '01:30:00' }));
    expect(screen.getByText(/7:00 PM/)).toBeInTheDocument();
    expect(screen.getByText(/8:30 PM/)).toBeInTheDocument();
  });

  test('falls back to formattedTime when no duration', async () => {
    await navigateToDetail(makeMeeting({ duration_time: '', formattedTime: '7:00 PM' }));
    expect(screen.getByText(/7:00 PM/)).toBeInTheDocument();
  });

  test('shows timezone abbreviation when time_zone is set', async () => {
    await navigateToDetail(makeMeeting({ time_zone: 'America/New_York' }));
    expect(screen.getByText(/E[DS]T/)).toBeInTheDocument();
  });

  test('shows In-Person badge for in-person meetings', async () => {
    await navigateToDetail(makeMeeting({ isInPerson: true, isVirtual: false }));
    expect(screen.getByText('In-Person')).toBeInTheDocument();
  });

  test('shows Virtual badge for virtual meetings', async () => {
    await navigateToDetail(makeMeeting({ venue_type: 2, isInPerson: false, isVirtual: true, latitude: 0, longitude: 0 }));
    expect(screen.getByText('Virtual')).toBeInTheDocument();
  });

  test('shows both badges for hybrid meetings', async () => {
    await navigateToDetail(makeMeeting({ venue_type: 3, isInPerson: true, isVirtual: true }));
    expect(screen.getByText('In-Person')).toBeInTheDocument();
    expect(screen.getByText('Virtual')).toBeInTheDocument();
  });

  test('shows format buttons when formats exist', async () => {
    const fmt = makeFormat({ id: '1', name_string: 'Open', description_string: 'Open to all' });
    await navigateToDetail(makeMeeting({ resolvedFormats: [fmt] }));
    expect(screen.getByText('Open')).toBeInTheDocument();
  });

  test('shows address for in-person meetings', async () => {
    await navigateToDetail(makeMeeting({ isInPerson: true, formattedAddress: '123 Main St, Anytown, CA, 90210' }));
    expect(screen.getAllByText('123 Main St, Anytown, CA, 90210').length).toBeGreaterThanOrEqual(1);
  });

  test('shows location_text when present', async () => {
    await navigateToDetail(makeMeeting({ isInPerson: true, location_text: 'Community Center', formattedAddress: '123 Main St' }));
    expect(screen.getAllByText('Community Center').length).toBeGreaterThan(0);
  });

  test('shows location_info when present', async () => {
    await navigateToDetail(makeMeeting({ isInPerson: true, location_info: 'Room 201', formattedAddress: '123 Main St' }));
    expect(screen.getByText('Room 201')).toBeInTheDocument();
  });

  test('shows virtual meeting join link', async () => {
    await navigateToDetail(
      makeMeeting({
        venue_type: 2,
        isInPerson: false,
        isVirtual: true,
        latitude: 0,
        longitude: 0,
        virtual_meeting_link: 'https://zoom.us/j/123456'
      })
    );
    expect(screen.getByText('Zoom')).toBeInTheDocument();
  });

  test('shows generic join label when provider is unknown', async () => {
    await navigateToDetail(
      makeMeeting({
        venue_type: 2,
        isInPerson: false,
        isVirtual: true,
        latitude: 0,
        longitude: 0,
        virtual_meeting_link: 'https://unknown-platform.example.com/room/42'
      })
    );
    expect(screen.getByText('Join Meeting')).toBeInTheDocument();
  });

  test('shows virtual meeting additional info', async () => {
    await navigateToDetail(
      makeMeeting({
        venue_type: 2,
        isInPerson: false,
        isVirtual: true,
        latitude: 0,
        longitude: 0,
        virtual_meeting_link: 'https://zoom.us/j/123',
        virtual_meeting_additional_info: 'Password: 1234'
      })
    );
    expect(screen.getByText('Password: 1234')).toBeInTheDocument();
  });

  test('shows comments/notes when present', async () => {
    await navigateToDetail(makeMeeting({ comments: 'Bring your own coffee' }));
    expect(screen.getByText('Notes')).toBeInTheDocument();
    expect(screen.getByText('Bring your own coffee')).toBeInTheDocument();
  });

  test('shows service body when present', async () => {
    await navigateToDetail(makeMeeting({ service_body_name: 'Greater Metro ASC' }));
    expect(screen.getByText('Service Body')).toBeInTheDocument();
    expect(screen.getByText('Greater Metro ASC')).toBeInTheDocument();
  });

  test('shows email contact when present', async () => {
    await navigateToDetail(makeMeeting({ email_contact: 'info@example.org' }));
    expect(screen.getByText('Contact')).toBeInTheDocument();
    expect(screen.getByText('info@example.org')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'info@example.org' })).toHaveAttribute('href', 'mailto:info@example.org');
  });

  test('hides notes section when comments is empty', async () => {
    await navigateToDetail(makeMeeting({ comments: '' }));
    expect(screen.queryByText('Notes')).not.toBeInTheDocument();
  });

  test('hides service body section when not present', async () => {
    await navigateToDetail(makeMeeting({ service_body_name: undefined }));
    expect(screen.queryByText('Service Body')).not.toBeInTheDocument();
  });

  test('hides contact section when email not present', async () => {
    await navigateToDetail(makeMeeting({ email_contact: undefined }));
    expect(screen.queryByText('Contact')).not.toBeInTheDocument();
  });

  test('hides address section for virtual-only meetings', async () => {
    await navigateToDetail(makeMeeting({ venue_type: 2, isInPerson: false, isVirtual: true, latitude: 0, longitude: 0 }));
    expect(screen.queryByText('123 Main St, Anytown, CA, 90210')).not.toBeInTheDocument();
  });

  test('shows "Also at this location" section when other meetings share the same address', async () => {
    const primary = makeMeeting({ id_bigint: '1', meeting_name: 'Monday Night Meeting', location_street: '123 Main St', location_municipality: 'Anytown' });
    const sibling = makeMeeting({
      id_bigint: '2',
      meeting_name: 'Thursday Noon Group',
      weekday_tinyint: 5,
      formattedTime: '12:00 PM',
      location_street: '123 Main St',
      location_municipality: 'Anytown'
    });
    dataState.meetings = [primary, sibling];
    render(App, { props: { config: baseConfig } });
    await fireEvent.click(screen.getAllByText('Monday Night Meeting')[0]!);
    await waitFor(() => expect(screen.getByText('Back to meetings')).toBeInTheDocument());

    expect(screen.getByText('Also at this location')).toBeInTheDocument();
    expect(screen.getByText('Thursday Noon Group')).toBeInTheDocument();
  });

  test('"Also at this location" link points to the sibling meeting detail route', async () => {
    const primary = makeMeeting({ id_bigint: '1', meeting_name: 'Monday Night Meeting', location_street: '123 Main St', location_municipality: 'Anytown' });
    const sibling = makeMeeting({
      id_bigint: '2',
      meeting_name: 'Thursday Noon Group',
      weekday_tinyint: 5,
      formattedTime: '12:00 PM',
      location_street: '123 Main St',
      location_municipality: 'Anytown'
    });
    dataState.meetings = [primary, sibling];
    render(App, { props: { config: baseConfig } });
    await fireEvent.click(screen.getAllByText('Monday Night Meeting')[0]!);
    await waitFor(() => expect(screen.getByText('Back to meetings')).toBeInTheDocument());

    const btn = screen.getByRole('button', { name: 'Thursday Noon Group' });
    expect(btn).toBeInTheDocument();
  });

  test('does not show "Also at this location" when no other meetings share the address', async () => {
    const primary = makeMeeting({ id_bigint: '1', meeting_name: 'Monday Night Meeting', location_street: '123 Main St', location_municipality: 'Anytown' });
    const other = makeMeeting({ id_bigint: '2', meeting_name: 'Different Location Group', location_street: '456 Oak Ave', location_municipality: 'Anytown' });
    dataState.meetings = [primary, other];
    render(App, { props: { config: baseConfig } });
    await fireEvent.click(screen.getAllByText('Monday Night Meeting')[0]!);
    await waitFor(() => expect(screen.getByText('Back to meetings')).toBeInTheDocument());

    expect(screen.queryByText('Also at this location')).not.toBeInTheDocument();
  });

  test('does not show "Also at this location" for virtual meetings', async () => {
    const primary = makeMeeting({
      id_bigint: '1',
      meeting_name: 'Monday Night Meeting',
      venue_type: 2,
      isInPerson: false,
      isVirtual: true,
      latitude: 0,
      longitude: 0,
      location_street: '123 Main St',
      location_municipality: 'Anytown'
    });
    const sibling = makeMeeting({
      id_bigint: '2',
      meeting_name: 'Thursday Noon Group',
      venue_type: 2,
      isInPerson: false,
      isVirtual: true,
      latitude: 0,
      longitude: 0,
      location_street: '123 Main St',
      location_municipality: 'Anytown'
    });
    dataState.meetings = [primary, sibling];
    render(App, { props: { config: baseConfig } });
    await fireEvent.click(screen.getAllByText('Monday Night Meeting')[0]!);
    await waitFor(() => expect(screen.getByText('Back to meetings')).toBeInTheDocument());

    expect(screen.queryByText('Also at this location')).not.toBeInTheDocument();
  });

  test('does not include the current meeting in "Also at this location"', async () => {
    const primary = makeMeeting({ id_bigint: '1', meeting_name: 'Monday Night Meeting', location_street: '123 Main St', location_municipality: 'Anytown' });
    dataState.meetings = [primary];
    render(App, { props: { config: baseConfig } });
    await fireEvent.click(screen.getAllByText('Monday Night Meeting')[0]!);
    await waitFor(() => expect(screen.getByText('Back to meetings')).toBeInTheDocument());

    expect(screen.queryByText('Also at this location')).not.toBeInTheDocument();
  });
});

describe('deep-link', () => {
  test('shows meeting detail when URL has trailing slash (direct navigation)', () => {
    const meeting = makeMeeting({ id_bigint: '6', meeting_name: '90-90 Group' });
    dataState.meetings = [meeting];
    routerLoc.value = '/90-90-group-6/';
    render(App, { props: { config: baseConfig } });
    expect(screen.getByText('Back to meetings')).toBeInTheDocument();
  });

  test('shows meeting detail when URL has no trailing slash', () => {
    const meeting = makeMeeting({ id_bigint: '6', meeting_name: '90-90 Group' });
    dataState.meetings = [meeting];
    routerLoc.value = '/90-90-group-6';
    render(App, { props: { config: baseConfig } });
    expect(screen.getByText('Back to meetings')).toBeInTheDocument();
  });

  test('shows meeting detail when URL has trailing slash and querystring', () => {
    const meeting = makeMeeting({ id_bigint: '6', meeting_name: '90-90 Group' });
    dataState.meetings = [meeting];
    // router.location contains only the path; querystring is separated by the router
    routerLoc.value = '/90-90-group-6/';
    render(App, { props: { config: baseConfig } });
    expect(screen.getByText('Back to meetings')).toBeInTheDocument();
  });

  test('shows meeting list when URL path does not match any meeting', () => {
    dataState.meetings = [makeMeeting({ id_bigint: '6', meeting_name: '90-90 Group' })];
    routerLoc.value = '/';
    render(App, { props: { config: baseConfig } });
    expect(screen.queryByText('Back to meetings')).not.toBeInTheDocument();
    expect(screen.getAllByText('90-90 Group')[0]).toBeInTheDocument();
  });
});

describe('deep-link lazy loading', () => {
  beforeEach(() => {
    vi.mocked(loadMeetingById).mockClear();
    vi.mocked(loadData).mockClear();
    vi.mocked(loadVirtualData).mockClear();
  });

  test('a direct meeting URL fetches just that meeting — no full load, no geolocation', async () => {
    routerLoc.value = '/surrender-to-win-146548';
    render(App, { props: { config: { ...baseConfig, geolocation: true } } });
    await waitFor(() => expect(loadMeetingById).toHaveBeenCalledWith('https://test.example.org/main_server', '146548'));
    expect(loadData).not.toHaveBeenCalled();
    expect(loadVirtualData).not.toHaveBeenCalled();
  });

  test('does not re-fetch a meeting already present in the loaded set', async () => {
    dataState.meetings = [makeMeeting({ id_bigint: '146548' })];
    routerLoc.value = '/surrender-to-win-146548';
    render(App, { props: { config: baseConfig } });
    // The meeting is already loaded (e.g. navigated from the list), so no by-id fetch.
    expect(loadMeetingById).not.toHaveBeenCalled();
  });

  test('navigating back to the list triggers the full load, once', async () => {
    routerLoc.value = '/surrender-to-win-146548';
    render(App, { props: { config: baseConfig } });
    await waitFor(() => expect(loadMeetingById).toHaveBeenCalled());
    expect(loadData).not.toHaveBeenCalled();

    routerLoc.value = '/'; // simulate "Back to meetings"
    await waitFor(() => expect(loadData).toHaveBeenCalledTimes(1));

    // Returning to a meeting and back again must not reload.
    routerLoc.value = '/surrender-to-win-146548';
    routerLoc.value = '/';
    expect(loadData).toHaveBeenCalledTimes(1);
  });
});

describe('geolocation', () => {
  const geoConfig: AppConfig = { ...baseConfig, geolocation: true };

  afterEach(() => {
    // Restore geolocation to undefined after each test
    Object.defineProperty(navigator, 'geolocation', { value: undefined, configurable: true });
  });

  function mockGeo(impl: (success: PositionCallback, error: PositionErrorCallback) => void) {
    Object.defineProperty(navigator, 'geolocation', {
      value: { getCurrentPosition: vi.fn(impl) },
      configurable: true
    });
  }

  test('shows error when geolocation API is unavailable', async () => {
    Object.defineProperty(navigator, 'geolocation', { value: undefined, configurable: true });
    render(App, { props: { config: geoConfig } });
    await waitFor(() => expect(dataState.error).toBe('Unable to get location'));
  });

  test('calls loadDataByCoordinates with position coordinates on success', async () => {
    mockGeo((success) => success({ coords: { latitude: 35.1, longitude: -80.2 } } as GeolocationPosition));
    render(App, { props: { config: geoConfig } });
    await waitFor(() => expect(vi.mocked(loadDataByCoordinates)).toHaveBeenCalledWith(geoConfig.serverUrl, 35.1, -80.2, geoConfig.geolocationRadius));
  });

  test('geolocationOnLoad: false loads the full list without asking for location', async () => {
    const getCurrentPosition = vi.fn();
    Object.defineProperty(navigator, 'geolocation', { value: { getCurrentPosition }, configurable: true });
    vi.mocked(loadData).mockClear();
    render(App, { props: { config: { ...geoConfig, geolocationOnLoad: false } } });
    await waitFor(() => expect(vi.mocked(loadData)).toHaveBeenCalledWith(geoConfig.serverUrl, []));
    expect(getCurrentPosition).not.toHaveBeenCalled();
  });

  test('sets geoActive on success', async () => {
    mockGeo((success) => success({ coords: { latitude: 35.1, longitude: -80.2 } } as GeolocationPosition));
    render(App, { props: { config: geoConfig } });
    await waitFor(() => {
      expect(uiState.geoActive).toBe(true);
      expect(uiState.view).toBe('list');
    });
  });

  test('does not set geoActive when loadDataByCoordinates sets an error', async () => {
    mockGeo((success) => success({ coords: { latitude: 35.1, longitude: -80.2 } } as GeolocationPosition));
    vi.mocked(loadDataByCoordinates).mockImplementationOnce(async () => {
      dataState.error = 'Server error';
    });
    render(App, { props: { config: geoConfig } });
    await waitFor(() => expect(vi.mocked(loadDataByCoordinates)).toHaveBeenCalled());
    expect(uiState.geoActive).toBe(false);
  });

  test('shows location denied message on permission error (code 1)', async () => {
    mockGeo((_, error) => error({ code: 1 } as GeolocationPositionError));
    render(App, { props: { config: geoConfig } });
    await waitFor(() => expect(dataState.error).toBe('Location access denied'));
  });

  test('shows location unavailable message on error code 2', async () => {
    mockGeo((_, error) => error({ code: 2 } as GeolocationPositionError));
    render(App, { props: { config: geoConfig } });
    await waitFor(() => expect(dataState.error).toBe('Location unavailable'));
  });

  test('shows timeout message on error code 3', async () => {
    mockGeo((_, error) => error({ code: 3 } as GeolocationPositionError));
    render(App, { props: { config: geoConfig } });
    await waitFor(() => expect(dataState.error).toBe('Location request timed out'));
  });

  test('sets loading false after geolocation error', async () => {
    mockGeo((_, error) => error({ code: 1 } as GeolocationPositionError));
    render(App, { props: { config: geoConfig } });
    await waitFor(() => expect(dataState.loading).toBe(false));
  });

  test('hard timeout clears the spinner when getCurrentPosition never resolves', async () => {
    // Simulate a permission prompt that the user never dismisses — the success
    // and error callbacks are never invoked. Without a wall-clock timeout this
    // is the spinner-hang from issue #5.
    mockGeo(() => {
      /* no-op: never call success or error */
    });
    vi.useFakeTimers();
    try {
      render(App, { props: { config: geoConfig } });
      // Loading is set synchronously by attemptGeolocation, but we wrap in
      // waitFor so any microtasks (Permissions API pre-check) settle first.
      await vi.waitFor(() => expect(dataState.loading).toBe(true));
      // Advance past the wall-clock ceiling.
      await vi.advanceTimersByTimeAsync(16000);
      expect(dataState.loading).toBe(false);
      expect(dataState.error).toBe('Location request timed out');
    } finally {
      vi.useRealTimers();
    }
  });

  test('skips the prompt when Permissions API reports denied', async () => {
    // If the user has previously blocked location for this origin, the
    // Permissions API short-circuits us to the denied state without ever
    // calling getCurrentPosition.
    const geoSpy = vi.fn();
    mockGeo(geoSpy);
    const permsQuery = vi.fn().mockResolvedValue({ state: 'denied' });
    Object.defineProperty(navigator, 'permissions', {
      value: { query: permsQuery },
      configurable: true
    });
    try {
      render(App, { props: { config: geoConfig } });
      await waitFor(() => expect(dataState.error).toBe('Location access denied'));
      expect(geoSpy).not.toHaveBeenCalled();
      expect(permsQuery).toHaveBeenCalledWith({ name: 'geolocation' });
    } finally {
      // @ts-expect-error — delete is fine on the override
      delete (navigator as Navigator & { permissions?: unknown }).permissions;
    }
  });

  test('falls through to getCurrentPosition when Permissions API throws', async () => {
    // Safari / older browsers throw on permissions.query — must not block geo.
    mockGeo((success) => success({ coords: { latitude: 35.1, longitude: -80.2 } } as GeolocationPosition));
    Object.defineProperty(navigator, 'permissions', {
      value: {
        query: vi.fn().mockRejectedValue(new Error('not supported'))
      },
      configurable: true
    });
    try {
      render(App, { props: { config: geoConfig } });
      await waitFor(() => expect(vi.mocked(loadDataByCoordinates)).toHaveBeenCalledWith(geoConfig.serverUrl, 35.1, -80.2, geoConfig.geolocationRadius));
    } finally {
      // @ts-expect-error — delete is fine on the override
      delete (navigator as Navigator & { permissions?: unknown }).permissions;
    }
  });

  test('manual address fallback calls loadDataByAddress with the typed query', async () => {
    mockGeo((_, error) => error({ code: 1 } as GeolocationPositionError));
    vi.mocked(loadDataByAddress).mockResolvedValueOnce({ lat: 35.1, lng: -80.2, displayName: 'Charlotte, NC' });
    render(App, { props: { config: geoConfig } });
    // Wait for the error state + address form to render
    await waitFor(() => expect(dataState.error).toBe('Location access denied'));
    const input = await screen.findByLabelText('Search by address');
    await fireEvent.input(input, { target: { value: 'Charlotte, NC' } });
    const submit = screen.getAllByRole('button', { name: 'Search by address' }).at(-1)!;
    await fireEvent.click(submit);
    await waitFor(() => expect(vi.mocked(loadDataByAddress)).toHaveBeenCalledWith(geoConfig.serverUrl, 'Charlotte, NC', geoConfig.geolocationRadius));
    await waitFor(() => expect(uiState.geoActive).toBe(true));
    expect(uiState.userLocation).toEqual({ lat: 35.1, lng: -80.2 });
  });

  test('manual address fallback surfaces geocoding error as page-level message', async () => {
    mockGeo((_, error) => error({ code: 1 } as GeolocationPositionError));
    vi.mocked(loadDataByAddress).mockImplementationOnce(async () => {
      dataState.error = 'Could not find that location.';
      return null;
    });
    render(App, { props: { config: geoConfig } });
    await waitFor(() => expect(dataState.error).toBe('Location access denied'));
    const input = await screen.findByLabelText('Search by address');
    await fireEvent.input(input, { target: { value: 'asdfqwerty' } });
    const submit = screen.getAllByRole('button', { name: 'Search by address' }).at(-1)!;
    await fireEvent.click(submit);
    // loadDataByAddress owns the error message — the page-level error
    // updates to reflect what the user just tried.
    await waitFor(() => expect(dataState.error).toBe('Could not find that location.'));
  });
});

describe('defaultDay', () => {
  test("'today' pre-selects the current weekday filter on load", async () => {
    render(App, { props: { config: { ...baseConfig, defaultDay: 'today' } } });
    await waitFor(() => expect(uiState.filters.weekdays).toEqual([todayWeekday()]));
  });

  test('unset leaves the weekday filter empty', async () => {
    render(App, { props: { config: baseConfig } });
    await waitFor(() => expect(loadData).toHaveBeenCalled());
    expect(uiState.filters.weekdays).toEqual([]);
  });

  test('is ignored in virtual finder mode', async () => {
    render(App, { props: { config: { ...baseConfig, virtual: true, defaultDay: 'today' } } });
    await waitFor(() => expect(loadVirtualData).toHaveBeenCalled());
    expect(uiState.filters.weekdays).toEqual([]);
  });
});

describe('virtual finder mode', () => {
  beforeEach(() => {
    vi.mocked(loadData).mockClear();
    vi.mocked(loadVirtualData).mockClear();
  });

  test('loads virtual data on mount and skips the normal/geo load', async () => {
    render(App, { props: { config: { ...baseConfig, virtual: true } } });
    await waitFor(() => expect(loadVirtualData).toHaveBeenCalled());
    expect(loadData).not.toHaveBeenCalled();
  });

  test('passes the selected weekday to loadVirtualData', async () => {
    uiState.virtualDay = 4; // Wednesday
    render(App, { props: { config: { ...baseConfig, virtual: true } } });
    await waitFor(() => expect(loadVirtualData).toHaveBeenCalledWith('https://test.example.org/main_server', [], 4));
  });
});

describe('App — ?view= URL parameter', () => {
  afterEach(() => {
    window.history.replaceState(null, '', '/');
  });

  test.each([
    // Host CMSs use ?view= for their own routing, e.g. Joomla's ?option=com_content&view=article
    ['?option=com_content&view=article&id=1', 'both', 'both'],
    ['?view=featured', 'map', 'map'],
    ['?view=', 'both', 'both'],
    ['', 'both', 'both'],
    ['?view=list', 'both', 'list'],
    ['?view=map', 'list', 'map'],
    ['?view=both', 'list', 'both']
  ] as const)('%s with configured view %s shows %s', (search, configured, expected) => {
    window.history.replaceState(null, '', `/${search}`);
    render(App, { props: { config: { ...baseConfig, view: configured } } });
    expect(uiState.view).toBe(expected);
  });
});

describe('location search bar', () => {
  const initial = { geolocationRadius: config.geolocationRadius, distanceUnit: config.distanceUnit };
  const place = { lat: 52.52, lng: 13.4, displayName: 'Berlin' };

  // Like the real one, set `loading`, which takes the controls off the page
  function mockAddressSearch(result: typeof place | null, error: string | null = null) {
    vi.mocked(loadDataByAddress).mockImplementationOnce(async () => {
      dataState.loading = true;
      dataState.error = null;
      await new Promise((resolve) => setTimeout(resolve, 20));
      dataState.error = error;
      dataState.loading = false;
      return result;
    });
  }

  async function search(query: string) {
    const input = screen.getByPlaceholderText('City, zip, or address...');
    await fireEvent.input(input, { target: { value: query } });
    await fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(screen.queryByPlaceholderText('City, zip, or address...')).not.toBeInTheDocument());
    return screen.findByPlaceholderText('City, zip, or address...');
  }

  beforeEach(async () => {
    config.geolocation = true;
    uiState.locationSearch.mode = 'location';
    uiState.locationSearch.query = '';
    uiState.locationSearch.error = '';
    dataState.meetings = [makeMeeting()];
    render(App, { props: { config: baseConfig } });
    await screen.findByPlaceholderText('City, zip, or address...');
  });

  afterEach(() => {
    config.geolocation = false;
    uiState.locationSearch.mode = 'filter';
    uiState.geoActive = false;
    uiState.userLocation = undefined;
    uiState.geoRadius = 0;
    uiState.nearMeRadius = 0;
    config.geolocationRadius = initial.geolocationRadius;
    config.distanceUnit = initial.distanceUnit;
  });

  test('keeps its text and mode after a search', async () => {
    mockAddressSearch(place);
    expect(await search('Berlin')).toHaveValue('Berlin');
    await waitFor(() => expect(uiState.userLocation).toEqual({ lat: 52.52, lng: 13.4 }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  test('keeps the chosen distance, and loads enough to widen it later', async () => {
    config.geolocationRadius = 75;
    uiState.nearMeRadius = 25;
    mockAddressSearch(place);
    await search('Berlin');
    expect(vi.mocked(loadDataByAddress)).toHaveBeenLastCalledWith(config.serverUrl, 'Berlin', 75);
    expect(await screen.findByText(/Near Me\s*·\s*25\s*mi/)).toBeInTheDocument();
    expect(uiState.geoRadius).toBe(25);
  });

  test('in auto-radius mode, loads just the chosen distance, in miles', async () => {
    config.geolocationRadius = -50;
    config.distanceUnit = 'km';
    uiState.nearMeRadius = 40;
    mockAddressSearch(place);
    await search('Berlin');
    const miles = vi.mocked(loadDataByAddress).mock.lastCall![2];
    expect(miles).toBeCloseTo(24.85, 1);
    await waitFor(() => expect(uiState.geoRadius).toBe(miles));
  });

  test('says when the place is not found, until the text changes', async () => {
    mockAddressSearch(null, "Couldn't find that location");
    const input = await search('Atlantis');
    expect(input).toHaveValue('Atlantis');
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't find that location");
    expect(dataState.error).toBeNull();
    await fireEvent.input(screen.getByPlaceholderText('City, zip, or address...'), { target: { value: 'Atlanta' } });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
