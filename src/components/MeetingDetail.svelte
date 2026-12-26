<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import L from 'leaflet';
  import 'leaflet/dist/leaflet.css';
  import type { Map as LeafletMap, TileLayer } from 'leaflet';
  import type { ProcessedMeeting } from '@/types';

  import { config } from '@stores/config.svelte';
  import { clearSelectedMeeting, selectMeeting, uiState } from '@stores/ui.svelte';
  import {
    getDirectionsUrl,
    getConferenceProvider,
    normalizeVirtualLink,
    formatTime,
    formatEndTime,
    formatUpdateUrl,
    buildServiceBodyUpdateUrl,
    isAggregatorServer,
    getTimezoneAbbr,
    sortFormats
  } from '@utils/format';
  import { getServiceBodyUpdateUrl } from '@stores/data.svelte';
  import { DEFAULT_LOCATION_MARKER, buildMarkerIcon } from '@utils/markers';
  import { observeMapResize, buildDirectionsLinkHtml, escapeHtml, resolveTileConfig, applyTileLayer } from '@utils/mapUtils';
  import { milesToKm } from '@utils/constants';
  import { t } from '@stores/localization';
  import Icon from '@components/Icon.svelte';

  interface Props {
    meeting: ProcessedMeeting;
    allMeetings?: ProcessedMeeting[];
  }

  const { meeting, allMeetings = [] }: Props = $props();

  const siblingMeetings = $derived(
    allMeetings.filter(
      (m) =>
        m.id_bigint !== meeting.id_bigint &&
        m.isInPerson &&
        meeting.isInPerson &&
        m.location_street &&
        m.location_street === meeting.location_street &&
        m.location_municipality === meeting.location_municipality
    )
  );

  const showMap = $derived(meeting.isInPerson && !!meeting.latitude && !!meeting.longitude);

  // Explicit updateUrl template, if configured.
  const updateLink = $derived.by(() => {
    if (!config.updateUrl) return null;
    const returnUrl = typeof window !== 'undefined' ? window.location.href : '';
    return formatUpdateUrl(config.updateUrl, meeting, config.serverUrl, returnUrl);
  });

  // Otherwise fall back to the service body's meeting_update_url (BMLT Server 4.2.9+).
  // The lookup is cached per body and never rejects, so this is cheap to re-derive.
  const serviceBodyFormUrl = $derived(config.updateUrl ? null : getServiceBodyUpdateUrl(config.serverUrl, Number(meeting.service_body_bigint)));

  let activeFmtId = $state<string | null>(null);

  let mapEl = $state<HTMLDivElement | undefined>();
  let leafletMap: LeafletMap | null = null;
  let tileLayer: TileLayer | null = null;
  let currentTileUrl: string | null = null;
  let darkMq: MediaQueryList | null = null;
  let bodyObserver: MutationObserver | null = null;
  let destroyResizeObserver: (() => void) | null = null;

  function updateTiles(): void {
    if (!leafletMap) return;
    const result = applyTileLayer(leafletMap, resolveTileConfig(config.containerId, config.tiles, config.tilesDark), tileLayer, currentTileUrl);
    tileLayer = result.layer;
    currentTileUrl = result.url;
  }

  onMount(() => {
    if (!showMap || !mapEl) return;

    leafletMap = L.map(mapEl).setView([meeting.latitude, meeting.longitude], 17);

    darkMq = window.matchMedia('(prefers-color-scheme: dark)');
    updateTiles();

    if (config.tilesDark) {
      darkMq.addEventListener('change', updateTiles);
      bodyObserver = new MutationObserver(() => updateTiles());
      const containerEl = document.getElementById(config.containerId) ?? document.body;
      bodyObserver.observe(containerEl, { attributes: true, attributeFilter: ['class'] });
    }

    const popupHtml = `<div style="min-width:180px;max-width:240px;word-break:break-word;white-space:normal">
      ${meeting.location_text ? `<strong style="display:block;font-size:16px;color:var(--bmlt-text);margin:0 0 6px">${escapeHtml(meeting.location_text)}</strong>` : ''}
      <p style="font-size:14px;color:var(--bmlt-text-secondary);margin:0 0 8px">${escapeHtml(meeting.formattedAddress)}</p>
      ${buildDirectionsLinkHtml(getDirectionsUrl(meeting), $t.getDirections, '4px')}
    </div>`;

    const marker = L.marker([meeting.latitude, meeting.longitude], {
      icon: buildMarkerIcon(config.locationMarker ?? DEFAULT_LOCATION_MARKER)
    });
    marker.bindPopup(popupHtml, { maxWidth: 260 }).addTo(leafletMap!).openPopup();
    const markerEl = marker.getElement();
    markerEl?.setAttribute('aria-label', meeting.meeting_name);
    markerEl?.querySelector('img')?.setAttribute('alt', meeting.meeting_name);

    destroyResizeObserver = observeMapResize(mapEl, () => leafletMap?.invalidateSize());
  });

  // Copy-link button next to "Join": lets people pass an online meeting's link on
  // without opening it. Hidden when the Clipboard API is unavailable (non-secure
  // contexts, old browsers).
  const canCopyLink = typeof navigator !== 'undefined' && typeof navigator.clipboard?.writeText === 'function';
  let linkCopied = $state(false);
  let linkCopiedTimer: ReturnType<typeof setTimeout> | undefined;

  async function copyLink(link: string) {
    try {
      await navigator.clipboard.writeText(link);
    } catch {
      return;
    }
    linkCopied = true;
    clearTimeout(linkCopiedTimer);
    linkCopiedTimer = setTimeout(() => (linkCopied = false), 2000);
  }

  onDestroy(() => {
    clearTimeout(linkCopiedTimer);
    destroyResizeObserver?.();
    bodyObserver?.disconnect();
    darkMq?.removeEventListener('change', updateTiles);
    leafletMap?.remove();
  });
