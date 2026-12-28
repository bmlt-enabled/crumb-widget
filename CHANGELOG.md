## 1.7.2 (December 28, 2026)

- **Fix address search outside the US** — the typed-location search (without a Geo API key) only found US places: "Berlin, Germany" gave "No results found" and "Berlin" went to New Hampshire. It now searches worldwide, preferring the area the server's meetings cover, so a bare postcode finds the local one. On the aggregator, or when that area isn't available, it tries the visitor's likely country first (from the site's domain, then the browser language), then the rest of the world
- **Fix the location search bar losing its state** — searching for a place that couldn't be found put the old list back with no message, and every search emptied the box and switched it back to "Filter meetings". The bar now keeps its text and mode, and says when a place isn't found, in the visitor's language. The distance picked under Near Me is kept too, and widening it after a location search no longer misses meetings
- **Finnish format names** — Finnish widgets now ask the server for Finnish format names
- **Upgrade `bmlt-query-client` to `^1.7.1`** — failed requests show the server's explanation instead of a bare "HTTP 422:", stalled downloads now time out, and an address with no match fails right away instead of after about 7 seconds. Firefox and Safari no longer make an extra CORS preflight request before each server request
- **Fix `?view=` from the host page overriding the configured view** — Joomla uses `?view=` for its own pages (e.g. `?option=com_content&view=article`), which made the widget ignore `view` / `data-view` and open as a list. Values other than `list`, `map`, `both`, and `auto` are now ignored

## 1.7.1 (December 26, 2026)

- **`nowOffset: 'duration'`** — new value for `nowOffset` / `data-now-offset` that keeps each meeting "in progress" until it ends, going by its `duration_time`, also past midnight. A meeting with no duration gets 10 minutes. The default is still a 10-minute grace period, and numbers work as before. Based on work by NA Italia
- **`inProgressOpen`** — new config option and `data-in-progress-open` attribute. Set to `true` to start with the "in progress" group expanded. Default: `false`
- **Raw `query` no longer needs `switcher=GetSearchResults`** — a `query` / `data-query` with no switcher got a bare "HTTP 422:" from BMLT, because `rawQuery()` sends the string as-is. The widget now prepends `switcher=GetSearchResults` when the query names none, so `[crumb query="meeting_key=location_province&meeting_key_value=Toscana"]` and Crouton `query_string`s carried over through the Crumb plugin work unchanged. A leading `&` or `?` is also stripped. Queries that already set a switcher are sent as before
- **Fix meeting detail distance ignoring `distanceUnit`** — the detail page always showed miles. It now shows kilometers when `distanceUnit` is `km`, matching the list
- **Translations** — the "2 selected" filter labels for times and service bodies now have their own keys (`selectedTimes`, `selectedServiceBodies`), so Italian can use "selezionate" there and "selezionati" for days

## 1.7.0 (December 7, 2026)

- **`geolocationOnLoad`** — new config option and `data-geolocation-on-load` attribute. Set to `false` (with `geolocation: true`) to load the full meeting list first and ask for the visitor's location only when they use Near Me; "Anywhere" then returns to the full list, even with no service body set. Ignored on the aggregator with no service body, where the full list is worldwide. Defaults to `true`, so existing embeds are unaffected
- **`addressFormat`** — new config option and `data-address-format` attribute set the order of the full address on the meeting detail page, e.g. `{street}, {postal_code} {city} ({sub_province})` → `Via Liguria 13, 50145 Firenze (FI)`. Tokens: `{street}`, `{city}`, `{sub_province}`, `{province}`, `{postal_code}`. Empty fields are dropped along with leftover commas and brackets. Text search still matches the province and postal code when the template omits them
- **Escape server data in map popups** — meeting names, venues, addresses, times, and directions links were inserted into popup HTML unescaped, so markup in BMLT data could run in the page. Any HTML in those fields now shows as plain text, as it already did in the list and detail views
- **Fix addresses cut off on phones** — host themes that set `white-space: nowrap` on buttons stopped the mobile meeting cards from wrapping. Long unbroken addresses now wrap too
- **Fix List/Map toggle overflowing on phones** — longer labels (e.g. Italian "Elenco" / "Mappa") pushed the toggle past the widget's edge. The icons now drop out when they don't fit beside the label
- **Translations** — updated Italian wording from NA Italia ("In presenza", "Online", "Struttura di servizio", "Distanza"), and translated the distance column heading in German and Spanish

## 1.6.4 (October 31, 2026)

