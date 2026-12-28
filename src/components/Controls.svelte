<script lang="ts">
  import { onDestroy } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import { uiState, toggleArrayFilter, updateFilter, setView, resetFilters } from '@stores/ui.svelte';
  import { dataState, loadData, loadVirtualData, loadDataByCoordinates, loadDataByAddress } from '@stores/data.svelte';
  import { config } from '@stores/config.svelte';
  import { VENUE_TYPE } from '@/types';
  import { getGeoErrorMessage, haversineDistanceMiles } from '@utils/format';
  import { GEOLOCATION_TIMEOUT_MS, kmToMiles } from '@utils/constants';
  import { t } from '@stores/localization';
  import FilterDropdown from '@components/FilterDropdown.svelte';
  import Icon from '@components/Icon.svelte';

  const GEO_ERROR_DISPLAY_MS = 4000;
  // Build the dropdown list from config.distanceOptions, capped at config.geolocationRadius.
  // Negative geolocationRadius = BMLT auto-radius mode; no fixed max, so show all distanceOptions as-is.
  // If a positive geolocationRadius isn't already in the list it is appended so the maximum is always reachable.
  // When a user location is known, options with zero matching meetings are hidden.
  const distanceOptions = $derived.by(() => {
    const max = config.geolocationRadius;
    const isFixedRadius = max > 0;
    const opts = isFixedRadius ? config.distanceOptions.filter((d) => d < max) : [...config.distanceOptions];
    if (isFixedRadius) opts.push(max);

    if (!uiState.userLocation) return opts;

    const loc = uiState.userLocation;
    return opts.filter((dist) => {
      const radiusMiles = config.distanceUnit === 'km' ? kmToMiles(dist) : dist;
      return dataState.meetings.some((m) => {
        const lat = Number(m.latitude);
        const lng = Number(m.longitude);
        if (Number.isNaN(lat) || Number.isNaN(lng)) return false;
        return haversineDistanceMiles(loc.lat, loc.lng, lat, lng) <= radiusMiles;
      });
    });
  });

  const VENUE_TYPE_VALUES = [
    { value: VENUE_TYPE.IN_PERSON, key: 'inPerson' as const },
    { value: VENUE_TYPE.VIRTUAL, key: 'virtual' as const }
  ];

  const TIME_OF_DAY_VALUES = [
    { value: 'morning', key: 'morning' as const },
    { value: 'afternoon', key: 'afternoon' as const },
    { value: 'evening', key: 'evening' as const },
    { value: 'night', key: 'night' as const }
  ];

  const hasMapMeetings = $derived(dataState.meetings.some((m) => m.venue_type === VENUE_TYPE.IN_PERSON || m.venue_type === VENUE_TYPE.HYBRID));
  const activeChips = $derived.by(() => {
    const chips: { key: string; label: string; remove: () => void }[] = [];

    if (uiState.filters.search) {
      chips.push({ key: 'search', label: `"${uiState.filters.search}"`, remove: () => updateFilter('search', '') });
    }
    for (const v of uiState.filters.venueTypes) {
      const entry = VENUE_TYPE_VALUES.find((vt) => vt.value === v);
      if (entry) chips.push({ key: `venue-${v}`, label: $t[entry.key], remove: () => toggleArrayFilter('venueTypes', v) });
    }
    for (const v of uiState.filters.weekdays) {
      const label = $t.weekdays[(v as number) - 1];
      if (label) chips.push({ key: `day-${v}`, label, remove: () => toggleArrayFilter('weekdays', v) });
    }
    for (const v of uiState.filters.timeOfDay) {
      const entry = TIME_OF_DAY_VALUES.find((tod) => tod.value === v);
      if (entry) chips.push({ key: `time-${v}`, label: $t[entry.key], remove: () => toggleArrayFilter('timeOfDay', v) });
    }
    for (const id of uiState.filters.formatIds) {
      const fmt = availableFormats.find((f) => f.id === id);
      if (fmt) chips.push({ key: `fmt-${id}`, label: fmt.name_string, remove: () => toggleArrayFilter('formatIds', id) });
    }
    for (const name of uiState.filters.serviceBodyNames) {
      chips.push({ key: `sb-${name}`, label: name, remove: () => toggleArrayFilter('serviceBodyNames', name) });
    }

    return chips;
  });
  const availableFormats = $derived.by(() => {
    // Collapse by canonical name, not id: the aggregator returns the same world
    // format once per root server (same name, different id), which would otherwise
    // fill the dropdown with duplicates. One representative per name is kept; the
    // filter matches by name (see filterMeetings) so it still catches every copy.
    const byName = new Map(
      dataState.meetings
        .flatMap((m) => m.resolvedFormats)
        .map((f) => [f.name_string.trim().toLowerCase(), f] as const)
        .filter(([key]) => key)
    );
    return [...byName.values()].sort((a, b) => a.name_string.localeCompare(b.name_string));
  });

  // Format IDs that the embedder has locked via data-format-ids / ?format_ids= (numeric, server-side)
  // or CrumbWidgetConfig.formats / ?formats= (key strings, client-side). These render as checked
  // and non-interactive in the format dropdown so users see why their results are pre-filtered.
  const lockedFormatIds = $derived.by(() => {
    const ids = new SvelteSet<string>();
    for (const id of config.formatIds) ids.add(String(id));
    if (config.formatKeys.length > 0) {
      const wanted = new SvelteSet(config.formatKeys.map((k) => k.toLowerCase()));
      for (const fmt of dataState.formats.values()) {
        if (wanted.has(fmt.key_string.toLowerCase())) ids.add(fmt.id);
      }
    }
    return ids;
  });

  const effectiveFormatIds = $derived.by(() => {
    const merged = new SvelteSet<string>(uiState.filters.formatIds);
    for (const id of lockedFormatIds) merged.add(id);
    return merged;
  });

  const FORMAT_TYPE_GROUPS = [
    { type: 'OPEN_OR_CLOSED', labelKey: 'formatTypeCode_OPEN_OR_CLOSED' as const },
    { type: 'MEETING_FORMAT', labelKey: 'formatTypeCode_MEETING_FORMAT' as const },
    { type: 'COMMON_NEEDS_OR_RESTRICTION', labelKey: 'formatTypeCode_COMMON_NEEDS_OR_RESTRICTION' as const },
    { type: 'LOCATION', labelKey: 'formatTypeCode_LOCATION' as const },
    { type: 'LANGUAGE', labelKey: 'formatTypeCode_LANGUAGE' as const },
    { type: 'ALERT', labelKey: 'formatTypeCode_ALERT' as const }
  ];

  // The legacy BMLT API returns short codes (FC1, FC2, …) while the v3 REST API
  // uses descriptive enums (MEETING_FORMAT, LOCATION, …). Normalize both to the
  // canonical group type strings used by FORMAT_TYPE_GROUPS.
  const LEGACY_TYPE_MAP: Record<string, string> = {
    FC1: 'MEETING_FORMAT',
    FC2: 'LOCATION',
    FC3: 'COMMON_NEEDS_OR_RESTRICTION',
    O: 'OPEN_OR_CLOSED',
    LANG: 'LANGUAGE'
  };

  const groupedFormatSections = $derived.by(() => {
    if (availableFormats.length === 0) return [];

    const byType = availableFormats.reduce(
      (acc, fmt) => {
        const raw = fmt.format_type_enum || '';
        const type = (LEGACY_TYPE_MAP[raw] ?? raw) || '_none';
        (acc[type] ??= []).push(fmt);
        return acc;
      },
      {} as Record<string, typeof availableFormats>
    );

    const knownTypes = new Set(FORMAT_TYPE_GROUPS.map((g) => g.type));
    const sections: { label: string; formats: typeof availableFormats }[] = [];

    for (const group of FORMAT_TYPE_GROUPS) {
      const formats = byType[group.type];
      if (formats?.length) {
        sections.push({
          label: $t[group.labelKey],
          formats: [...formats].sort((a, b) => a.name_string.localeCompare(b.name_string))
        });
      }
    }

    const noneFormats = Object.entries(byType)
      .filter(([type]) => !knownTypes.has(type))
      .flatMap(([, fmts]) => fmts)
      .sort((a, b) => a.name_string.localeCompare(b.name_string));

    if (noneFormats.length) {
      sections.push({ label: $t.formatTypeCode_NONE, formats: noneFormats });
    }

    return sections;
  });

  const availableServiceBodies = $derived.by(() => {
    const names = new Set(dataState.meetings.map((m) => m.service_body_name).filter((n): n is string => !!n));
    return [...names].sort((a, b) => a.localeCompare(b));
  });
  const showServiceBodyFilter = $derived(config.columns.includes('service_body') && availableServiceBodies.length > 1);
  // "Anywhere" reloads the full meeting list, so it's only offered where that list is
  // bounded (a service body) or is what the embedder loads on page load anyway.
  const canClearGeo = $derived(config.serviceBodyIds.length > 0 || !config.geolocationOnLoad);
  const showViewToggle = $derived(!config.virtual && config.view !== 'both' && (hasMapMeetings || uiState.view === 'map' || uiState.geoActive));

  let showDayDropdown = $state(false);
  let showTimeDropdown = $state(false);
  let showServiceBodyDropdown = $state(false);
  let showTypeDropdown = $state(false);
  let showGeoDropdown = $state(false);
  let showSearchModeDropdown = $state(false);
  let typeDropdownEl = $state<HTMLDivElement | undefined>();
  let geoDropdownEl = $state<HTMLDivElement | undefined>();
  let searchModeDropdownEl = $state<HTMLDivElement | undefined>();

  const locationSearch = uiState.locationSearch;
  let geocoding = $state(false);

  function handleWindowClick(e: MouseEvent) {
    if (typeDropdownEl && !typeDropdownEl.contains(e.target as Node)) showTypeDropdown = false;
    if (geoDropdownEl && !geoDropdownEl.contains(e.target as Node)) showGeoDropdown = false;
    if (searchModeDropdownEl && !searchModeDropdownEl.contains(e.target as Node)) showSearchModeDropdown = false;
  }

  type GeoStatus = 'idle' | 'locating' | 'active' | 'error';
  let geoStatus = $state<GeoStatus>('idle');
  let geoError = $state('');
  let geoErrorTimer: ReturnType<typeof setTimeout> | null = null;

  onDestroy(() => {
    if (geoErrorTimer) clearTimeout(geoErrorTimer);
  });

  // Virtual finder loads one weekday at a time; changing the day refetches.
  async function setVirtualDay(day: number) {
    showDayDropdown = false;
    if (day === uiState.virtualDay) return;
    uiState.virtualDay = day;
    await loadVirtualData(config.serverUrl, config.serviceBodyIds, day);
  }

  async function clearGeo() {
    uiState.geoActive = false;
    uiState.userLocation = undefined;
    uiState.geoRadius = 0;
    uiState.nearMeRadius = 0;
    geoStatus = 'idle';
    locationSearch.query = '';
    locationSearch.error = '';
    await loadData(config.serverUrl, config.serviceBodyIds);
  }

  function applyGeoRadius(radius: number) {
    uiState.nearMeRadius = radius;
    uiState.geoRadius = chosenRadiusMiles();
    uiState.geoActive = true;
    geoStatus = 'active';
  }

  function setSearchMode(mode: typeof locationSearch.mode) {
    showSearchModeDropdown = false;
    if (locationSearch.mode === mode) return;
    locationSearch.mode = mode;
    locationSearch.error = '';
    if (mode === 'location') {
      // Drop the text filter so users don't get an empty intersection while typing a place.
      if (uiState.filters.search) updateFilter('search', '');
    } else {
      locationSearch.query = '';
    }
  }

  function chosenRadiusMiles(): number {
    return config.distanceUnit === 'km' ? kmToMiles(uiState.nearMeRadius) : uiState.nearMeRadius;
  }

  async function handleLocationSearch() {
    const query = locationSearch.query.trim();
    if (!query || geocoding) return;
    geocoding = true;
    locationSearch.error = '';
    const chosen = chosenRadiusMiles();
    // With a fixed geolocationRadius, load all of it and narrow to the chosen distance below,
    // because picking a wider one later only filters what is loaded. In auto-radius mode
    // (negative) picking a distance refetches, so load just that.
    const radius = config.geolocationRadius < 0 && chosen > 0 ? chosen : config.geolocationRadius;
    const result = await loadDataByAddress(config.serverUrl, query, radius);
    geocoding = false;
    if (!result) {
      // Show the message under the search bar instead of replacing the whole list with it.
      // There is none when a newer request took over from this one.
      locationSearch.error = dataState.error ?? '';
      dataState.error = null;
      return;
    }
    uiState.userLocation = { lat: result.lat, lng: result.lng };
    uiState.geoActive = true;
    // geoRadius is the client-side haversine cap; only set when we have a positive radius.
    // Auto-radius (negative) leaves geoRadius=0 so all server results stay visible.
    uiState.geoRadius = chosen || Math.max(radius, 0);
  }

  async function handleNearMe(radius: number) {
    if (geoStatus === 'locating') return;
    showGeoDropdown = false;

    // Already have a location — update radius.
    // In auto-radius mode (negative geolocationRadius) a new server fetch is needed because
    // the loaded meeting set is bounded by the ~N nearest results, not a fixed geographic area.
    if (uiState.userLocation) {
      if (config.geolocationRadius < 0) {
        applyGeoRadius(radius);
        await loadDataByCoordinates(config.serverUrl, uiState.userLocation.lat, uiState.userLocation.lng, radius);
      } else {
        applyGeoRadius(radius);
      }
      return;
    }

    geoStatus = 'locating';
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        uiState.userLocation = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        applyGeoRadius(radius);
      },
      (err) => {
        geoError = getGeoErrorMessage(err.code, $t).title;
        geoStatus = 'error';
        if (geoErrorTimer) clearTimeout(geoErrorTimer);
        geoErrorTimer = setTimeout(() => (geoStatus = 'idle'), GEO_ERROR_DISPLAY_MS);
      },
      { timeout: GEOLOCATION_TIMEOUT_MS }
    );
  }