</script>

{#snippet updateButton(href: string)}
  <a
    {href}
    target="_blank"
    rel="noopener noreferrer"
    class="bmlt-btn-secondary mx-4 mt-4 flex items-center justify-center gap-2 rounded-lg border px-3 py-2.5 text-base font-medium no-underline transition-colors"
  >
    <Icon name="edit" class="h-4 w-4" />
    {$t.updateMeetingInfo}
  </a>
{/snippet}

<div class="bmlt-detail flex h-full flex-col">
  <!-- Header -->
  <div class="bmlt-detail-header shrink-0 border-b border-gray-200 bg-white px-4 py-3">
    <h2 class="text-3xl font-bold text-gray-900">{meeting.meeting_name}</h2>
    <button type="button" onclick={clearSelectedMeeting} class="bmlt-link mt-1.5 flex items-center gap-1 text-base text-blue-600 hover:text-blue-800">
      <Icon name="chevron-left" class="h-4 w-4" />
      {$t.backToMeetings}
    </button>
  </div>

  <!-- Body: two columns -->
  <div class="flex min-h-0 flex-1 flex-col sm:flex-row">
    <!-- Left: scrollable info panel -->
    <div class="overflow-y-auto py-4 {showMap ? 'shrink-0 sm:w-[40%] sm:border-e sm:border-gray-200' : 'mx-auto w-full max-w-lg'}">
      <!-- Get Directions (in-person) -->
      {#if meeting.isInPerson && meeting.formattedAddress}
        <a
          href={getDirectionsUrl(meeting)}
          target="_blank"
          rel="noopener noreferrer"
          class="bmlt-btn-secondary mx-4 mb-4 flex items-center justify-center gap-2 rounded-lg border px-3 py-2.5 text-base font-medium no-underline transition-colors"
        >
          <Icon name="map-pin" class="h-4 w-4" />
          {$t.getDirections}
        </a>
      {/if}

      <!-- Unified info card -->
      <div class="bmlt-card divide-y divide-gray-100 rounded-lg border border-gray-200">
        <!-- Card header -->
        <div class="bg-gray-50 px-4 py-2.5 first:rounded-t-lg">
          <p class="text-base font-semibold text-gray-800">{$t.meetingInformation}</p>
        </div>

        <!-- Schedule row -->
        <div class="px-4 py-4">
          <div>
            <p class="text-lg font-medium text-gray-900">
              {$t.weekdays[meeting.weekday_tinyint - 1]},
              {#if meeting.duration_time && formatEndTime(meeting.start_time, meeting.duration_time)}
                {formatTime(meeting.start_time)} – {formatEndTime(meeting.start_time, meeting.duration_time)}
              {:else}
                {meeting.formattedTime}
              {/if}
              {#if meeting.time_zone}
                <span class="text-base font-normal text-gray-500">{getTimezoneAbbr(meeting.time_zone)}</span>
              {/if}
            </p>
            {#if meeting.localConverted && meeting.originalStartTime && meeting.originalTimeZone}
              <p class="mt-1 text-sm text-gray-500">
                <span class="font-medium">{$t.meetingLocalTime}:</span>
                {$t.weekdays[(meeting.originalWeekday ?? meeting.weekday_tinyint) - 1]}, {formatTime(meeting.originalStartTime)}
                {getTimezoneAbbr(meeting.originalTimeZone)}
              </p>
            {/if}
          </div>
        </div>

        <!-- Venue + formats row -->
        <div class="px-4 py-4">
          <div class="flex flex-wrap gap-1.5">
            {#if meeting.isInPerson}
              <span class="bmlt-badge-in-person inline-flex items-center rounded-full bg-green-100 px-2.5 py-0.5 text-sm font-medium text-green-700">{$t.inPerson}</span>
            {/if}
            {#if meeting.isVirtual}
              <span class="bmlt-badge-virtual inline-flex items-center rounded-full bg-blue-100 px-2.5 py-0.5 text-sm font-medium text-blue-700">{$t.virtual}</span>
            {/if}
          </div>
          {#if meeting.resolvedFormats.length > 0}
            {const sortedFormats = $derived(sortFormats(meeting.resolvedFormats))}
            <div class="mt-1.5 flex flex-wrap gap-1">
              {#each sortedFormats as fmt (fmt.id)}
                <button
                  class="bmlt-format-pill cursor-pointer appearance-none rounded border-0 bg-gray-100 px-2.5 py-1 text-base text-gray-600 select-none"
                  style="font-family:inherit"
                  title={fmt.description_string}
                  onclick={() => {
                    activeFmtId = activeFmtId === fmt.id ? null : fmt.id;
                  }}
                >
                  {fmt.name_string}
                </button>
              {/each}
              {#if activeFmtId}
                {const activeFmt = $derived(meeting.resolvedFormats.find((f) => f.id === activeFmtId))}
                {#if activeFmt?.description_string}
                  <p class="w-full text-sm text-gray-500 sm:hidden">{activeFmt.description_string}</p>
                {/if}
              {/if}
            </div>
          {/if}
        </div>

        <!-- Address row (in-person) -->
        {#if meeting.isInPerson && meeting.formattedAddress}
          <div class="px-4 py-4">
            <div class="mt-1">
              {#if meeting.location_text}
                <p class="text-base font-semibold text-gray-700">{meeting.location_text}</p>
              {/if}
              <p class="text-base text-gray-700">{meeting.formattedAddress}</p>
              {#if uiState.geoActive && meeting.distance_in_miles != null && Number(meeting.distance_in_miles) > 0}
                {const distMiles = $derived(Number(meeting.distance_in_miles))}
                <p class="mt-1 text-sm text-gray-400">{(config.distanceUnit === 'km' ? milesToKm(distMiles) : distMiles).toFixed(1)} {$t[config.distanceUnit]} {$t.away}</p>
              {/if}
              {#if meeting.location_info}
                <p class="mt-2 text-sm text-gray-500">{meeting.location_info}</p>
              {/if}
            </div>
          </div>
        {/if}

        <!-- Online meeting row -->
        {#if meeting.isVirtual && (meeting.virtual_meeting_link || meeting.virtual_meeting_additional_info)}
          <div class="px-4 py-4">
            {#if meeting.virtual_meeting_link}
              {const safeLink = $derived(normalizeVirtualLink(meeting.virtual_meeting_link))}
              {#if safeLink}
                <div class="flex w-full gap-2">
                  <a
                    href={safeLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    class="bmlt-btn-primary flex min-w-0 flex-1 items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-base font-medium text-white transition-all hover:brightness-90"
                  >
                    <Icon name="video" class="h-4 w-4" />
                    {getConferenceProvider(safeLink) ?? $t.joinMeeting}
                  </a>
                  {#if canCopyLink}
                    <button
                      type="button"
                      onclick={() => copyLink(safeLink)}
                      aria-label={linkCopied ? $t.linkCopied : $t.copyLink}
                      title={linkCopied ? $t.linkCopied : $t.copyLink}
                      class="bmlt-btn-secondary flex shrink-0 items-center justify-center rounded-lg border px-3 py-2.5 transition-colors"
                    >
                      <Icon name={linkCopied ? 'check' : 'copy'} class="h-5 w-5" />
                    </button>
                  {/if}
                </div>
                <span class="sr-only" role="status">{linkCopied ? $t.linkCopied : ''}</span>
              {/if}
            {/if}
            {#if meeting.virtual_meeting_additional_info}
              <p class="mt-1.5 text-sm text-gray-600">{meeting.virtual_meeting_additional_info}</p>
            {/if}
          </div>
        {/if}

        <!-- Notes row -->
        {#if meeting.comments}
          <div class="px-4 py-4">
            <p class="text-sm font-semibold tracking-wide text-gray-500 uppercase">{$t.notes}</p>
            <p class="mt-1 text-base text-gray-600">{meeting.comments}</p>
          </div>
        {/if}

        <!-- Service body row -->
        {#if meeting.service_body_name}
          <div class="px-4 py-4">
            <p class="text-sm font-semibold tracking-wide text-gray-500 uppercase">{$t.serviceBody}</p>
            <p class="mt-1 text-base text-gray-700">{meeting.service_body_name}</p>
          </div>
        {/if}

        <!-- Contact row -->
        {#if meeting.email_contact}
          <div class="px-4 py-4">
            <p class="text-sm font-semibold tracking-wide text-gray-500 uppercase">{$t.contact}</p>
            <a href="mailto:{meeting.email_contact}" class="bmlt-link mt-1 block text-base text-blue-600 hover:text-blue-800">
              {meeting.email_contact}
            </a>
          </div>
        {/if}

        <!-- Other meetings at this location -->
        {#if siblingMeetings.length > 0}
          <div class="px-4 py-4">
            <p class="text-sm font-semibold tracking-wide text-gray-500 uppercase">{$t.alsoAtThisLocation}</p>
            <div class="mt-2 divide-y divide-gray-100">
              {#each siblingMeetings as sibling (sibling.id_bigint)}
                <div class="flex items-center justify-between py-2">
                  <div>
                    <p class="text-sm font-semibold text-gray-800">{$t.weekdays[sibling.weekday_tinyint - 1]}</p>
                    <p class="text-sm text-gray-500">{sibling.formattedTime}</p>
                  </div>
                  <button type="button" onclick={() => selectMeeting(sibling)} class="bmlt-link text-sm text-blue-600 hover:text-blue-800">{sibling.meeting_name}</button>
                </div>
              {/each}
            </div>
          </div>
        {/if}
      </div>

      <!-- Update meeting info link: explicit updateUrl template, else the service body's meeting_update_url -->
      {#if updateLink}
        {@render updateButton(updateLink)}
      {:else if serviceBodyFormUrl}
        {#await serviceBodyFormUrl then formUrl}
          {const href = $derived(formUrl ? buildServiceBodyUpdateUrl(formUrl, meeting, isAggregatorServer(config.serverUrl)) : null)}
          {#if href}
            {@render updateButton(href)}
          {/if}
        {/await}
      {/if}
    </div>

    <!-- Right: map (in-person with coords only) -->
    {#if showMap}
      <div class="min-h-[448px] flex-1 sm:min-h-0">
        <div bind:this={mapEl} class="h-full min-h-[448px] w-full"></div>
      </div>
    {/if}
  </div>
</div>
