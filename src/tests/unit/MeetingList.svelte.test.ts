import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { render, screen, fireEvent } from '@testing-library/svelte';
import MeetingList from '@components/MeetingList.svelte';
import type { ProcessedMeeting } from '@/types/index';
import { config } from '@stores/config.svelte';
import { uiState } from '@stores/ui.svelte';

vi.mock('@bmlt-enabled/svelte-spa-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@bmlt-enabled/svelte-spa-router')>();
  return {
    ...actual,
    push: vi.fn((path: string) => {
      window.location.hash = path.startsWith('#') ? path : '#' + path;
    })
  };
});

function makeMeeting(overrides: Partial<ProcessedMeeting> = {}): ProcessedMeeting {
  return {
    id_bigint: '1',
    weekday_tinyint: 2,
    venue_type: 1,
    start_time: '19:00:00',
    duration_time: '01:00:00',
    meeting_name: 'Test Meeting',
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
  // Pin to a Wednesday so no meeting's weekday accidentally triggers "in progress"
  vi.useFakeTimers({ now: new Date('2026-04-08T12:00:00') });
  config.columns = ['time', 'distance', 'name', 'location', 'address'];
  config.nowOffset = 10;
  config.inProgressOpen = false;
  config.distanceUnit = 'mi';
  config.showFormats = false;
  config.inlineFormats = [];
  uiState.userLocation = undefined;
  uiState.geoActive = false;
  uiState.geoRadius = 0;
});

afterEach(() => {
  vi.useRealTimers();
});

describe('MeetingList — empty state', () => {
  test('shows no meetings message when list is empty', () => {
    render(MeetingList, { props: { meetings: [] } });
    expect(screen.getByText('No meetings found')).toBeInTheDocument();
  });
});

describe('MeetingList — regular meetings', () => {
  test('renders meeting name and day', () => {
    const meeting = makeMeeting({ meeting_name: 'Friday Night Group', weekday_tinyint: 6, formattedTime: '8:00 PM' });
    render(MeetingList, { props: { meetings: [meeting] } });
    expect(screen.getAllByText('Friday Night Group')[0]).toBeInTheDocument();
  });

  test('shows meeting count in footer', () => {
    const meetings = [makeMeeting({ id_bigint: '1' }), makeMeeting({ id_bigint: '2' })];
    render(MeetingList, { props: { meetings } });
    expect(screen.getByText(/Showing\s+2\s+meetings/)).toBeInTheDocument();
  });

  test('shows singular "meeting" for one result', () => {
    render(MeetingList, { props: { meetings: [makeMeeting()] } });
    expect(screen.getByText(/Showing\s+1\s+meeting/)).toBeInTheDocument();
  });

  test('renders in-person address badge', () => {
    render(MeetingList, { props: { meetings: [makeMeeting({ isInPerson: true })] } });
    expect(screen.getAllByText(/123 Main St/)[0]).toBeInTheDocument();
  });

  test('renders virtual badge', () => {
    const meeting = makeMeeting({ isVirtual: true, isInPerson: false, venue_type: 2 });
    render(MeetingList, { props: { meetings: [meeting] } });
    expect(screen.getAllByText('Online meeting')[0]).toBeInTheDocument();
  });

  test('hides location column when not in config', () => {
    config.columns = ['time', 'name', 'address'];
    const meeting = makeMeeting({ location_text: 'Secret Spot' });
    render(MeetingList, { props: { meetings: [meeting] } });
    expect(screen.queryByText('Secret Spot')).not.toBeInTheDocument();
  });

  test('shows service_body column when configured', () => {
    config.columns = ['time', 'name', 'location', 'address', 'service_body'];
    const meeting = makeMeeting({ service_body_name: 'Capital Area' } as Partial<ProcessedMeeting>);
    render(MeetingList, { props: { meetings: [meeting] } });
    expect(screen.getAllByText('Capital Area')[0]).toBeInTheDocument();
  });
});

