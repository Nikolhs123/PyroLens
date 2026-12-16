<div align="center">

# 🔥 PyroLens

**From satellite fire pixels to coordinated incidents.**

PyroLens ingests NASA satellite fire detections, groups them into incidents with PostGIS,
forecasts where each fire could spread in the next 1 and 3 hours, shows it all on a live map,
and (on the roadmap) helps a dispatcher coordinate resources, airspace and public alerts.

[![CI](https://github.com/Nikolhs123/PyroLens/actions/workflows/ci.yml/badge.svg)](https://github.com/Nikolhs123/PyroLens/actions/workflows/ci.yml)
![.NET 9](https://img.shields.io/badge/.NET-9-512BD4?logo=dotnet&logoColor=white)
![PostgreSQL + PostGIS](https://img.shields.io/badge/PostgreSQL-PostGIS-336791?logo=postgresql&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-compose-2496ED?logo=docker&logoColor=white)
![Tests](https://img.shields.io/badge/tests-xUnit%20%2B%20Testcontainers-success)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

**[Live demo → pyrolens.onrender.com](https://pyrolens.onrender.com)** · **[Public page](https://pyrolens.onrender.com/public)** · **[How it works: a guided tour of the code →](docs/GUIDE.md)**
<sub>Free hosting: the first visit after a quiet period can take up to a minute while the server wakes up.</sub>

</div>

> [!IMPORTANT]
> **Portfolio project, not an emergency tool.** In Greece, 112 and the competent authorities are the official source.
> Fire detections are real (NASA FIRMS); resources, citizen reports and sensors will be **simulated**.

---

<p align="center">
  <img src="docs/screenshot-desktop-dark.jpg" alt="The dispatcher view in dark mode: a top bar with the PyroLens logo, the Fires, Reports and Units tabs and how fresh the data is; a floating panel listing a confirmed fire near Elassona that needs attention (no units sent), a fire being fought near Feres and three new detections; and a map of Greece where the week's earlier fires glow as embers and the live fires have rings" width="860">
</p>
<p align="center">
  <img src="docs/screenshot-public-light.jpg" alt="The public page in light mode: the top bar with Fires and Report a fire tabs, three numbers (2 fires being handled, 3 satellite hot spots in 48 hours, 113 this week), a Report a fire button, the list of fires dispatchers are handling, and the bright map of Greece with the week's fires" width="860">
</p>
<p align="center">
  <img src="docs/screenshot-phone-dark.jpg" alt="On a phone, dark mode: a fire north of Elassona opened from a link, with wind streaks drifting across it from the north-north-west and a label reading 6 km/h from NNW, and the bottom sheet halfway up with the fire's details" width="270">
  &nbsp;&nbsp;
  <img src="docs/screenshot-phone-public.jpg" alt="On a phone, the public page in light mode: the map of Greece with the week's fires, a card opened by tapping a satellite hot spot south of Rethymno (seen by satellite, not confirmed, last seen 36 hours ago, often farm burning or industry) and, at the bottom, the sheet with three numbers and the Report a fire button" width="270">
</p>

## The problem

Fire maps such as foties.gr show **points**. A point is not an incident: it is not grouped with its neighbours,
it has no forecast, and nothing links it to crews, aircraft or alerts. PyroLens turns points into incidents
and builds coordination on top of them.

## What works today

### Phase 1: detections → incidents

- 🛰️ **FIRMS ingestion**: MODIS and VIIRS (NOAA-20, NOAA-21, Suomi NPP) every 10 minutes, with retries and timeouts.
- 🔁 **Idempotent writes**: one `INSERT … SELECT FROM unnest(…) ON CONFLICT DO NOTHING` per batch. Polls overlap on purpose and never duplicate.
- 🎚️ **Confidence filter**: MODIS > 70 %, VIIRS nominal/high (the foties.gr rule). Configurable, and changeable per API request.
- 🏭 **Industrial-source rule**: a spot that also burned on each of the previous 3 days (within 500 m) is flagged as a likely refinery or factory flare.
- 🇬🇷 **Greece only**: each detection is tested against the Greek boundary plus a 2 km buffer (Natural Earth, Greek point of view), cut into 120 pieces with `ST_Subdivide` behind a GIST index. Coastal pixels stay in; fires across the border are stored but never open incidents.
- 🧩 **Incident clustering**: new pixels join the nearest open incident (≤ 2 km). The rest are grouped with `ST_ClusterDBSCAN` in EPSG:2100 (Greek Grid, metres).
- 🩺 **Operations**: health checks, SQL migrations under an advisory lock, one clusterer at a time across instances.

A live run on 23 Nov 2026 fetched **271 detections** for the Greek bounding box: **131** fell inside Greece and became
**57 incidents**; the rest (western Turkey, the southern Balkans, open sea) were stored and left out. The whole cycle took under 3 seconds.

### Phase 2: weather and spread forecast

- 🌬️ **Weather**: hourly temperature, humidity and wind at each active incident from [Open-Meteo](https://open-meteo.com/), up to 50 locations per request.
- 🔥 **Fire danger**: McArthur Mk5 Forest Fire Danger Index (Noble et al., 1980), rated *low–moderate* to *catastrophic*.
- 📐 **Spread**: head-fire rate of spread `0.0012 × FFDI × fuel load`, an ellipse stretched downwind (length-to-breadth ratio from wind speed) and backing spread from the ellipse geometry, following CSIRO's Spark model library.
- 🗺️ **+1 h and +3 h areas**: each hour adds its own run in its own downwind direction, so the +3 h shape follows a turning wind. Stored as PostGIS polygons (convex hull of the current footprint and the ellipse) and served as GeoJSON.
- 🔁 **Upserts**: one row per incident, forecast hour and horizon, so a re-run within the hour updates instead of duplicating.

The first live forecast run covered all 57 incidents (114 forecasts) in one cycle. On a calm November night the index was
*low–moderate* everywhere, with spread rates around 35–45 m/h.

> [!WARNING]
> The spread estimate is **simplified and indicative**. It ignores terrain, real vegetation maps, firebreaks and firefighting,
> and uses a fixed drought factor and fuel load. The API says so in every response.

### Phase 3: dispatch (lifecycle, units, airspace)

Every guarantee below is enforced by PostgreSQL, not by checks in application code that a race could slip past.

- 🔄 **Incident lifecycle**: *Detected → Confirmed → Active → Contained → Closed*, plus false alarms (Detected → Closed)
  and flare-ups (Contained → Active), in one state machine. A change is one `UPDATE … WHERE status = <what the
  dispatcher saw>`: if someone moved the incident first, it updates nothing and the API answers **409 Conflict** with the
  current status. Closing releases every unit and cancels every airspace reservation of the incident.
- 📜 **Append-only timeline**: every action lands in `incident_events` with actor, note and details (JSONB). A trigger
  rejects `UPDATE` and `DELETE`, so the log cannot be rewritten.
- 🚒 **Units** (simulated fleet at real Greek bases: aircraft, helicopters, drones, engines, crews): suggestions by ETA
  (straight line for aircraft, ×1.3 by road), then **reserve** (a 5-minute hold) → **assign** → **release**. Each step is a
  single conditional `UPDATE`; the incident row is locked `FOR SHARE` so a unit can never be committed to an incident
  that is closing at the same moment. A `CHECK` constraint ties every status to exactly the columns it needs.
- ✈️ **Airspace**: reserve a circle and a time window around a fire, at **low** level (drones) or **high** (aircraft).
  An **exclusion constraint** — `EXCLUDE USING gist (level WITH =, area WITH &&, during WITH &&) WHERE (cancelled_at IS NULL)`
  on a `tstzrange` — makes overlapping reservations impossible; the API turns the violation (`23P01`) into a 409 that
  names the reservation in the way.
- 🔐 **Sign-in with roles**: reads are public; actions need a signed-in dispatcher or admin (see
  [Accounts and roles](#accounts-and-roles)) and are rate-limited to 30 a minute per client.

Measured in the integration tests: **20 concurrent reservations of one aircraft → exactly 1 succeeds, 19 get 409**;
**10 concurrent overlapping airspace requests → exactly 1 succeeds**.

### Escalation rules: which fires need attention

Five rules flag a fire, each with a level (*urgent* or *worth a look*) and the facts behind it:

| Rule | When | Level |
|---|---|---|
| **No units** | Confirmed or active, and no unit on it for 20 minutes (the clock restarts when its last unit is released or it flares up) | Urgent |
| **Burning again** | Marked contained, but satellites see new pixels after that | Urgent |
| **Danger** | The +3 h forecast is *very high* or worse, or the rating rose since the previous forecast | Urgent / worth a look |
| **Spreading** | 3 or more new satellite pixels in the last 6 hours | Worth a look |
| **Reported** | A report from the public within 3 km in the last 6 hours, not dismissed | Worth a look |

The rules are a pure function in [`Attention.cs`](src/PyroLens.Core/Incidents/Attention.cs), fed by one SQL query
([`AttentionService.cs`](src/PyroLens.Infrastructure/Operations/AttentionService.cs)) that reads pixels, forecasts,
units and the append-only timeline. They run on every read, so they need no job and no extra table: a flag appears the
moment its condition holds and goes away by itself once a unit is sent or the danger drops. Thresholds are settings
(`Attention__NoUnitsAfter`, `Attention__SpreadingPixels`, `Attention__SpreadingWindow`). Flagged fires are listed
first under *Needs attention* with their main reason (*"No units sent for 34 min"*), get a red or amber ring on the
map, and show every reason on their page.

### Public page and reports from the public

**[pyrolens.onrender.com/public](https://pyrolens.onrender.com/public)** is the page for everyone else. It is the same
web app at another address: the server sends `index.html` for `/public`, and the app picks the view from the path.

- **A calm map**: fires dispatchers are handling (being fought, confirmed, contained) as solid dots, and satellite
  detections nobody has confirmed as faint rings, with the plain warning that many are farm burning or industry. No
  units, airspace or forecasts, and coordinates rounded to about 100 m.
- **Served from a cache**: `GET /api/public/fires` goes through ASP.NET Core **output caching** for 30 seconds, so a
  crowd opening the page during a big fire costs one database query per half minute, not one per visitor.
- **Report a fire** in three steps: tap the map (or *Use my location*) and drag the pin if needed, choose *smoke*,
  *flames* or *something else*, add an optional note. No name, phone number or IP address is stored.
- **Spam limits**: 3 reports per 10 minutes per client (rate limiter), a hidden field that only bots fill in (they get
  the same *thank you*, and nothing is stored), notes up to 500 characters, and PostGIS checks the point is in Greece
  or within 2 km of its coast in the same `INSERT … SELECT … WHERE EXISTS` that stores it.
- **For dispatchers**: reports appear on their map (blue) and in a *Reports from the public* list with the nearest
  open fire within 3 km. Each one can be marked *seen* or *dismissed* (a conditional update: doing it twice is a 409).
  Notes are free text from anyone, so the API sends them only to people who are signed in. A fire with a report nearby
  in the last 6 hours trips a new escalation rule: *"2 reports from the public nearby"*.

### Accounts and roles

Anyone can look at the board. To act on it, you sign in.

| Role | Can |
|---|---|
| *No account* | See the board, forecasts, units, airspace and logs; send reports from the public page |
| **Dispatcher** (`user`) | Also change a fire's status, hold, send and release units, book and cancel airspace, read and review reports |
| **Admin** (`admin`) | Also add people, rename them, change their role, set a new password for them, switch accounts off and on |

- **Passwords are never stored**, only a hash: PBKDF2-HMAC-SHA512 with a random salt and 210,000 iterations (the OWASP
  figure), kept as `pbkdf2-sha512$iterations$salt$hash` so the count can be raised later. An older hash is upgraded the
  next time its owner signs in. Checks run in constant time. The rule is length, not symbols: 10 to 128 characters,
  and not the username. Built on the .NET class library (`Rfc2898DeriveBytes.Pbkdf2`), with no extra package.
- **The session is a cookie** that scripts cannot read (`HttpOnly`) and other sites cannot send (`SameSite=Strict`,
  which also stops cross-site request forgery). It is `Secure` behind HTTPS and lasts 12 hours, extended while used.
  A wrong password and an unknown username get the same answer after the same slow hash, so the response does not
  reveal who has an account. Sign-in is limited to 10 tries per 5 minutes per client.
- **Sessions end when they should**: each account has a *security stamp* that changes with a new password, a new role,
  or when the account is switched off. Every two minutes a session is checked against its account, so such a change
  signs that person out everywhere within two minutes. Changing your own password keeps you signed in on that device
  and signs out the others.
- **There is always an admin**: admins cannot demote or switch off themselves. Account changes run one at a time
  (an advisory lock), and only while the acting admin is still an admin. So two admins demoting each other at the same
  moment still leave one. Accounts are switched off, never deleted, so the names in fire logs still mean someone.
- **Sessions survive restarts**: the keys that sign and encrypt the cookie (ASP.NET Core Data Protection) are kept in
  PostgreSQL, not on disk, because the free web service starts on a fresh disk after every deploy and every sleep.
- **The first admin** comes from two settings, `Auth__AdminUsername` and `Auth__AdminPassword`. It is created at
  start if that username does not exist yet, and never overwritten. Everyone else is added in the app (account menu →
  *Manage people*).
- **Who did what**: fire logs and report reviews record the name of the person signed in.

### Weekly summary, written by an AI model

Every Monday (Greek time) PyroLens writes a short summary of the week before: how many fires, which ones mattered, what
was sent, what to keep an eye on. A language model writes the words; PyroLens decides the facts.

```mermaid
flowchart LR
    SQL["SQL counts the week<br/>(fires, pixels, danger,<br/>units, airspace, reports)"] --> Facts["Facts as JSON<br/>+ top 6 fires named<br/>after their town"]
    Facts --> Model["Model, asked for strict JSON<br/>(response_format json_schema,<br/>strict: true)"]
    Model --> Check{"Our checks:<br/>lengths, counts,<br/>known fire ids"}
    Check -->|ok| Store[("weekly_summaries:<br/>facts + text + model<br/>+ tokens")]
    Check -->|problems, once| Model
```

- **The model only puts numbers into words.** SQL counts everything first ([`SummaryService`](src/PyroLens.Infrastructure/Summaries/SummaryService.cs)):
  fires seen and new (against the week before), pixels, confirmed and closed fires, false alarms, the highest
  forecast danger, units sent by kind, airspace, reports from the public, and the six biggest fires with their town
  name (*"6 km south of Feres"*), status and current escalation flags. The facts are stored with the text, and the page
  shows both, so every sentence can be checked against its numbers.
- **Structured output, enforced.** The request uses `response_format: json_schema` with `strict: true`, so the provider
  constrains the model to the [schema](src/PyroLens.Core/Summaries/SummaryPrompt.cs): `headline`, `overview`,
  `fires[{fireId, summary}]`, `response`, `watch[]`, and `dataNote` (string or null). Strict mode needs every property
  required and no others allowed, and only basic keywords are portable across providers, so lengths and counts are
  checked afterwards in C# ([`SummaryRules`](src/PyroLens.Core/Summaries/SummaryRules.cs)).
- **Checked, then corrected once.** A schema cannot know which fires exist, so every `fireId` must be one of the fires
  the model was given; texts must be non-empty and short enough; an answer cut off at the token limit is refused. If
  anything is wrong, the model gets its answer back with the list of problems and one more try. A second failure stores
  nothing: no summary beats a wrong one.
- **Written like a person, not a model.** The prompt asks for a duty officer's plain voice, and the code makes sure of
  what it can: machine typography (non-breaking hyphens, em dashes, a full stop after the headline) is tidied away, and a
  right answer whose fire notes repeat the place shown above them, or that says "dispatched" for "sent", is sent back
  once for better wording. If the rewording breaks anything, the first answer stands: style never costs a summary.
- **Nothing personal leaves the server.** Only counts, statuses and town names go to the model: no dispatcher names
  and no notes from the public, which also means no text from outside that could carry instructions to the model.
- **Quiet weeks cost nothing.** A week with no fire, report or unit sent gets a fixed text without calling a model.
- **Once a week, once.** While the site is awake it checks every hour whether last week's summary exists; a unique
  index allows one per week and an advisory lock lets only one be written at a time. On the free plan, that means
  soon after the first visit of the week. Admins can also ask for one covering the last 7 days.
- **Free, and not tied to one provider.** It calls any OpenAI-compatible API through the official
  [OpenAI .NET SDK](https://github.com/openai/openai-dotnet) (`ChatClient`, typed `HttpClient`, the SDK's own retries
  for 429 and 5xx). The default is [Groq](https://console.groq.com)'s free plan with `openai/gpt-oss-120b` and low
  reasoning effort; OpenAI itself is two settings away (`Llm__BaseUrl`, `Llm__Model`). Without `Llm__ApiKey` the
  feature is off and the rest of the site is unchanged. Tokens in and out are stored with each summary.

### The web app

A React + TypeScript app (Vite, MapLibre GL, OpenFreeMap vector tiles), built into the API image and
served at `/`. It is written to be read by a person, not decoded:

- **A full-screen map, a top bar and a floating panel**: the bar across the top holds the logo, the tabs, how fresh the
  data is, your account and the theme switch. Below it, the panel floats over the left of the map on wide screens; on
  phones it is a **bottom sheet** you drag between three heights (or tap its handle). The map's camera padding follows
  the bar and the panel, so Greece and the selected fire are always centred in the part you can actually see.
- **A bar that shows what is happening**: a thin glow runs along the bar while the satellites or the weather are being
  checked, and the tab underline slides.
- **Markers you can tap**: the dots are only a few pixels wide, so on a phone a tap picks the nearest fire or report
  within a fingertip's reach instead of needing a direct hit; with a mouse, hovering shows a label. On the public page a
  click or tap opens a small card: where it is, what it is, when it was last seen and, for satellite-only spots, what
  they often turn out to be.
- **Tabs**: *Fires* (needs attention, then by status, then *Earlier this week* folded away), *Reports* (from the
  public, new ones first) and *Units* (the whole fleet: on a fire, on hold, ready). The public page has *Fires* and
  *Report a fire*.
- **The week, not just today**: fires seen in the last 48 hours (or being handled) are the board; the rest of the
  week stays on the map as faint embers, so a quiet day still shows where fires were.
- **Motion that costs little**: a GPU heatmap glows under the fires and fades out as you zoom in; fires burning in the
  last 12 hours and new reports breathe with CSS rings (HTML markers, so the WebGL map is not redrawn for them); the
  spread areas fade in when a fire is opened; numbers glide, lists slide in, toasts announce a new fire or report. Only
  transform and opacity are animated, and everything decorative stops for people who prefer reduced motion. Each page
  loads only its own code (the public page ~5 KB of its own, plus the shared map).
- **Light and dark**: follows the system setting until you pick one with the sun/moon button; the map switches
  between OpenFreeMap's "liberty" and "dark" styles and keeps every overlay.
- **Type and mark**: titles and figures in Bricolage Grotesque, text in Instrument Sans (self-hosted; a browser only
  downloads the weights a page uses). The logo is a burnt-orange tile with a white flame seen through a round lens,
  flat and the same in both themes, beside *PYROLENS* in spaced capitals; the browser tab icon is the same SVG.
- **Wind on the map**: opening a fire shows its wind as fine streaks drifting the way it blows, faster in a stronger
  wind, with a label (*"11 km/h from NNE"*).
- **A map key you can move**: drag it by its handle anywhere over the map (it stays inside, below the bar), fold it
  into a small *Map key* button, or double-click the handle to put it back; both are remembered. On phones it folds and
  unfolds in its corner.
- **Reports without leaving the page**: the *Reports* tab has *Add a report* for a call or a message: the same three
  steps as the public form, with the place chosen on the dispatcher's map. Signed-in people skip the per-person spam
  limit.
- **Fires named after places**: each fire is described from the nearest of about 90 Greek towns, e.g.
  *"9 km southwest of Feres"*. Fires that trip an escalation rule come first under *Needs attention* with the reason;
  the rest are grouped by status (active, confirmed, contained, new detections), with the danger word
  and how long ago it was last seen. The header says how fresh the satellite and weather data are, and flags it as late
  when the scheduled jobs fall behind.
- **One fire**: a one-sentence summary (*"Low fire danger. Wind 8 km/h from the south could carry it about 124 m north
  within 3 hours."*), the allowed next steps, then four tabs. *Forecast*: danger, wind, temperature, humidity and the
  +1 h / +3 h runs. *Units*: units on this fire with a live hold countdown, and the closest free ones by travel time.
  *Airspace*: reservations and a form for new ones. *Log*: the timeline as sentences (*"Nick sent AIR-01."*). Conflicts
  come back as the server's own sentence, e.g. "High (aircraft) airspace there is already reserved 23:07–01:07 UTC by
  reservation 1".
- **Sign in**: everyone can look. *Sign in* in the top bar opens a card that says what signing in allows, with the
  form. Signed in, the same place shows your initials and name, and opens your account: *Change password*, *Sign out*
  and, for admins, *Manage people*. That opens the list in the panel, where an admin adds people, renames them,
  changes their role, sets a new password, or switches an account off. If a session ends (expired, or an admin changed
  the account), the next action says so and the app returns to view-only.
- **Map**: dots coloured by danger and sized by pixels; the selected fire's burning area, +1 h area and +3 h outline,
  its units with lines from their bases; airspace circles (teal low, violet high); optional raw pixels of the last 24 h.
  Refreshes every minute (units and airspace every 15 s). Keyboard: `Esc` back to the list, `P` pixel layer.
- **Weekly summary**: the newest one's headline sits at the top of the *Fires* tab. Opened, it shows the text with an
  *AI* label naming the model, fires you can click through to, what to watch, the numbers it was written from, its
  token cost, and the earlier summaries. Admins can write one for the last 7 days.
- **Shareable links**: the address follows what is open, so `/?fire=38`, `/?report=5`, `/?summary=latest` or
  `/?tab=units` can be copied and sent; opening one shows that fire, report, summary or tab (on a phone, with the sheet
  already half open).

## Architecture

```mermaid
flowchart LR
    FIRMS["🛰️ NASA FIRMS<br/>area API (CSV)"] -->|every 10 min| Worker

    subgraph Worker["Worker Service"]
        direction TB
        Parse["Parse + validate"] --> Write["Batch insert<br/>(idempotent)"]
        Write --> Flag["Industrial-source rule<br/>+ inside Greece?"]
        Flag --> Cluster["Clustering<br/>attach → DBSCAN → refresh"]
    end

    Worker --> DB[("PostgreSQL<br/>+ PostGIS")]

    Meteo["🌬️ Open-Meteo<br/>hourly forecast"] -->|every 30 min| Forecast
    subgraph Forecast["Forecast worker"]
        direction TB
        FFDI["Fire danger index<br/>(McArthur Mk5)"] --> Ellipse["Spread ellipses<br/>+1 h · +3 h"]
    end
    Forecast --> DB

    API["ASP.NET Core API<br/>(EF Core reads)"] --> DB
    Client["React map<br/>(served by the API)"] -->|polls every minute| API
```

| Project | Responsibility |
|---|---|
| `PyroLens.Core` | Domain types, FIRMS CSV and Open-Meteo parsers, fire danger and spread math (no dependencies) |
| `PyroLens.Infrastructure` | Schema and migrations, FIRMS and Open-Meteo clients, batch writer, clustering, forecasts |
| `PyroLens.Worker` | Two background loops: ingestion every 10 min, forecasts every 30 min |
| `PyroLens.Api` | REST endpoints (geometries as GeoJSON), health checks, serves the map |
| `web/` | React + TypeScript web app (Vite, MapLibre GL), with Vitest tests |

New to Docker, PostGIS or this codebase? **[docs/GUIDE.md](docs/GUIDE.md)** walks through every part, in the order the data flows.

<details>
<summary><b>How clustering works</b></summary>

All steps run in one transaction behind `pg_advisory_xact_lock`:

1. **Candidates**: unassigned detections from the last 24 h inside Greece (plus 2 km) that pass the confidence filter and are not flagged industrial.
2. **Attach**: each candidate joins the nearest open incident whose detections lie within 2 km (`ST_DWithin` on geography, KNN `<->` ordering).
3. **Cluster**: the remaining candidates are grouped with `ST_ClusterDBSCAN(eps = 1500 m, minpoints = 1)` after `ST_Transform` to EPSG:2100. Each cluster opens an incident.
4. **Refresh**: centroid, convex-hull footprint, first/last seen, count and max FRP are recomputed for every incident that changed.

</details>

## Quick start

Requirements: [.NET 9 SDK](https://dotnet.microsoft.com/download) and [Docker Desktop](https://www.docker.com/products/docker-desktop/).

```bash
git clone https://github.com/Nikolhs123/PyroLens.git
cd PyroLens
docker compose up --build
```

Then open **http://localhost:8080** for the map, or http://localhost:8080/api/incidents for the raw API.
The first forecasts appear about a minute after start-up. To act, *Sign in* as `admin` with the local password set in
[`docker-compose.yml`](docker-compose.yml) (for your machine only).

- **Without a key**, the worker replays [`samples/firms_sample_synthetic.csv`](samples/firms_sample_synthetic.csv): a **synthetic** file, moved to today's date, that produces three incidents (Parnitha, North Evia, Rhodes), two filtered low-confidence pixels and one flagged industrial spot.
- **With real data**: get a free [FIRMS MAP_KEY](https://firms.modaps.eosdis.nasa.gov/api/map_key/), copy `.env.example` to `.env`, set `FIRMS_MAP_KEY`, and run `docker compose up` again.

<details>
<summary>Running from an IDE</summary>

```bash
docker compose up db
dotnet user-secrets set "Firms:Mode" "Api" --project src/PyroLens.Worker
dotnet user-secrets set "Firms:MapKey" "<your key>" --project src/PyroLens.Worker
dotnet run --project src/PyroLens.Worker
dotnet run --project src/PyroLens.Api
```

The Development settings point both services to `localhost:5432`.

Map with hot reload (needs Node 22; proxies `/api` to the API on port 8080). Without Node, `docker compose up --build`
builds the map into the API image instead.

```bash
cd web
npm ci
npm run dev
```
</details>

## API

| Endpoint | Description |
|---|---|
| `GET /api/status` | When satellite data and forecasts last arrived, how many incidents are active, and for each job (`ingestion`, `forecast`) its last success, who started it last (`worker`, `schedule`, `website`) and whether it is running now |
| `GET /api/incidents?hours=48&status=detected` | The board: incidents not closed that were detected in the last N hours or are being worked on, with footprint (GeoJSON), latest danger rating, allowed next statuses, and `attention`: the escalation rules it trips right now (`rule`, `level`, and `since` / `pixels` / `from` / `to`) |
| `GET /api/incidents/{id}` | One incident with its detections |
| `GET /api/incidents/{id}/forecast` | Latest +1 h and +3 h forecast: weather, danger index and rating, spread rate, spread area as GeoJSON |
| `GET /api/incidents/{id}/events` | The incident's timeline |
| `GET /api/incidents/{id}/resources/suggestions?limit=6` | Free units by ETA, with distance |
| `GET /api/resources` · `GET /api/airspace?incidentId=` | The fleet with its state; live airspace reservations (GeoJSON areas) |
| `GET /api/detections?hours=24&modisConfidenceAbove=70&viirsConfidence=nominal,high&includeIndustrial=false&includeOutsideArea=false` | Raw detections with a per-request confidence filter; outside Greece hidden by default |
| `GET /api/public/fires` | The public map: fires of the last 7 days that are not closed, with status, rounded position, danger rating and last seen. Output-cached for 30 s |
| `POST /api/public/reports` | Anyone: `{ "latitude": 38.05, "longitude": 23.8, "kind": "smoke", "note": "…" }` → 201 · 422 outside Greece or note too long · 429 above 3 per 10 minutes |
| `GET /api/reports?hours=24&includeDismissed=false` | Reports with the nearest open fire within 3 km; `note` only when signed in |
| `GET /api/summaries?limit=12` | `{ "enabled", "items": [{ "id", "kind", "period", "headline", … }] }`, newest first; `enabled` says whether the server can write new ones |
| `GET /api/summaries/{id}` | One summary: `summary` (the model's text), `facts` (the numbers it came from), `model`, `inputTokens`, `outputTokens`, `attempts` |
| `POST /api/summaries` | Admins: write one for the last 7 days now → 201 · 409 one is being written · 502 the model failed or failed the checks twice · 503 no API key · 429 above 10 an hour |
| `GET /health/live` · `GET /health/ready` | Liveness; readiness including PostgreSQL |

Accounts (the session is the `pyrolens_session` cookie):

| Endpoint | Body | Outcomes |
|---|---|---|
| `GET /api/auth/me` | – | `{ "user": { "id", "username", "displayName", "role" } }`, or `{ "user": null }` when not signed in |
| `POST /api/auth/login` | `{ "username": "maria.k", "password": "…" }` | 200 and the cookie · 401 · 429 after 10 tries in 5 minutes |
| `POST /api/auth/logout` | – | 204 |
| `POST /api/auth/password` | `{ "currentPassword": "…", "newPassword": "…" }` | 200 (other sessions end) · 422 |
| `GET /api/users` | – | Admins: every account · 401 · 403 for dispatchers |
| `POST /api/users` | `{ "username", "displayName", "role": "user", "password" }` | 201 · 409 username taken · 422 |
| `PATCH /api/users/{id}` | Any of `{ "displayName", "role", "disabled", "newPassword" }` | 200 · 422 (e.g. demoting yourself) · 409 · 404 |

Dispatcher actions (signed in, either role; 401 without a session, 429 above 30 a minute):

| Endpoint | Body | Outcomes |
|---|---|---|
| `POST /api/incidents/{id}/status` | `{ "from": "detected", "to": "confirmed", "note": "…" }` | 200 · 409 status changed meanwhile · 422 not an allowed transition |
| `POST /api/resources/{id}/reserve` | `{ "incidentId": 38 }` | 200 (5-minute hold) · 409 taken · 422 incident not confirmed |
| `POST /api/resources/{id}/assign` · `/release` | `{ "incidentId": 38 }` | 200 · 409 hold expired or not this incident's |
| `POST /api/incidents/{id}/airspace` | `{ "level": "high", "radiusMeters": 3000, "durationMinutes": 120 }` | 200 · 409 overlaps a reservation (named) · 422 invalid window |
| `DELETE /api/airspace/{id}` | – | 200 · 409 already cancelled |
| `POST /api/reports/{id}/review` | `{ "status": "seen" }` or `"dismissed"` | 200 · 409 already in that state or dismissed · 404 |

<details>
<summary>Example response</summary>

```json
[
  {
    "id": 35,
    "status": "detected",
    "latitude": 39.6614875,
    "longitude": 22.713675,
    "firstDetectedAt": "2026-11-23T10:47:00+00:00",
    "lastDetectedAt": "2026-11-23T12:25:00+00:00",
    "detectionCount": 8,
    "maxFrpMegawatts": 34.3
  }
]
```
</details>

## Testing

```bash
dotnet test tests/PyroLens.UnitTests          # parsers, fire danger and spread math, lifecycle rules, ETAs
dotnet test tests/PyroLens.IntegrationTests   # real SQL on postgis/postgis via Testcontainers (needs Docker)
cd web && npm test                            # web app logic: sorting, town names, sentences, countdowns, times
```

**Phase 3 integration tests** run against PostGIS with a controllable clock: status changes and their timeline; a stale
change gets 409; the timeline refuses `UPDATE` and `DELETE` (`restrict_violation`); reserve → assign → release; a hold
blocks other incidents until it expires; **20 parallel reservations of one aircraft, exactly one winner**; suggestions in
ETA order; overlapping airspace refused by the exclusion constraint, other band and adjacent windows allowed;
**10 parallel overlapping airspace requests, exactly one winner**; closing an incident releases its units and airspace.
Job runs: a run is recorded with who started it; a job is skipped until its gap has passed; a run still going is left
alone until it looks stuck (15 minutes); a failed run keeps the last success; **10 processes starting the same job at
once, exactly one runs it**.
Escalation rules: every rule and boundary as unit tests (19 vs 20 minutes, 2 vs 3 pixels, falling danger), and on real
data: the sample's spreading fires, *no units* through confirm → send → release, a contained fire that gets a new pixel,
and danger rising between two forecasts.
Reports: Athens, Heraklion and a point 1 km off Piraeus accepted, Sofia and the open Ionian Sea refused; the nearest
fire found within 3 km; long notes refused rather than cut; review only moves forward (seen, then dismissed; twice is a
conflict); a report near a fire flags it until it is dismissed or 6 hours old.
Weekly summaries, with a fake model in place of the real one: the facts count a confirmed fire, a unit sent, airspace
and two reports, name the biggest fire by its town, and contain no dispatcher name or report note; a checked answer is
stored with its facts and tokens; **an answer about a fire that does not exist is sent back once with the problem and
fixed**; a right but stiff answer is reworded once, and kept if the rewording breaks; two bad answers store nothing; a
quiet week is written without the model, and only once; **two summaries at once: the second is told to wait**. The real HTTP request the OpenAI SDK sends is caught by a fake handler and checked:
the Groq address, the key as a bearer token, `reasoning_effort`, and `response_format` with the schema and
`strict: true`. Unit tests cover every check on the model's answer, Monday-to-Monday weeks in Greek time (including the
clock change) and the same town names as the web app.

The unit tests check the FFDI equation and rating bands, spread rate, ellipse shape and orientation (a north wind pushes
the fire south, the width is length / LB, a turning wind bends the direction) and both parsers on real responses.
The integration tests cover idempotent re-ingestion, the three sample incidents, the industrial-source rule,
the Greece boundary (pixels 1 km offshore kept, open sea and the Turkish side of the Evros dropped),
attaching to an open incident, DBSCAN separation, options binding, and forecasts with fixed weather
(+1 h inside +3 h, head run matches the reach downwind, re-runs upsert). CI runs the .NET suites, typechecks, tests and
builds the map, and builds both Docker images.

## Roadmap

- [x] **Detection → incidents**: FIRMS ingestion, confidence filter, industrial rule, PostGIS clustering
- [x] **Forecast**: Open-Meteo weather, McArthur fire danger index, spread areas at +1 h and +3 h
- [x] **Map**: React + TypeScript dispatcher map with incidents, danger ratings and spread areas
- [ ] **Live push**: SignalR instead of polling, driven by PostgreSQL `LISTEN/NOTIFY` from the worker
- [ ] **Better forecast inputs**: rainfall-based drought factor, EFFIS Fire Weather Index, a fire danger map for all of Greece
- [x] **Incident lifecycle**: state machine from *Detected* to *Closed*, append-only timeline, optimistic 409 on races
- [x] **Resources**: simulated fleet, suggestions by ETA, expiring reservations and atomic assignment (`409 Conflict` on races)
- [x] **Airspace**: zone and time-window reservations enforced by a PostgreSQL exclusion constraint on `tstzrange`
- [x] **Escalation rules**: flag incidents that spread, burn again after containment, worsen in danger band or have no units after N minutes
- [x] **Fresh live data**: the site runs the jobs itself while someone is visiting; `job_runs` keeps every runner from repeating another's work
- [ ] **LLM assistant**: incident summaries and draft announcements with structured output, fallback and human approval
- [x] **Citizens**: public map served from cache, report form with spam limits, reports reviewed by dispatchers
- [x] **Accounts and roles**: sign-in with dispatcher and admin roles, hashed passwords, sessions that end when an account changes
- [x] **Weekly summary**: an LLM writes a weekly summary from facts counted in SQL, as strict structured output, checked and corrected once
- [ ] **Alerts**: radius-based alerts to subscribers through a queue with dead-lettering
- [ ] **Scale**: k6 load tests (telemetry ingest, public map peak, resource races, airspace overlap) with before/after numbers
- [x] **Live demo** on free tiers: Supabase (PostGIS), GitHub Actions (scheduled jobs), Render (API and map)
- [ ] **Azure**: Container Apps, PostgreSQL Flexible Server and Entra sign-in, described in Bicep (ready, not deployed: about $15–20/month)

## Deployment

### Live demo (free)

| Part | Runs on | How |
|---|---|---|
| Database | [Supabase](https://supabase.com) free plan | PostgreSQL with PostGIS, reached through the session pooler (IPv4) |
| API and map | [Render](https://render.com) free web service ([`render.yaml`](render.yaml)) | Builds `src/PyroLens.Api/Dockerfile` and redeploys on every push to `main` |
| Ingestion and forecasts, on a visit | The same Render service ([`LiveRefreshService`](src/PyroLens.Api/LiveRefreshService.cs)) | While the site is awake it fetches fires when they are 10 minutes old and weather when it is 30 minutes old |
| Ingestion and forecasts, in between | GitHub Actions ([`scheduled-jobs.yml`](.github/workflows/scheduled-jobs.yml)) | Runs the published worker image with `--once ingestion` every 10 minutes and `--once forecast` at :05 and :35, as often as GitHub allows |

**Why two ways to run the jobs:** GitHub's free schedules are best-effort. On a busy day they ran 4 times instead of
about 200, so the site said its data was 7 hours old. Now the site fetches fresh data itself when someone opens it. Both
paths go through [`JobRunner`](src/PyroLens.Infrastructure/Jobs/JobRunner.cs), which records every run in `job_runs`
with one conditional `INSERT … ON CONFLICT DO UPDATE`. That way two processes never run the same job at once or right
after each other, and the sidebar can say *"Satellites checked 3 min ago"* or *"Checking satellites now…"*.

Secrets live only in the platforms: `DATABASE_URL` and `FIRMS_MAP_KEY` as GitHub repository secrets,
`ConnectionStrings__PyroLens`, `Firms__MapKey`, the first admin (`Auth__AdminUsername`, `Auth__AdminPassword`) and the
model's key (`Llm__ApiKey`, optional) as Render environment variables. The app accepts the `postgresql://…` URL exactly as
Supabase shows it. Forecasts older than 7 days are deleted to stay well inside the 500 MB free database.
The API starts even when the database is unreachable and reports it on `/health/ready`, so a bad setting never
takes the map down. Without `Firms__MapKey` the site does not fetch anything itself (it never loads the sample file
into a live database) and logs why.

Limits of the free setup: the web service sleeps after 15 minutes without visitors (the first visit then waits about a
minute, and new data follows within another minute), GitHub runs schedules irregularly, and GitHub pauses schedules
after 60 days without commits.

### Azure (prepared, not deployed)

[`deploy/azure`](deploy/azure) describes a production-style deployment in Bicep: PostgreSQL Flexible Server with
PostGIS and **Microsoft Entra sign-in only** (no database password; a managed identity gets short-lived tokens),
the FIRMS key in Key Vault, the API as a Container App that scales to zero, and the worker as two scheduled
Container Apps Jobs. CI already publishes the images to `ghcr.io`. It is not running because the database would
cost about $15–20 a month.

```powershell
az login
./deploy/azure/deploy.ps1 -Phase infra
az keyvault secret set --vault-name <printed name> --name firms-map-key --value <your key>
./deploy/azure/deploy.ps1 -Phase apps
```

## Configuration

Worker settings are in [`src/PyroLens.Worker/appsettings.json`](src/PyroLens.Worker/appsettings.json):
FIRMS products and fetch bounding box, poll interval, confidence rule, industrial rule, the Greece filter
(`DetectionFilter:RequireAreaOfInterest`), clustering distances, and the forecast interval, drought factor
(`Forecast:DroughtFactor`, 1–10, default 8) and fuel load (`Forecast:FuelLoadTonnesPerHectare`, default 12 t/ha).
Any value can be overridden with an environment variable, e.g. `Clustering__ClusterDistanceMeters=1000`.

Rate limits (API): `ClientAddress__Header` names the header in which your hosting proxy puts the visitor's address
(`CF-Connecting-IP` on Render). Leave it empty when there is no proxy, and never use a header that visitors can write
themselves, such as `X-Forwarded-For`.

Weekly summaries (API): `Llm__ApiKey` (off when empty), `Llm__BaseUrl` (default Groq's
`https://api.groq.com/openai/v1`), `Llm__Model` (default `openai/gpt-oss-120b`), `Llm__ReasoningEffort` (`low`; empty
for models without it), `Llm__MaxOutputTokens` (2500, reasoning included), `Llm__Timeout` (60 s), `Llm__Weekly`
(write each week by itself, default true) and `Llm__CheckEvery` (1 hour).

The Greece boundary migration is generated by [`tools/build_area_migration.ps1`](tools/build_area_migration.ps1)
from the Natural Earth file; see the script for the steps.

## Data sources and attribution

| Source | Used for | Terms |
|---|---|---|
| [NASA FIRMS](https://firms.modaps.eosdis.nasa.gov/) | Active fire detections (MODIS, VIIRS) | Free MAP_KEY, rate-limited per 10 minutes. *We acknowledge the use of data and imagery from NASA's Fire Information for Resource Management System (FIRMS), part of NASA's Earth Science Data and Information System (ESDIS).* |
| [Natural Earth](https://www.naturalearthdata.com/) | Greek boundary (1:10m admin-0, Greek point of view) | Public domain |
| [Open-Meteo](https://open-meteo.com/) | Hourly temperature, humidity, wind | Free, no key, non-commercial use, fewer than 10,000 calls a day, CC BY 4.0 attribution. 57 incidents every 30 min is about 2,700 locations a day |
| [CSIRO Spark model library](https://research.csiro.au/spark/resources/model-library/mcarthur) | McArthur Mk5 equations, length-to-breadth ratio, ellipse geometry | Published reference implementation |
| EFFIS *(roadmap)* | Fire Weather Index | EFFIS terms of use |
| [Groq](https://console.groq.com) *(optional)* | Writing the weekly summary (`openai/gpt-oss-120b`) | Free plan with rate limits (per minute and per day), no card. Receives only the week's counts, statuses and town names |
| [OpenFreeMap](https://openfreemap.org) | Vector map tiles, light and dark | Free, no key, no usage limits; provided as-is. Map data © [OpenMapTiles](https://openmaptiles.org), © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors (ODbL) |

Terms and limits change; check each provider before deploying.

## Known limitations

- The 1:10m boundary leaves out the smallest islets (e.g. Kastellorizo); the 2 km buffer covers coastal pixels of the islands it includes.
- Flares from refineries and factories are reduced by the confidence filter and the consecutive-days rule, not eliminated.
- The industrial rule flags the newest detection only; earlier detections of the same spot keep their incident.
- Incidents that grow into each other are not merged yet.
- The spread model was built for eucalypt forest (McArthur Mk5). Greek fuels differ, so the absolute numbers are indicative; the drought factor and fuel load are fixed settings, not measured.
- Each spread ellipse starts at the incident centre, and weather is taken at that one point.

## License

[MIT](LICENSE) © 2026 Nick Marmaras
