# Fieldline

Fieldline lets an invited Android user share the location of one enrolled phone with their organization. A browser administrator sees the latest fix, its age and accuracy, and the phone’s sharing state. Each organization has its own members, invitations and map.

The repository started empty. The supplied implementation brief was the available requirements document. This milestone assumes existing member accounts, one invitation per enrollment, and foreground-only collection. A member can enroll a second phone with a fresh invitation.

```mermaid
flowchart LR
    Phone["Android development build<br/>Expo Location + SecureStore"] -->|"Sign in, enroll, accept, start, upload, close"| API["NestJS REST API"]
    Admin["React admin + Leaflet"] -->|"Sign in, invite, poll every 5 seconds"| API
    API -->|"Scoped queries and transactions"| DB[("PostgreSQL + PostGIS")]
    DB -->|"Latest measured fix"| API
    API -->|"Device status and position"| Admin
    Admin -. Optional raster tiles .-> Map["MapTiler Cloud"]
```

## Run locally

Use Node 22.12 or later, npm, and Docker with Compose v2. The Expo project uses SDK 54. Run these commands from the repository root. The demo database is bound to loopback and persists in a named Docker volume.

```sh
cp .env.example .env
cp apps/mobile/.env.example apps/mobile/.env
npm ci
docker compose up -d --wait db
npm run migrate
npm run seed
npm run api
```

If Docker is unavailable, run `npm run db:embedded` in its own terminal in place of `docker compose up -d --wait db`. This local-only PostgreSQL/PostGIS runtime listens on the same loopback port and persists its data in `.fieldline-db/`. Continue with the same migration, seed and startup commands. Run only one database at a time.

Choose a local `DEMO_PASSWORD` in `.env` before the first seed. Seeding again preserves existing passwords, consumed invitations and collected data. Migrations run in filename order under a transaction lock. Run the admin in another terminal.

```sh
npm run admin
```