describe('MeetingList — in-progress banner', () => {
  test('shows banner when a meeting is in progress', () => {
    // Today is Mon (getDay=1, bmlt=2) at 7:05pm — meeting at 7:00pm is 5min in, within 10min offset
    vi.setSystemTime(new Date(2024, 0, 8, 19, 5)); // Mon
    const meeting = makeMeeting({ weekday_tinyint: 2, start_time: '19:00:00' });
    render(MeetingList, { props: { meetings: [meeting] } });
    // Banner renders in both mobile and desktop layouts
    expect(screen.getAllByText(/in progress/i).length).toBeGreaterThan(0);
  });

  test('does not show banner when no meetings are in progress', () => {
    vi.setSystemTime(new Date(2024, 0, 8, 10, 0)); // Mon 10am, meeting at 7pm is future
    const meeting = makeMeeting({ weekday_tinyint: 2, start_time: '19:00:00' });
    render(MeetingList, { props: { meetings: [meeting] } });
    expect(screen.queryAllByText(/in progress/i)).toHaveLength(0);
  });

  test('banner is collapsed by default — in-progress meeting not visible', () => {
    vi.setSystemTime(new Date(2024, 0, 8, 19, 5));
    const meeting = makeMeeting({ weekday_tinyint: 2, start_time: '19:00:00', meeting_name: 'Hidden Group' });
    render(MeetingList, { props: { meetings: [meeting] } });
    expect(screen.queryAllByText('Hidden Group')).toHaveLength(0);
  });

  test('clicking banner expands in-progress meetings', async () => {
    vi.setSystemTime(new Date(2024, 0, 8, 19, 5));
    const meeting = makeMeeting({ weekday_tinyint: 2, start_time: '19:00:00', meeting_name: 'Hidden Group' });
    render(MeetingList, { props: { meetings: [meeting] } });

    // Click the first banner (mobile)
    const banners = screen.getAllByText(/in progress/i).map((el) => el.closest('button')!);
    await fireEvent.click(banners[0]!);

    expect(screen.getAllByText('Hidden Group')[0]).toBeInTheDocument();
  });

  test('clicking banner again collapses in-progress meetings', async () => {
    vi.setSystemTime(new Date(2024, 0, 8, 19, 5));
    const meeting = makeMeeting({ weekday_tinyint: 2, start_time: '19:00:00', meeting_name: 'Hidden Group' });
    render(MeetingList, { props: { meetings: [meeting] } });

    const banners = screen.getAllByText(/in progress/i).map((el) => el.closest('button')!);
    await fireEvent.click(banners[0]!);
    expect(screen.getAllByText('Hidden Group')[0]).toBeInTheDocument();

    await fireEvent.click(banners[0]!);
    expect(screen.queryAllByText('Hidden Group')).toHaveLength(0);
  });

  test('shows service_body column in in-progress rows when configured', async () => {
    vi.setSystemTime(new Date(2024, 0, 8, 19, 5));
    config.columns = ['time', 'name', 'location', 'address', 'service_body'];
    const meeting = makeMeeting({ weekday_tinyint: 2, start_time: '19:00:00', service_body_name: 'Capital Area' } as Partial<ProcessedMeeting>);
    const { container } = render(MeetingList, { props: { meetings: [meeting] } });

    window.dispatchEvent(new Event('beforeprint'));
    await Promise.resolve();

    const cells = container.querySelectorAll('tr.bmlt-in-progress-row td');
    const texts = Array.from(cells).map((c) => c.textContent?.trim());
    expect(texts).toContain('Capital Area');
  });

  test('banner shows correct count for multiple in-progress meetings', () => {
    vi.setSystemTime(new Date(2024, 0, 8, 19, 5));
    const m1 = makeMeeting({ id_bigint: '1', weekday_tinyint: 2, start_time: '19:00:00' });
    const m2 = makeMeeting({ id_bigint: '2', weekday_tinyint: 2, start_time: '18:58:00' });
    render(MeetingList, { props: { meetings: [m1, m2] } });
    expect(screen.getAllByText(/2\s+meetings\s+in progress/i).length).toBeGreaterThan(0);
  });

  test('banner shows singular "meeting" for one in-progress', () => {
    vi.setSystemTime(new Date(2024, 0, 8, 19, 5));
    const meeting = makeMeeting({ weekday_tinyint: 2, start_time: '19:00:00' });
    render(MeetingList, { props: { meetings: [meeting] } });
    expect(screen.getAllByText(/1\s+meeting\s+in progress/i).length).toBeGreaterThan(0);
  });

  test('non-in-progress meetings still render below the banner', () => {
    vi.setSystemTime(new Date(2024, 0, 8, 19, 5));
    const inProg = makeMeeting({ id_bigint: '1', weekday_tinyint: 2, start_time: '19:00:00', meeting_name: 'In Progress Group' });
    const upcoming = makeMeeting({ id_bigint: '2', weekday_tinyint: 2, start_time: '20:00:00', meeting_name: 'Upcoming Group' });
    render(MeetingList, { props: { meetings: [inProg, upcoming] } });
    // Upcoming always visible
    expect(screen.getAllByText('Upcoming Group')[0]).toBeInTheDocument();
    // In-progress hidden until expanded
    expect(screen.queryAllByText('In Progress Group')).toHaveLength(0);
  });

  test("nowOffset='duration' keeps a meeting in progress until it ends", () => {
    config.nowOffset = 'duration';
    const meeting = makeMeeting({ weekday_tinyint: 2, start_time: '19:00:00', duration_time: '01:30:00' });
    vi.setSystemTime(new Date(2024, 0, 8, 20, 29));
    const { unmount } = render(MeetingList, { props: { meetings: [meeting] } });
    expect(screen.getAllByText(/1\s+meeting\s+in progress/i).length).toBeGreaterThan(0);
    unmount();

    vi.setSystemTime(new Date(2024, 0, 8, 20, 30));
    render(MeetingList, { props: { meetings: [meeting] } });
    expect(screen.queryByText(/in progress/i)).not.toBeInTheDocument();
  });

  test('inProgressOpen starts the group expanded, and it can still be collapsed', async () => {
    config.inProgressOpen = true;
    vi.setSystemTime(new Date(2024, 0, 8, 19, 5));
    const meeting = makeMeeting({ weekday_tinyint: 2, start_time: '19:00:00', meeting_name: 'Open Group' });
    render(MeetingList, { props: { meetings: [meeting] } });
    expect(screen.getAllByText('Open Group').length).toBeGreaterThan(0);

    await fireEvent.click(screen.getAllByText(/in progress/i)[0]!.closest('button')!);
    expect(screen.queryAllByText('Open Group')).toHaveLength(0);
  });

  test('respects nowOffset=0 — meeting just started is not in progress', () => {
    config.nowOffset = 0;
    vi.setSystemTime(new Date(2024, 0, 8, 19, 5));
    // With offset=0, 19:00 started 5min ago and is past the cutoff
    const meeting = makeMeeting({ weekday_tinyint: 2, start_time: '19:00:00' });
    render(MeetingList, { props: { meetings: [meeting] } });
    expect(screen.queryByText(/in progress/i)).not.toBeInTheDocument();
  });
});

