import type { AppConfig, Column, NowOffset } from '@/types';
import { setHashMode } from '@bmlt-enabled/svelte-spa-router';
import { initLocalization, SUPPORTED_LANGUAGES } from './localization';
import { detectDistanceUnit } from '@utils/constants';
import { DEFAULT_NOW_OFFSET, isAggregatorServer } from '@utils/format';
import {
  parseFormatIds,
  parseFormatKeys,
  parseServiceBodyIds,
  validAddressFormat,
  validBoolean,
  validColumns,
  validDarkMode,
  validDefaultDay,
  validDistanceOptions,
  validDistanceUnit,
  validFormatKeys,
  validGeolocationOnLoad,
  validHeight,
  validLanguage,
  validNowOffset,
  validQuery,
  validRadius,
  validServerUrl,
  validUpdateUrl,
  validView
} from '@utils/configValidation';

const ALL_COLUMNS: Column[] = ['time', 'distance', 'name', 'location', 'address'];

export const CONFIG_DEFAULTS = {
  view: 'list',
  columns: ALL_COLUMNS,
  geolocation: false,
  geolocationOnLoad: true,
  geoApiApplication: 'crumb-widget',
  geoApiUrl: 'https://geo.aws.bmlt.app',
  geolocationRadius: -50,
  distanceOptions: [5, 10, 15, 25, 50, 100],
  distanceUnit: 'mi',
  nowOffset: DEFAULT_NOW_OFFSET as NowOffset,
  inProgressOpen: false,
  hideHeader: false,
  showFormats: false,
  inlineFormats: [] as string[],
  darkMode: false as 'auto' | true | false,
  virtual: false
} satisfies Partial<AppConfig>;

export const config = $state<AppConfig>({
  serverUrl: '',
  serviceBodyIds: [],
  formatIds: [],
  formatKeys: [],
  containerId: 'crumb-widget',
  height: undefined,
  ...CONFIG_DEFAULTS,
  columns: [...CONFIG_DEFAULTS.columns],
  distanceOptions: [...CONFIG_DEFAULTS.distanceOptions],
  inlineFormats: [...CONFIG_DEFAULTS.inlineFormats]
});