</script>

<svelte:window onclick={handleWindowClick} />

<!-- One line tall and bottom-aligned: when the icon and label don't fit side by side
     (longer languages on phones), the icon wraps onto a clipped line above the label. -->
{#snippet toggleLabel(icon: 'filter' | 'map', label: string)}
  <span class="flex h-lh flex-wrap content-end items-center justify-center gap-x-1.5 overflow-hidden md:flex-nowrap">
    <Icon name={icon} class="h-4 w-4 shrink-0" />
    <span class="whitespace-nowrap">{label}</span>
  </span>
{/snippet}

<div class="bmlt-controls relative border-b border-gray-200 bg-white px-3 py-3 {locationSearch.error ? 'lg:pb-7' : ''}">
  <div class="grid grid-cols-2 gap-2 md:flex md:flex-nowrap md:items-center">
    <!-- Search -->
    <div class="relative col-span-2 md:hidden lg:block lg:max-w-56 lg:min-w-0 lg:flex-1" bind:this={searchModeDropdownEl}>
      <div class="relative">
        {#if config.geolocation}
          <button
            type="button"
            onclick={(e) => {
              e.stopPropagation();
              showSearchModeDropdown = !showSearchModeDropdown;
              showDayDropdown = false;
              showTimeDropdown = false;
              showTypeDropdown = false;
              showServiceBodyDropdown = false;
              showGeoDropdown = false;
            }}
            aria-label={locationSearch.mode === 'location' ? $t.searchModeLocation : $t.searchModeFilter}
            class="absolute start-1.5 top-1/2 z-10 flex -translate-y-1/2 items-center gap-0.5 rounded-md px-1.5 py-1 text-gray-500 hover:bg-gray-100"
          >
            {#if geocoding}
              <svg class="h-4 w-4 shrink-0 animate-spin text-blue-600" fill="none" viewBox="0 0 24 24">
                <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle>
                <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"></path>
              </svg>
            {:else}
              <Icon name={locationSearch.mode === 'location' ? 'map-pin' : 'search'} class="h-4 w-4 shrink-0 {locationSearch.mode === 'location' ? 'text-blue-600' : ''}" />
            {/if}
            <Icon name="chevron-down" class="h-3 w-3 shrink-0 transition-transform {showSearchModeDropdown ? 'rotate-180' : ''}" />
          </button>
        {:else}
          <Icon name="search" class="absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
        {/if}
        {#if locationSearch.mode === 'location'}
          <input
            type="search"
            placeholder={$t.searchLocation}
            bind:value={locationSearch.query}
            oninput={() => (locationSearch.error = '')}
            aria-invalid={!!locationSearch.error}
            onkeydown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleLocationSearch();
              }
            }}
            class="w-full rounded-lg border bg-white py-2.5 pe-3 text-sm focus:border-blue-500 focus:ring-1 focus:ring-blue-500 focus:outline-none {config.geolocation
              ? 'ps-14'
              : 'ps-9'} {locationSearch.error ? 'border-red-300' : 'border-gray-300'}"
          />
        {:else}
          <input
            type="search"
            placeholder={$t.searchMeetings}
            value={uiState.filters.search}
            oninput={(e) => updateFilter('search', (e.target as HTMLInputElement).value)}
            class="w-full rounded-lg border border-gray-300 bg-white py-2.5 pe-3 text-sm focus:border-blue-500 focus:ring-1 focus:ring-blue-500 focus:outline-none {config.geolocation
              ? 'ps-14'
              : 'ps-9'}"
          />
        {/if}
        {#if showSearchModeDropdown}
          <div class="absolute top-full left-0 z-[1001] mt-1 w-full min-w-[160px] overflow-hidden rounded-lg border border-gray-200 bg-white py-1 shadow-lg">
            <button
              type="button"
              onclick={() => setSearchMode('filter')}
              class="flex w-full items-center gap-2.5 border-0 px-3 py-2 text-start text-sm hover:bg-gray-50 {locationSearch.mode === 'filter' ? 'font-semibold text-blue-700' : 'text-gray-700'}"
            >
              <Icon name="search" class="h-4 w-4 shrink-0" />
              <span class="flex-1">{$t.searchModeFilter}</span>
              {#if locationSearch.mode === 'filter'}
                <Icon name="check" class="h-3.5 w-3.5 text-blue-600" strokeWidth={3} />
              {/if}
            </button>
            <button
              type="button"
              onclick={() => setSearchMode('location')}
              class="flex w-full items-center gap-2.5 border-0 px-3 py-2 text-start text-sm hover:bg-gray-50 {locationSearch.mode === 'location' ? 'font-semibold text-blue-700' : 'text-gray-700'}"
            >
              <Icon name="map-pin" class="h-4 w-4 shrink-0" />
              <span class="flex-1">{$t.searchModeLocation}</span>
              {#if locationSearch.mode === 'location'}
                <Icon name="check" class="h-3.5 w-3.5 text-blue-600" strokeWidth={3} />
              {/if}
            </button>
          </div>
        {/if}
      </div>
      {#if locationSearch.error}
        <p role="alert" class="mt-1 text-xs text-red-600 lg:absolute lg:start-0 lg:top-full lg:whitespace-nowrap">{locationSearch.error}</p>
      {/if}
    </div>

    <!-- Anywhere / Near Me (distance dropdown) -->
    {#if config.geolocation}
      <div class="relative col-span-2 md:col-span-1" bind:this={geoDropdownEl}>
        <div
          class="flex w-full overflow-hidden rounded-lg border text-sm font-medium whitespace-nowrap transition-colors {uiState.geoActive
            ? 'bmlt-filter-toggle-active border-blue-500 bg-blue-50 text-blue-700'
            : geoStatus === 'error'
              ? 'border-red-300 bg-red-50 text-red-700'
              : 'border-gray-300 bg-white text-gray-700'}"
        >
          <!-- Main button: opens dropdown -->
          <button
            onclick={(e) => {
              e.stopPropagation();
              showGeoDropdown = !showGeoDropdown;
              showDayDropdown = false;
              showTimeDropdown = false;
              showTypeDropdown = false;
              showServiceBodyDropdown = false;
            }}
            disabled={geoStatus === 'locating'}
            class="flex flex-1 items-center gap-1.5 px-3 py-2.5 disabled:cursor-wait disabled:opacity-60 {uiState.geoActive ? 'hover:bg-blue-100' : geoStatus === 'error' ? '' : 'hover:bg-gray-50'}"
          >
            {#if geoStatus === 'locating'}
              <svg class="h-4 w-4 shrink-0 animate-spin" fill="none" viewBox="0 0 24 24">
                <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle>
                <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"></path>
              </svg>
              {$t.locating}
            {:else if geoStatus === 'error'}
              <Icon name="alert" class="h-4 w-4 shrink-0" />
              <span class="truncate">{geoError}</span>
            {:else}
              <Icon name="map-pin" class="h-4 w-4 shrink-0" />
              {#if uiState.geoActive}
                {$t.nearMe}{uiState.nearMeRadius ? ` · ${uiState.nearMeRadius} ${$t[config.distanceUnit]}` : ''}
              {:else}
                {$t.anywhere}
              {/if}
              <Icon name="chevron-down" class="ms-auto h-3.5 w-3.5 shrink-0 transition-transform {showGeoDropdown ? 'rotate-180' : ''}" />
            {/if}
          </button>
          <!-- X to clear (only when active and can deactivate) -->
          {#if uiState.geoActive && canClearGeo}
            <button
              onclick={(e) => {
                e.stopPropagation();
                clearGeo();
              }}
              class="flex items-center border-s border-blue-300 px-2 hover:bg-blue-100"
              aria-label="Clear location filter"
            >
              <Icon name="x" class="h-3.5 w-3.5" strokeWidth={2.5} />
            </button>
          {/if}
        </div>

        <!-- Distance dropdown -->
        {#if showGeoDropdown}
          <div class="absolute top-full left-0 z-[1001] mt-1 w-full min-w-[144px] overflow-hidden rounded-lg border border-gray-200 bg-white py-1 shadow-lg">
            {#if canClearGeo}
              <button
                onclick={() => {
                  showGeoDropdown = false;
                  clearGeo();
                }}
                class="flex w-full items-center gap-2.5 border-0 px-3 py-2 text-start text-sm hover:bg-gray-50 {!uiState.geoActive ? 'font-semibold text-blue-700' : 'text-gray-700'}"
              >
                <span class="flex h-4 w-4 shrink-0 items-center justify-center">
                  {#if !uiState.geoActive}
                    <Icon name="check" class="h-3.5 w-3.5 text-blue-600" strokeWidth={3} />
                  {/if}
                </span>
                {$t.anywhere}
              </button>
              <div class="my-1 border-t border-gray-100"></div>
            {/if}
            <div class="px-3 pt-2 pb-0.5 text-xs font-semibold tracking-wide text-gray-400 uppercase">{$t.nearMe}</div>
            {#each distanceOptions as dist (dist)}
              <button
                onclick={() => handleNearMe(dist)}
                class="flex w-full items-center gap-2.5 border-0 px-3 py-2 text-start text-sm hover:bg-gray-50 {uiState.geoActive && uiState.nearMeRadius === dist
                  ? 'font-semibold text-blue-700'
                  : 'text-gray-700'}"
              >
                <span class="flex h-4 w-4 shrink-0 items-center justify-center">
                  {#if uiState.geoActive && uiState.nearMeRadius === dist}
                    <Icon name="check" class="h-3.5 w-3.5 text-blue-600" strokeWidth={3} />
                  {/if}
                </span>
                {dist}
                {$t[config.distanceUnit]}
              </button>
            {/each}
          </div>
        {/if}
      </div>
    {/if}

    <!-- Day dropdown -->
    {#if config.virtual}
      <!-- Virtual finder loads a single day at a time (no "Any Day"): the day is a loader, not a client-side filter. -->
      <FilterDropdown
        buttonLabel={$t.weekdays[uiState.virtualDay - 1] ?? ''}
        isActive={true}
        selected={[uiState.virtualDay]}
        options={$t.weekdays.map((day, i) => ({ value: i + 1, label: day }))}
        bind:isOpen={showDayDropdown}
        onToggle={(v) => setVirtualDay(v)}
        onOpen={() => {
          showTimeDropdown = false;
          showTypeDropdown = false;
          showServiceBodyDropdown = false;
          showGeoDropdown = false;
        }}
      />
    {:else}
      <FilterDropdown
        buttonLabel={uiState.filters.weekdays.length === 0
          ? $t.anyDay
          : uiState.filters.weekdays.length === 1
            ? ($t.weekdays[uiState.filters.weekdays[0]! - 1] ?? '')
            : `${uiState.filters.weekdays.length} ${$t.selected}`}
        isActive={uiState.filters.weekdays.length > 0}
        selected={uiState.filters.weekdays}
        options={$t.weekdays.map((day, i) => ({ value: i + 1, label: day }))}
        bind:isOpen={showDayDropdown}
        onToggle={(v) => toggleArrayFilter('weekdays', v)}
        onOpen={() => {
          showTimeDropdown = false;
          showTypeDropdown = false;
          showServiceBodyDropdown = false;
          showGeoDropdown = false;
        }}
      />
    {/if}

    <!-- Time of day dropdown -->
    <FilterDropdown
      buttonLabel={uiState.filters.timeOfDay.length === 0
        ? $t.anyTime
        : uiState.filters.timeOfDay.length === 1
          ? $t[TIME_OF_DAY_VALUES.find((v) => v.value === uiState.filters.timeOfDay[0])?.key ?? 'anyTime']
          : `${uiState.filters.timeOfDay.length} ${$t.selectedTimes}`}
      isActive={uiState.filters.timeOfDay.length > 0}
      selected={uiState.filters.timeOfDay}
      options={TIME_OF_DAY_VALUES.map((tod) => ({ value: tod.value, label: $t[tod.key] }))}
      bind:isOpen={showTimeDropdown}
      onToggle={(v) => toggleArrayFilter('timeOfDay', v)}
      onOpen={() => {
        showDayDropdown = false;
        showTypeDropdown = false;
        showServiceBodyDropdown = false;
        showGeoDropdown = false;
      }}
    />

    <!-- Type dropdown (venue type + format) -->
    <div class="relative md:max-w-[208px] md:min-w-[128px] md:flex-1 {showViewToggle ? '' : 'col-span-2'}" bind:this={typeDropdownEl}>
      <button
        onclick={(e) => {
          e.stopPropagation();
          showTypeDropdown = !showTypeDropdown;
          showDayDropdown = false;
          showTimeDropdown = false;
          showServiceBodyDropdown = false;
          showGeoDropdown = false;
        }}
        class="flex w-full items-center justify-between rounded-lg border-2 px-3 py-2.5 text-sm font-medium transition-colors {uiState.filters.venueTypes.length > 0 || effectiveFormatIds.size > 0
          ? 'bmlt-filter-toggle-active border-blue-500 bg-blue-50 text-blue-700'
          : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'}"
      >
        <span class="truncate">
          {#if uiState.filters.venueTypes.length === 0 && effectiveFormatIds.size === 0}
            {$t.anyType}
          {:else if uiState.filters.venueTypes.length === 1 && effectiveFormatIds.size === 0}
            {$t[VENUE_TYPE_VALUES.find((v) => uiState.filters.venueTypes.includes(v.value))?.key ?? 'anyType']}
          {:else if uiState.filters.venueTypes.length === 0 && effectiveFormatIds.size === 1}
            {availableFormats.find((f) => effectiveFormatIds.has(f.id))?.name_string ?? '1 selected'}
          {:else}
            {uiState.filters.venueTypes.length + effectiveFormatIds.size} {$t.filters}
          {/if}
        </span>
        <Icon name="chevron-down" class="h-3.5 w-3.5 shrink-0 transition-transform {showTypeDropdown ? 'rotate-180' : ''}" />
      </button>
      {#if showTypeDropdown}
        <div class="absolute top-full left-0 z-[1001] mt-1 w-full min-w-[160px] overflow-y-auto rounded-lg border border-gray-200 bg-white py-1 shadow-lg" style="max-height:min(288px, 60vh)">
          <div class="px-3 pt-2 pb-0.5 text-xs font-semibold tracking-wide text-gray-400 uppercase">{$t.venueType}</div>
          {#each VENUE_TYPE_VALUES as vt (vt.value)}
            <button
              onclick={() => toggleArrayFilter('venueTypes', vt.value)}
              class="flex w-full items-center gap-2.5 border-0 px-3 py-2 text-start text-sm hover:bg-gray-50 {uiState.filters.venueTypes.includes(vt.value)
                ? 'font-semibold text-blue-700'
                : 'text-gray-700'}"
            >
              <span class="flex h-4 w-4 shrink-0 items-center justify-center rounded border {uiState.filters.venueTypes.includes(vt.value) ? 'border-blue-600 bg-blue-600' : 'border-gray-400'}">
                {#if uiState.filters.venueTypes.includes(vt.value)}
                  <Icon name="check" class="h-3 w-3 text-white" strokeWidth={3} />
                {/if}
              </span>
              {$t[vt.key]}
            </button>
          {/each}
          {#if groupedFormatSections.length > 0}
            <div class="my-1 border-t border-gray-100"></div>
            {#each groupedFormatSections as section (section.label)}
              {#if groupedFormatSections.length > 1}
                <div class="px-3 pt-2 pb-0.5 text-xs font-semibold tracking-wide text-gray-400 uppercase">{section.label}</div>
              {/if}
              {#each section.formats as fmt (fmt.id)}
                {const isLocked = $derived(lockedFormatIds.has(fmt.id))}
                {const isChecked = $derived(isLocked || uiState.filters.formatIds.includes(fmt.id))}
                <button
                  onclick={() => {
                    if (!isLocked) toggleArrayFilter('formatIds', fmt.id);
                  }}
                  disabled={isLocked}
                  class="flex w-full items-center gap-2.5 border-0 px-3 py-2 text-start text-sm {isLocked ? 'cursor-not-allowed' : 'hover:bg-gray-50'} {isChecked
                    ? 'font-semibold text-blue-700'
                    : 'text-gray-700'}"
                  title={isLocked ? `${fmt.description_string} — ${$t.locked}` : fmt.description_string}
                >
                  <span class="flex h-4 w-4 shrink-0 items-center justify-center rounded border {isChecked ? 'border-blue-600 bg-blue-600' : 'border-gray-400'}">
                    {#if isChecked}
                      <Icon name="check" class="h-3 w-3 text-white" strokeWidth={3} />
                    {/if}
                  </span>
                  <span class="flex-1">{fmt.name_string}</span>
                  {#if isLocked}
                    <Icon name="lock" class="h-3 w-3 shrink-0 text-gray-400" strokeWidth={2} />
                  {/if}
                </button>
              {/each}
            {/each}
          {/if}
        </div>
      {/if}
    </div>

    <!-- Service body dropdown -->
    {#if showServiceBodyFilter}
      <FilterDropdown
        buttonLabel={uiState.filters.serviceBodyNames.length === 0
          ? $t.anyServiceBody
          : uiState.filters.serviceBodyNames.length === 1
            ? (uiState.filters.serviceBodyNames[0] ?? '')
            : `${uiState.filters.serviceBodyNames.length} ${$t.selectedServiceBodies}`}
        isActive={uiState.filters.serviceBodyNames.length > 0}
        selected={uiState.filters.serviceBodyNames}
        options={availableServiceBodies.map((name) => ({ value: name, label: name }))}
        bind:isOpen={showServiceBodyDropdown}
        onToggle={(v) => toggleArrayFilter('serviceBodyNames', v)}
        onOpen={() => {
          showDayDropdown = false;
          showTimeDropdown = false;
          showTypeDropdown = false;
          showGeoDropdown = false;
        }}
        containerClass={!showViewToggle ? 'col-span-2' : ''}
      />
    {/if}

    <!-- List / Map view toggle -->
    {#if showViewToggle}
      <div class="flex rounded-lg border border-gray-300 bg-white md:ml-auto md:flex-none">
        <button
          onclick={() => setView('list')}
          class="flex flex-1 items-center justify-center rounded-s-lg px-2 py-2.5 text-sm font-medium transition-colors md:px-3 {uiState.view === 'list'
            ? 'bmlt-btn-primary bg-blue-600 text-white'
            : 'text-gray-700 hover:bg-gray-50'}"
          title={$t.listView}
        >
          {@render toggleLabel('filter', $t.list)}
        </button>
        <button
          onclick={() => setView('map')}
          class="flex flex-1 items-center justify-center rounded-e-lg px-2 py-2.5 text-sm font-medium transition-colors md:px-3 {uiState.view === 'map'
            ? 'bmlt-btn-primary bg-blue-600 text-white'
            : 'text-gray-700 hover:bg-gray-50'}"
          title={$t.mapView}
        >
          {@render toggleLabel('map', $t.map)}
        </button>
      </div>
    {/if}
  </div>

  {#if activeChips.length > 0}
    <div class="mt-2 flex flex-wrap items-center gap-1.5 border-t border-gray-100 pt-2">
      {#each activeChips as chip (chip.key)}
        <button
          onclick={chip.remove}
          class="flex items-center gap-1 rounded-full border border-blue-200 bg-blue-50 py-0.5 ps-2.5 pe-2 text-xs font-medium text-blue-700 transition-colors hover:border-blue-300 hover:bg-blue-100"
        >
          {chip.label}
          <Icon name="x" class="h-3 w-3 shrink-0" strokeWidth={2.5} />
        </button>
      {/each}
      <button onclick={resetFilters} class="ms-1 text-xs text-gray-400 underline-offset-2 transition-colors hover:text-red-500 hover:underline">
        {$t.clearAllFilters}
      </button>
    </div>
  {/if}
</div>