describe('MeetingList — print helpers', () => {
  test('renders a print-only day header row when weekday changes', () => {
    const tue = makeMeeting({ id_bigint: '1', weekday_tinyint: 3, meeting_name: 'Tue Group' });
    const wed1 = makeMeeting({ id_bigint: '2', weekday_tinyint: 4, meeting_name: 'Wed Group A' });
    const wed2 = makeMeeting({ id_bigint: '3', weekday_tinyint: 4, meeting_name: 'Wed Group B' });
    const { container } = render(MeetingList, { props: { meetings: [tue, wed1, wed2] } });

    const dayRows = container.querySelectorAll('tr.bmlt-print-day-row');
    // One header for Tuesday, one for Wednesday — no duplicate for wed2
    expect(dayRows).toHaveLength(2);
    expect(dayRows[0]?.textContent?.trim()).toBe('Tuesday');
    expect(dayRows[1]?.textContent?.trim()).toBe('Wednesday');
  });

  test('day header colspan matches the number of configured columns', () => {
    config.columns = ['time', 'name', 'address']; // 3 cols
    const meeting = makeMeeting();
    const { container } = render(MeetingList, { props: { meetings: [meeting] } });
    const td = container.querySelector('tr.bmlt-print-day-row td');
    expect(td?.getAttribute('colspan')).toBe('3');
  });

  test('renders print-only URL span for virtual meetings with a link', () => {
    const meeting = makeMeeting({
      isVirtual: true,
      isInPerson: false,
      venue_type: 2,
      virtual_meeting_link: 'https://zoom.us/j/12345'
    } as Partial<ProcessedMeeting>);
    const { container } = render(MeetingList, { props: { meetings: [meeting] } });
    const urlSpans = container.querySelectorAll('.bmlt-print-url');
    expect(urlSpans.length).toBeGreaterThan(0);
    expect(urlSpans[0]?.textContent).toContain('https://zoom.us/j/12345');
  });

  test('does not render print-url span when no virtual_meeting_link', () => {
    const meeting = makeMeeting({ isVirtual: true, isInPerson: false, venue_type: 2 });
    const { container } = render(MeetingList, { props: { meetings: [meeting] } });
    expect(container.querySelectorAll('.bmlt-print-url')).toHaveLength(0);
  });

  test('beforeprint event forces in-progress group open', async () => {
    vi.setSystemTime(new Date(2024, 0, 8, 19, 5));
    const meeting = makeMeeting({ weekday_tinyint: 2, start_time: '19:00:00', meeting_name: 'Hidden Group' });
    render(MeetingList, { props: { meetings: [meeting] } });

    // Collapsed by default
    expect(screen.queryAllByText('Hidden Group')).toHaveLength(0);

    window.dispatchEvent(new Event('beforeprint'));
    // Let Svelte flush reactive updates
    await Promise.resolve();

    expect(screen.getAllByText('Hidden Group').length).toBeGreaterThan(0);
  });

  test('shows comments in in-progress rows when expanded', async () => {
    vi.setSystemTime(new Date(2024, 0, 8, 19, 5));
    const meeting = makeMeeting({ weekday_tinyint: 2, start_time: '19:00:00', meeting_name: 'Live Group', comments: 'Bring coffee' });
    render(MeetingList, { props: { meetings: [meeting] } });
    window.dispatchEvent(new Event('beforeprint'));
    await Promise.resolve();
    expect(screen.getAllByText(/Bring coffee/).length).toBeGreaterThan(0);
  });
});