Open [the admin dashboard](http://localhost:5173). The API listens on port 3000. The root environment file configures both services. The phone reads its public API URL from `apps/mobile/.env`. Only use local demo credentials on a trusted development network.

| Organization | Administrator | Invited member | Initial one-time code |
| --- | --- | --- | --- |
| North Survey | admin@north.test | member@north.test | north-demo-invite |
| South Survey | admin@south.test | member@south.test | south-demo-invite |

Use the seeded password for these accounts. Each organization starts with one clearly named synthetic beacon and a stopped session. Select it to inspect the key-free coordinate map before connecting a phone. Invitations expire after seven days. Administrators can create replacement codes for existing members in their own organization.

## Restart the demo on this Mac

After the initial setup and seed, open one terminal in the project folder and run `npm run demo` (requires Python 3). It starts the embedded database, API, dashboard and Metro, and reuses services already listening. Open [the dashboard](http://localhost:5173). Keep the terminal open while testing.

With Wireless debugging on and the Mac and paired phone on the same Wi-Fi, the launcher detects a single connected Android device, forwards both ports and opens the installed Fieldline app. You can connect the phone after the website starts. Ctrl+C stops the services this launcher started. If another terminal is already serving an older project copy, stop that service before launching to use your current source.

## Install the Android development build

Install Android Studio, Android SDK Platform 36, build tools, platform tools and JDK 17. Set `ANDROID_HOME`, put its `platform-tools` directory on your PATH, enable developer options and USB debugging on the phone, then authorize the computer. [Expo local Android development](https://docs.expo.dev/guides/local-app-development/)

On macOS, if your terminal uses Java 26 and Gradle reports `Unsupported class file major version 70`, select Android Studio’s bundled Java 21 for that terminal and retry. An installed JDK 17 is also suitable.

```sh
export JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home"
export PATH="$JAVA_HOME/bin:$PATH"
java -version
```

With USB connected and the API running, run these commands from the root.

```sh
adb devices -l
adb reverse tcp:3000 tcp:3000
adb reverse tcp:8081 tcp:8081
npm run android -w @field/mobile
```

Choose the physical device. Expo generates the native project, compiles and installs the development client, and starts Metro. USB reverse makes the example URL `http://127.0.0.1:3000` on the phone reach the computer. For subsequent sessions with the client already installed, run `npm run mobile` and open Fieldline. Reapply the reverse rules after unplugging USB if needed.

For Wi-Fi testing, set `EXPO_PUBLIC_API_URL=http://<computer-LAN-IP>:3000` in `apps/mobile/.env`, put the computer and phone on the same trusted network, and allow inbound TCP 3000 and Metro 8081 through the host firewall. Restart Metro after editing the file. A phone’s loopback address refers to the phone itself unless USB reverse is active. Production transport requires HTTPS.

## Walk through the flow

1. Sign in to the dashboard as the North administrator. Choose **Create invitation**, enter `member@north.test`, and give the returned one-time code to that member. The seeded code also works for the first run.
2. In Fieldline, sign in as the North member, name the phone, and redeem the invitation. The API exchanges it for a device-bound credential held in Android SecureStore.
3. Read the disclosure, including who can see the position and what remains after Stop. **Accept disclosure** records the policy version and server timestamp. **Grant location permission** opens the Android while-in-use permission prompt. A denial leaves sharing off. Android settings are available when another prompt is unavailable.
4. Tap **Start sharing** while online. After the API opens a session the app subscribes to foreground location updates. Enable Android Location and allow time for a first fix. Shared types and schemas live in `packages/shared`.
5. Select the phone in the device list or click its marker. The admin polls every five seconds. The detail pane shows measurement time, age, accuracy in meters and sharing state.
6. Tap **Pause** or **Stop**. Both end the local watch, drop queued points and close the session. Pause records an interruption. Stop marks the session finished, including an already paused session. Either requires a fresh Start and session ID to collect again. Minimizing the app triggers Pause. Reopening after process death also reconciles the interrupted session as paused.

## How a point reaches the map

- Device operations require a device credential. The API derives ownership and organization through its credential and user tables. A sign-in credential alone cannot send points. Invitation issuance and device reads require an administrator. Detail lookups include the same organization predicate as the device list.
- Each batch contains 1–100 UUID-tagged points. The API checks finite latitude and longitude within geographic bounds, accuracy from 0 to 100,000 meters, and an ISO measurement timestamp from the session start up to 30 seconds ahead of server time. Enable automatic time on the phone. A bad batch rolls back in full.
- PostGIS stores a WGS84 geography point, measurement time and a separate server receipt time. A session row lock serializes ingestion with close. The session/point primary key makes a retry idempotent. The map selects the greatest measurement time across the device’s sessions, then uses receipt time and point ID to break ties.
- **Last known** means the session is paused/stopped, the fix came from an earlier session, or the measurement is at least two minutes old. An offline phone can still appear active until its close reaches the API. Refresh failures appear in the dashboard and age continues to advance.
- While active and offline, the phone buffers up to 500 points in memory, preserving their IDs for retries. Additional fixes beyond the cap are dropped. Pause, Stop or process exit discards the buffer. A pending close and its session ID survive restart in SecureStore. The app retries during foreground use every five seconds and on return to the app. Start stays disabled until the close is acknowledged. A request already sent may commit before close. Once closed, the server rejects every subsequent upload for that session. A close arriving before a delayed Start reserves the closed ID.
- Consent records and state transitions are timestamped in PostgreSQL. The API does not log coordinates, request bodies, tokens or invitation codes. Device credentials expire after 30 days. For this demo, re-enrollment after expiry requires clearing the development app’s storage and obtaining a fresh invitation.

## Map configuration

The default `VITE_MAP_PROVIDER=city` follows the selected phone on an online, tilted OpenFreeMap map. Buildings appear in 3D where mapped footprints are available. The camera follows each changed position while preserving zoom and rotation. The map service receives requests for the viewed area. MapLibre uses WebGL and falls back to the street map if the 3D map cannot load.

The optional `VITE_MAP_PROVIDER=osm` loads OpenStreetMap street tiles for interactive demos. It requires internet access and sends the viewed map area to the tile service. The ring around the selected device shows its reported accuracy radius. Public tiles are best-effort. Review the [tile usage policy](https://operations.osmfoundation.org/policies/tiles/) and use a suitably licensed provider for production.

For offline demos, `VITE_MAP_PROVIDER=grid` renders labeled coordinate tiles locally using Leaflet. Pan, zoom, select a marker or choose a device to center it. This view works without a tile service or API key.

For the optional MapTiler street layer set `VITE_MAP_PROVIDER=maptiler` and `VITE_MAPTILER_KEY` in the root `.env`, then restart or rebuild Vite. Vite embeds public map keys in the browser bundle. Use a dedicated origin-restricted browser key, keep private credentials out of Vite variables and source control, and budget for tile requests and overages. Keep the visible MapTiler and OpenStreetMap attribution. Select a plan licensed for commercial use and the displayed attribution, or add the MapTiler logo when the plan requires it. Enabling remote tiles discloses the requested map area to the provider. [Key restrictions](https://docs.maptiler.com/guides/developer/credentials/api-key/) · [Usage, billing and logo requirements](https://www.maptiler.com/cloud/pricing/)

## Verification

With the local database running and migrated, run the following from the root. The HTTP suite creates and drops its own uniquely named schema, uses separate test accounts and starts Nest on an ephemeral loopback port.

```sh
npm run lint
npm run typecheck
npm run build
npm test
```

Build produces the admin static assets, a Node API bundle and an Android Hermes JavaScript export. The native APK is built by the Android installation command above.

| Check | Procedure and expected observation | Milestone evidence |
| --- | --- | --- |
| Invitation, policy and roles | Redeem once, try again, then try Start before accepting. Expect rejection of reuse and pre-consent Start. | HTTP suite passed |
| Duplicate and late fixes | Replay an ID and send an older valid fix. The replay inserts zero rows and the displayed position keeps the later measurement. | HTTP suite passed |
| Organization boundary | Sign in as South. North’s device is absent from the list and returns 404 by ID. A South phone cannot upload or close the North session. | HTTP suite passed |
| Stop and paused sessions | Try uploads after each close, including a delayed Start retry. Closed IDs stay closed. | HTTP suite passed |
| Browser map | Create an invitation, upload a synthetic fix, select the device, inspect accuracy and Stop. Polling changes the detail to Last known. | Headless Chrome passed |
| Permission denial and revocation | Deny before Start, then grant and start. Revoke in Settings and return. Verify the watch is off and Start requires permission again. | Physical phone pending |
| Lock and minimize | Start, record the last measurement, then lock for two minutes. Repeat with Home. Confirm local Pause, no later measurements and explicit Start on return. | Physical phone pending |
| Network loss | Use the Wi-Fi API URL with no USB API forwarding. Interrupt connectivity without leaving the app (disconnect at the access point). Verify queuing and recovery while active. Repeat with offline Pause/Stop, relaunch, reconnect, and confirm discarded points stay absent and close synchronizes before a fresh Start. | Physical phone pending |

The migration, seed and HTTP checks ran using an isolated PGlite PostgreSQL runtime with the PostGIS extension and a PostgreSQL socket. Docker downloaded the image but could not start its container because its storage reported a read-only filesystem. The native Compose startup remains to be verified on a healthy Docker installation. No Android device appeared in ADB. Locked-screen, minimization and network-loss behavior above are expected outcomes awaiting observation. The production map layer also awaits a restricted provider key.

## Release decisions and roadmap

- Confirm foreground-only scope on supported Android devices and OS versions. Continuing after lock or minimization would require a separate product decision, notification design, permission review and device tests. This build requests foreground location and disables the location foreground service and background permission. [Expo Location](https://docs.expo.dev/versions/latest/sdk/location/)
- Review disclosure wording, privacy policy, store listing, Play Data safety answers and applicable permission declarations against the final data use and distributed manifest. If the product adopts background location, evaluate Google Play’s declaration and demonstration requirements. [Google Play location guidance](https://support.google.com/googleplay/android-developer/answer/9799150)
- Select the production map plan, hosting region, TLS endpoint, secret management, account provisioning, credential renewal/revocation, authentication rate limits and database backup/recovery process. Resolve dependency audit findings before release.
- Set retention, deletion and consent-withdrawal policies for location points, audit records and backups. This milestone retains stored points after Stop and has no automatic purge job.
- Later milestones include iOS, location history and CSV exports, geofences, alerts and real-time streaming.

### Battery reporting

The updated disclosure covers reporting charge while sharing. Existing members review it again. Each eligible location fix can include a whole-number battery percentage (0–100). The device panel shows the last available reading with its associated measurement time. An unavailable reading leaves location sharing operational. Older development builds need a one-time Android rebuild to include Expo Battery. Pair the phone, select the Java runtime described above, and run `npm run android -w @field/mobile`. Restart the API after applying the migration with `npm run migrate`, or start a fresh `npm run demo` session.

### Demo district maps

The two seeded beacons open in a locally rendered, tilted 3D view. Each district bundles one zoom-14 vector tile from the 2026-11-22 OpenFreeMap planet snapshot. Buildings use mapped footprints and render heights. Switch to the street map for labels and wider coverage. Real handsets use the configured provider. The offline coordinate-grid setting takes precedence over the 3D demo.

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), distributed under the Open Database License, provided by [OpenFreeMap](https://openfreemap.org/) using [OpenMapTiles](https://openmaptiles.org/).