export function initConfig(el: HTMLElement): void {
  const server = validServerUrl(el.getAttribute('data-server') ?? '');
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  const query = new URLSearchParams(window.location.search);
  const serviceBody = query.get('services') ?? el.getAttribute('data-service-body') ?? '';
  const formatIdsRaw = query.get('format_ids') ?? el.getAttribute('data-format-ids') ?? '';
  const dataPath = el.getAttribute('data-path');

  // data-path enables History API routing with a base path (e.g. "/meetings")
  // Without it, hash-based routing is used (default)
  if (dataPath != null) {
    setHashMode(false, dataPath);
  }

  const globalCfg = window.CrumbWidgetConfig ?? {};
  // data-virtual overrides CrumbWidgetConfig.virtual. Virtual finder mode loads
  // virtual+hybrid meetings worldwide, ordered soonest-first in the viewer's
  // local time; it forces list view and disables geolocation/map below.
  config.virtual = validBoolean('virtual', el.getAttribute('data-virtual') ?? globalCfg.virtual, CONFIG_DEFAULTS.virtual);
  // data-view overrides CrumbWidgetConfig.view — matches the precedence of every other
  // attribute/config pair in this file. Resolve the global value first so an invalid
  // data-view falls through to the configured global rather than CONFIG_DEFAULTS.
  const globalView = validView(globalCfg.view, CONFIG_DEFAULTS.view);
  const dataView = validView(el.getAttribute('data-view'), globalView);
  // data-columns is a comma-separated list (e.g. "time,name,address"); CrumbWidgetConfig.columns overrides.
  const dataColumnsRaw = el.getAttribute('data-columns');
  const dataColumns =
    dataColumnsRaw != null
      ? validColumns(
          dataColumnsRaw
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
          CONFIG_DEFAULTS.columns
        )
      : CONFIG_DEFAULTS.columns;

  config.serverUrl = server;
  config.serviceBodyIds = parseServiceBodyIds(serviceBody);
  config.formatIds = parseFormatIds(formatIdsRaw);
  // ?formats= overrides CrumbWidgetConfig.formats (key strings, client-side filter)
  const formatsParam = query.get('formats');
  const formatsAttr = el.getAttribute('data-formats');
  config.formatKeys = formatsParam != null ? parseFormatKeys(formatsParam) : formatsAttr != null ? parseFormatKeys(formatsAttr) : validFormatKeys(globalCfg.formats, []);
  // Virtual meetings have no map location, so the finder is list-only.
  config.view = config.virtual ? 'list' : dataView;
  config.containerId = el.id || 'crumb-widget';
  config.locationMarker = globalCfg.map?.markers?.location;
  config.tiles = globalCfg.map?.tiles;
  config.tilesDark = globalCfg.map?.tiles_dark;
  config.columns = validColumns(globalCfg.columns, dataColumns);
  const isAggregator = isAggregatorServer(server);
  // data-query overrides CrumbWidgetConfig.query
  config.query = validQuery(el.getAttribute('data-query') ?? globalCfg.query);
  // Defaults on for the unconstrained aggregator only. With a service body the result set is
  // already scoped, so we skip the browser geolocation prompt and hide the typed-location
  // search by default — embedders can still opt in explicitly. A custom query forces it off:
  // we can't safely layer lat_val/long_val/geo_width on top of an arbitrary raw query.
  // data-geolocation overrides CrumbWidgetConfig.geolocation.
  // Virtual finder mode is worldwide and location-agnostic, so geolocation /
  // typed-location search are forced off (like the custom-query path).
  const geolocationAttr = el.getAttribute('data-geolocation');
  config.geolocation = !config.query && !config.virtual && validBoolean('geolocation', geolocationAttr ?? globalCfg.geolocation, isAggregator && config.serviceBodyIds.length === 0);
  // data-geolocation-on-load overrides CrumbWidgetConfig.geolocationOnLoad
  config.geolocationOnLoad = validGeolocationOnLoad(
    el.getAttribute('data-geolocation-on-load') ?? globalCfg.geolocationOnLoad,
    CONFIG_DEFAULTS.geolocationOnLoad,
    config.geolocation && isAggregator && config.serviceBodyIds.length === 0
  );
  const geolocationRadiusAttr = el.getAttribute('data-geolocation-radius');
  config.geolocationRadius = validRadius('geolocationRadius', geolocationRadiusAttr != null ? parseFloat(geolocationRadiusAttr) : globalCfg.geolocationRadius, CONFIG_DEFAULTS.geolocationRadius);
  // Optional BMLT geocoding service (https://geo.aws.bmlt.app). A key opts the typed-location
  // search into that service instead of Nominatim; absent, geocoding stays on Nominatim.
  // data-geo-api-* attributes override the CrumbWidgetConfig.geoApi object.
  const geoApiKey = (el.getAttribute('data-geo-api-key') ?? globalCfg.geoApi?.key)?.trim();
  config.geoApiKey = geoApiKey ? geoApiKey : undefined;
  config.geoApiApplication = (el.getAttribute('data-geo-api-application') ?? globalCfg.geoApi?.application)?.trim() || CONFIG_DEFAULTS.geoApiApplication;
  const geoApiUrl = validServerUrl(el.getAttribute('data-geo-api-url') ?? globalCfg.geoApi?.url);
  config.geoApiUrl = (geoApiUrl || CONFIG_DEFAULTS.geoApiUrl).replace(/\/+$/, '');
  const distanceOptionsAttr = el.getAttribute('data-distance-options');
  config.distanceOptions = validDistanceOptions(
    distanceOptionsAttr != null
      ? distanceOptionsAttr
          .split(',')
          .map((s) => parseFloat(s.trim()))
          .filter((n) => Number.isFinite(n))
      : globalCfg.distanceOptions,
    CONFIG_DEFAULTS.distanceOptions
  );
  const heightAttr = el.getAttribute('data-height');
  config.height = validHeight(heightAttr != null ? parseFloat(heightAttr) : globalCfg.height);
  config.darkMode = validDarkMode(el.getAttribute('data-dark-mode') ?? globalCfg.darkMode, CONFIG_DEFAULTS.darkMode);
  const nowOffsetAttr = el.getAttribute('data-now-offset');
  const nowOffsetAttrValue = nowOffsetAttr === 'duration' ? nowOffsetAttr : parseFloat(nowOffsetAttr ?? '');
  config.nowOffset = validNowOffset(nowOffsetAttr != null ? nowOffsetAttrValue : globalCfg.nowOffset, CONFIG_DEFAULTS.nowOffset);
  config.inProgressOpen = validBoolean('inProgressOpen', el.getAttribute('data-in-progress-open') ?? globalCfg.inProgressOpen, CONFIG_DEFAULTS.inProgressOpen);
  config.hideHeader = validBoolean('hideHeader', el.getAttribute('data-hide-header') ?? globalCfg.hideHeader, CONFIG_DEFAULTS.hideHeader);
  // data-show-formats overrides CrumbWidgetConfig.showFormats
  config.showFormats = validBoolean('showFormats', el.getAttribute('data-show-formats') ?? globalCfg.showFormats, CONFIG_DEFAULTS.showFormats);
  // data-inline-formats (comma-separated key strings) overrides CrumbWidgetConfig.inlineFormats
  const inlineFormatsAttr = el.getAttribute('data-inline-formats');
  config.inlineFormats = inlineFormatsAttr != null ? parseFormatKeys(inlineFormatsAttr) : validFormatKeys(globalCfg.inlineFormats, CONFIG_DEFAULTS.inlineFormats, 'inlineFormats');
  // data-update-url overrides CrumbWidgetConfig.updateUrl
  config.updateUrl = validUpdateUrl(el.getAttribute('data-update-url') ?? globalCfg.updateUrl);
  // data-default-day overrides CrumbWidgetConfig.defaultDay
  config.defaultDay = validDefaultDay(el.getAttribute('data-default-day') ?? globalCfg.defaultDay);
  // data-address-format overrides CrumbWidgetConfig.addressFormat
  config.addressFormat = validAddressFormat(el.getAttribute('data-address-format') ?? globalCfg.addressFormat);

  const explicitLanguage = validLanguage(el.getAttribute('data-language') ?? globalCfg.language, SUPPORTED_LANGUAGES);
  const language = explicitLanguage ?? (typeof navigator !== 'undefined' ? navigator.language : 'en');
  // Auto-detect mi/km from the resolved locale; explicit distanceUnit always wins.
  config.distanceUnit = validDistanceUnit(el.getAttribute('data-distance-unit') ?? globalCfg.distanceUnit, detectDistanceUnit(language));
  initLocalization(language);
}