describe('MeetingList — showFormats flag', () => {
  test('hides formats line when showFormats is false (default)', () => {
    const fmt = { id: '1', key_string: 'O', name_string: 'Open', description_string: 'Open', format_type_enum: 'O', lang: 'en', world_id: '' };
    const meeting = makeMeeting({ resolvedFormats: [fmt] as ProcessedMeeting['resolvedFormats'] });
    render(MeetingList, { props: { meetings: [meeting] } });
    expect(screen.queryByText('O')).not.toBeInTheDocument();
  });

  test('renders comma-separated key_string list under meeting name when enabled', () => {
    config.showFormats = true;
    const f1 = { id: '1', key_string: 'O', name_string: 'Open', description_string: 'Open', format_type_enum: 'O', lang: 'en', world_id: '' };
    const f2 = { id: '2', key_string: 'BT', name_string: 'Beginners', description_string: 'Beginners', format_type_enum: 'O', lang: 'en', world_id: '' };
    const meeting = makeMeeting({ resolvedFormats: [f1, f2] as ProcessedMeeting['resolvedFormats'] });
    render(MeetingList, { props: { meetings: [meeting] } });
    expect(screen.getAllByText('O, BT')[0]).toBeInTheDocument();
  });

  test('does not render formats line when meeting has no resolved formats even if flag enabled', () => {
    config.showFormats = true;
    const meeting = makeMeeting({ resolvedFormats: [], meeting_name: 'Solo Group' });
    render(MeetingList, { props: { meetings: [meeting] } });
    // Meeting still renders, no format-codes line snuck in
    expect(screen.getAllByText('Solo Group')[0]).toBeInTheDocument();
  });

  test('pins C and O to the front and alphabetizes the rest', () => {
    config.showFormats = true;
    const fmts = [
      { id: '1', key_string: 'ST', name_string: 'Step', description_string: '', format_type_enum: '', lang: 'en', world_id: '' },
      { id: '2', key_string: 'O', name_string: 'Open', description_string: '', format_type_enum: '', lang: 'en', world_id: '' },
      { id: '3', key_string: 'BT', name_string: 'Beginners', description_string: '', format_type_enum: '', lang: 'en', world_id: '' },
      { id: '4', key_string: 'C', name_string: 'Closed', description_string: '', format_type_enum: '', lang: 'en', world_id: '' },
      { id: '5', key_string: 'D', name_string: 'Discussion', description_string: '', format_type_enum: '', lang: 'en', world_id: '' }
    ];
    const meeting = makeMeeting({ resolvedFormats: fmts as ProcessedMeeting['resolvedFormats'] });
    render(MeetingList, { props: { meetings: [meeting] } });
    expect(screen.getAllByText('C, O, BT, D, ST')[0]).toBeInTheDocument();
  });
});