- **Optional geocoding via geo.aws.bmlt.app** — set `data-geo-api-key="geo_…"` (optionally `data-geo-api-application` / `data-geo-api-url`) to geocode the typed-location search through the cached, Google-backed [BMLT geocoding service](https://geo.aws.bmlt.app) instead of Nominatim. No key = Nominatim as before

## 1.6.3 (October 12, 2026)

- **Fix raw-query (`query` / `data-query`) crashing on real server data** — the raw path hands BMLT's response straight through `rawQuery()`, which (unlike `searchMeetingsWithFormats()`) does not coerce the numeric fields the JSON interface returns as strings. Every meeting therefore arrived with a string `latitude`/`longitude`/`published`, and the group-key builder's `latitude.toFixed(6)` threw `n.latitude.toFixed is not a function`, leaving the widget stuck on "Loading meetings…". The raw path now normalizes those fields to numbers before rendering, matching the structured path. The unit mock had used numeric coordinates, so this went unnoticed since `query` shipped in 1.5.0; the test now uses string coordinates like the server actually sends. Also clarified in the docs that a raw `query` must include `switcher=GetSearchResults` — the widget does not add one

## 1.6.2 (October 8, 2026)

- **Finnish translation** (`fi`) — widget UI and documentation page, plus a Finnish README. 14 languages total. BMLT has no Finnish `lang_enum`, so format names come from the server in its default language (same as Japanese)
- **Docs page translations caught up** — the 12 non-English docs dictionaries were missing 12 newer entries (the attribute rows added in 1.6.0 for `data-formats`, `data-dark-mode`, `data-language`, etc., plus the `inlineFormats` rows) and still had English text for the three `showFormats` rows, so those lines showed in English. All are now translated

## 1.6.1 (October 8, 2026)

- **Automatic "Update Meeting Info" link from the service body** — when no `updateUrl` is configured, the meeting detail panel now falls back to the `meeting_update_url` that BMLT Server 4.2.9+ stores on each service body (usually a BMLT Workflow page), linking to `<form URL>?meeting_id=<id>` and keeping any query string the form URL already has. On the aggregator the id is the meeting's `source_id` (its id on its own root server; `id_bigint` there is the aggregator's id, which the form doesn't recognise), so `source_id` is now requested in `data_field_key`. The URL is looked up only when a detail panel opens: one `GetServiceBodies` request per service body, cached for the session, and reused from the service-body-name lookup when that one already ran. Only `http(s)` URLs are accepted from the server. If the body has no URL, the meeting has no usable id, or the lookup fails, the button stays hidden. An explicit `updateUrl` always takes precedence, so existing embeds are unaffected
- **Upgrade `bmlt-query-client` to `^1.6.0`** — types `Meeting.source_id` and `ServiceBody.meeting_update_url`

## 1.6.0 (July 30, 2026)

- **Data attribute coverage** — nine settings that previously required `CrumbWidgetConfig` can now also be set as HTML data attributes (the attribute takes precedence over the config value in all cases): `data-formats` (format key filter), `data-geolocation-radius`, `data-distance-options` (comma-separated), `data-distance-unit` (`mi` or `km`), `data-height` (pixels), `data-dark-mode` (`auto`, `true`/`1`, `false`/`0`), `data-now-offset`, `data-hide-header`, and `data-language` (BCP-47 tag). The only settings still exclusive to `CrumbWidgetConfig` are the `map` options (tile providers and custom markers)
- **`formats` column** — new opt-in `formats` column for list view renders one chip per format showing its **localized name** (e.g. "Open", "Basic Text"), not the key string, with `C`/`O` ordered to the front. Add `formats` to `columns` or `data-columns` to show it — hidden by default, so existing embeds are unaffected. Chips carry a `bmlt-format-chip` class for custom styling and use the format's description as their tooltip. Independent of `showFormats` (which lists key strings beneath the meeting name) and `inlineFormats`
- **Fix empty service body name** — the `service_body` column, the meeting detail panel, and the service body filter dropdown had all been blank since the widget started restricting responses with `data_field_key`. Root servers silently drop `service_body_name` from that request: it's a joined value from the service body relation rather than a meeting column, so it isn't in the field whitelist and can never be returned. The name is now resolved client-side via `GetServiceBodies`, requesting only the service bodies the result set actually references. Best-effort — if the lookup fails the names stay empty rather than failing the load

## 1.5.2 (June 1, 2026)

- **Inline format highlights** — new `inlineFormats` config option and `data-inline-formats` attribute highlight selected format key strings (e.g. `['M', 'W']`) inline next to each meeting name in the list/cards. Each matching format renders its localized name (e.g. "Women") as a muted suffix — a curated highlight for special-interest meetings, independent of `showFormats`. Opt-in — defaults to `[]` (none), so existing embeds are unaffected. BMLT format key strings vary by server, so a configured code only shows where the server actually uses it

## 1.5.1 (May 15, 2026)

- **Upgrade `bmlt-query-client` to `^1.4.1`** — numeric fields on `Meeting` (`latitude`, `longitude`, `weekday_tinyint`, `venue_type`, `published`, `distance_in_km`, `distance_in_miles`) and on `ServerInfo` / `CoverageArea` now arrive as real `number` values instead of strings, matching the existing TypeScript types. No behavior change in the widget — the internal coercion path in `data.svelte.ts` was already handling both shapes — but typings now line up end-to-end and downstream consumers don't need to parse

## 1.5.0 (May 12, 2026)

- **Custom raw BMLT queries** — new `query` config option and `data-query` attribute pass an arbitrary BMLT query string through to the server via `bmlt-query-client`'s `rawQuery()`. Use it for filters the structured options can't express (e.g. `meeting_key_value[]` matching multiple values). When set, it replaces the default service-body load entirely and forces `geolocation` off — Near Me, typed-location search, and "Search this area" are disabled because geo params can't safely be layered on top of an arbitrary query. `page_size`, `get_used_formats=1`, and `lang_enum` are appended automatically so meetings + formats still arrive in a single round-trip

## 1.4.1 (May 11, 2026)

- **Fix README on npm** — `README.md` was a symlink to `docs/intl/README.en.md`; npm doesn't follow symlinks when packing, so 1.4.0 published with no README. Flipped the symlink so `README.md` is now the real file at the repo root

## 1.4.0 (May 11, 2026)

- **Typed location search** — when `geolocation: true`, the search input has a mode dropdown so users can filter meetings or search by city, postal code, or address (resolved via OpenStreetMap Nominatim)
- **Aggregator default respects service-body scope** — `geolocation` now defaults to `true` only on the unconstrained aggregator; scoped pages no longer auto-prompt unless the embedder opts in explicitly
- **BMLT auto-radius** — negative integer `geolocationRadius` (e.g. `-50`) tells the server to expand until it finds ~N nearby meetings; positive values still apply a fixed radius
- **Format key filtering** — new `formats` config option (e.g. `['O', 'BT']`) locks the widget to meetings matching those format keys
- **Update Meeting Info link** — new `updateUrl` config and `data-update-url` attribute add a per-meeting link to bmlt-workflow, a custom form, or `mailto:` via `{meeting_id}`, `{meeting_name}`, `{server_url}`, `{return_url}` tokens
- **`distance` column** — distance to user is now a configurable column; hide by omitting from `columns`
- **Auto-detect `mi` / `km`** — `distanceUnit` defaults to the unit for the resolved locale (US/UK/Liberia/Myanmar → `mi`, else `km`); explicit setting wins
- **`data-columns` attribute** — set list-view columns from HTML without `CrumbWidgetConfig`
- **`?services=` query parameter** — override `data-service-body` from the URL
- **Japanese translation** — 13 languages total
- **Map pin grouping** — meetings at the same venue with sub-meter coord differences now collapse to one pin
- **Fixes** — in-progress row visibility, print CSS, iOS swipe/drag, format strings now localized, WordPress `"1"` / `"0"` accepted as boolean

## 1.3.0 (April 26, 2026)

- **Four new languages** — Greek (`el`), Polish (`pl`), Russian (`ru`), and Persian (`fa`) translations bring the total to 12 supported languages
- **Right-to-left (RTL) support** — widget now mirrors layout for RTL languages (Persian today; infrastructure ready for Arabic, Hebrew, and Urdu when those translations land)
- **Config validation** — invalid embed config (e.g. `view: 'banana'`, `geolocationRadius: -5`, unsupported `language`) now logs a `[crumb-widget]` warning and falls back to the default instead of failing silently. Applies to both the IIFE (data attributes / `window.CrumbWidgetConfig`) and npm (`mountCrumbWidget`) entry points

## 1.2.0 (April 10, 2026)

- **History API routing** — add `data-path` attribute to enable clean URLs without the `#` fragment (e.g. `/meetings/monday-night-meeting-42`). Defaults to hash-based routing for backwards compatibility.
- **Iframe compatibility** — meeting detail navigation now works reliably inside iframe embeds (Google Sites, etc.) by using programmatic navigation instead of native anchor links
- **Table min-width** — meeting list table no longer collapses columns in narrow containers; scrolls horizontally instead

## 1.1.0 (April 6, 2026)

- **`leaflet` is now a peer dependency** — npm consumers must install `leaflet` alongside `crumb-widget` (`npm install crumb-widget leaflet`). This shrinks the published bundle by ~40% and lets your app dedupe a single Leaflet copy. The CDN/IIFE build (`crumb-widget.js`) is unaffected and still bundles Leaflet.

## 1.0.4 (April 5, 2026)

- **Also at this location** — meeting detail page now lists other meetings held at the same address, with links to their detail pages
- **Service body filter** — when the `service_body` column is enabled, a dropdown filter appears to filter meetings by service body
- **Hide header option** — new `hideHeader` global config option to hide the "Meeting Finder" title bar and meeting count

## 0.0.1 (March 27, 2026)

- Initial release.