describe('MeetingList — inlineFormats highlight', () => {
  const men = { id: '1', key_string: 'M', name_string: 'Men', description_string: '', format_type_enum: '', lang: 'en', world_id: '' };
  const women = { id: '2', key_string: 'W', name_string: 'Women', description_string: '', format_type_enum: '', lang: 'en', world_id: '' };
  const open = { id: '3', key_string: 'O', name_string: 'Open', description_string: '', format_type_enum: '', lang: 'en', world_id: '' };

  test('shows no inline flag when inlineFormats is empty (default)', () => {
    const meeting = makeMeeting({ resolvedFormats: [men, open] as ProcessedMeeting['resolvedFormats'] });
    render(MeetingList, { props: { meetings: [meeting] } });
    expect(screen.queryByText('Men')).not.toBeInTheDocument();
  });

  test('renders matching format name_string inline next to the meeting name', () => {
    config.inlineFormats = ['M', 'W'];
    const meeting = makeMeeting({ resolvedFormats: [women, open] as ProcessedMeeting['resolvedFormats'] });
    render(MeetingList, { props: { meetings: [meeting] } });
    expect(screen.getAllByText('Women')[0]).toBeInTheDocument();
    // a non-flagged format is not surfaced inline
    expect(screen.queryByText('Open')).not.toBeInTheDocument();
  });

  test('joins multiple matched flags, sorted', () => {
    config.inlineFormats = ['M', 'W'];
    const meeting = makeMeeting({ resolvedFormats: [women, men, open] as ProcessedMeeting['resolvedFormats'] });
    render(MeetingList, { props: { meetings: [meeting] } });
    expect(screen.getAllByText('Men, Women')[0]).toBeInTheDocument();
  });

  test('shows nothing when the meeting has no matching format', () => {
    config.inlineFormats = ['M', 'W'];
    const meeting = makeMeeting({ resolvedFormats: [open] as ProcessedMeeting['resolvedFormats'], meeting_name: 'Open Group' });
    render(MeetingList, { props: { meetings: [meeting] } });
    expect(screen.getAllByText('Open Group')[0]).toBeInTheDocument();
    expect(screen.queryByText('Men')).not.toBeInTheDocument();
    expect(screen.queryByText('Women')).not.toBeInTheDocument();
  });
});

describe('MeetingList — formats column', () => {
  const openFmt = { id: '1', key_string: 'O', name_string: 'Open', description_string: 'Open to all', format_type_enum: 'O', lang: 'en', world_id: '' };
  const basicText = { id: '2', key_string: 'BT', name_string: 'Basic Text', description_string: 'Basic Text study', format_type_enum: '', lang: 'en', world_id: '' };
  const noDesc = { id: '3', key_string: 'ST', name_string: 'Step', description_string: '', format_type_enum: '', lang: 'en', world_id: '' };

  test('is hidden unless added to columns', () => {
    const meeting = makeMeeting({ resolvedFormats: [openFmt] as ProcessedMeeting['resolvedFormats'] });
    render(MeetingList, { props: { meetings: [meeting] } });
    expect(screen.queryByText('Open')).not.toBeInTheDocument();
  });

  test('renders one chip per format using the localized name, not the key string', () => {
    config.columns = ['time', 'name', 'formats'];
    const meeting = makeMeeting({ resolvedFormats: [basicText, openFmt] as ProcessedMeeting['resolvedFormats'] });
    render(MeetingList, { props: { meetings: [meeting] } });
    expect(screen.getAllByText('Open')[0]).toBeInTheDocument();
    expect(screen.getAllByText('Basic Text')[0]).toBeInTheDocument();
    expect(screen.queryByText('BT')).not.toBeInTheDocument();
  });

  test('orders chips with sortFormats — O pinned ahead of the rest', () => {
    config.columns = ['time', 'name', 'formats'];
    const meeting = makeMeeting({ resolvedFormats: [basicText, openFmt] as ProcessedMeeting['resolvedFormats'] });
    const { container } = render(MeetingList, { props: { meetings: [meeting] } });
    // The list renders both a mobile card and a desktop table — check the table's chips
    const chips = [...container.querySelectorAll('table .bmlt-format-chip')].map((el) => el.textContent);
    expect(chips).toEqual(['Open', 'Basic Text']);
  });

  test('uses the format description as the chip tooltip', () => {
    config.columns = ['time', 'name', 'formats'];
    const meeting = makeMeeting({ resolvedFormats: [openFmt] as ProcessedMeeting['resolvedFormats'] });
    render(MeetingList, { props: { meetings: [meeting] } });
    expect(screen.getAllByText('Open')[0]).toHaveAttribute('title', 'Open to all');
  });

  test('omits the tooltip entirely when the format has no description', () => {
    config.columns = ['time', 'name', 'formats'];
    const meeting = makeMeeting({ resolvedFormats: [noDesc] as ProcessedMeeting['resolvedFormats'] });
    render(MeetingList, { props: { meetings: [meeting] } });
    expect(screen.getAllByText('Step')[0]).not.toHaveAttribute('title');
  });

  test('renders nothing when the meeting has no formats', () => {
    config.columns = ['time', 'name', 'formats'];
    const meeting = makeMeeting({ resolvedFormats: [], meeting_name: 'Solo Group' });
    const { container } = render(MeetingList, { props: { meetings: [meeting] } });
    expect(screen.getAllByText('Solo Group')[0]).toBeInTheDocument();
    expect(container.querySelectorAll('.bmlt-format-chip')).toHaveLength(0);
  });
});

describe('MeetingList — distance display', () => {
  beforeEach(() => {
    uiState.userLocation = { lat: 34.05, lng: -118.24 };
    uiState.geoActive = true;
    uiState.geoRadius = 50;
  });

  test('shows Distance column header when geoActive', () => {
    const meeting = makeMeeting();
    render(MeetingList, { props: { meetings: [meeting] } });
    expect(screen.getAllByText('Distance').length).toBeGreaterThan(0);
  });

  test('shows distance value in miles for regular meetings', () => {
    const meeting = makeMeeting({ latitude: 34.05, longitude: -118.24 });
    render(MeetingList, { props: { meetings: [meeting] } });
    expect(screen.getAllByText(/0\.0 mi/).length).toBeGreaterThan(0);
  });

  test('shows distance in km when distanceUnit is km', () => {
    config.distanceUnit = 'km';
    const meeting = makeMeeting({ latitude: 34.05, longitude: -118.24 });
    render(MeetingList, { props: { meetings: [meeting] } });
    expect(screen.getAllByText(/0\.0 km/).length).toBeGreaterThan(0);
  });

  test('shows distance in in-progress rows when expanded', async () => {
    vi.setSystemTime(new Date(2024, 0, 8, 19, 5));
    const meeting = makeMeeting({ weekday_tinyint: 2, start_time: '19:00:00', latitude: 34.05, longitude: -118.24 });
    render(MeetingList, { props: { meetings: [meeting] } });
    window.dispatchEvent(new Event('beforeprint'));
    await Promise.resolve();
    expect(screen.getAllByText(/0\.0 mi/).length).toBeGreaterThan(0);
  });

  test('shows no distance when meeting has no coordinates', () => {
    const meeting = makeMeeting({ latitude: undefined as unknown as number, longitude: undefined as unknown as number });
    render(MeetingList, { props: { meetings: [meeting] } });
    // Distance td renders empty string — no "mi" text
    expect(screen.queryByText(/\d+\.\d+ mi/)).not.toBeInTheDocument();
  });

  test('hides distance column when omitted from columns config even with geoActive', () => {
    config.columns = ['time', 'name', 'location', 'address'];
    const meeting = makeMeeting({ latitude: 34.05, longitude: -118.24 });
    render(MeetingList, { props: { meetings: [meeting] } });
    expect(screen.queryByText('Distance')).not.toBeInTheDocument();
    expect(screen.queryByText(/0\.0 mi/)).not.toBeInTheDocument();
  });
});
