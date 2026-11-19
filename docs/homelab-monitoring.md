# Homelab monitoring (HA + Proxmox)

Sensors and automations for service health, Nourish shop-interval sync, and Proxmox CT reachability. Deployed as HA packages from this repo.

## Architecture

```mermaid
flowchart LR
  HA[Home Assistant VM106]
  CT117[Nourish API CT117]
  CT114[n8n CT114]
  CT105[Cloudflare CT105]
  CT120[GuessIt bot CT120]
  PVE[Proxmox 192.168.1.3]

  HA -->|HTTP /metrics /health| CT117
  HA -->|HTTP| CT114
  HA -->|ping / HTTP| CT105
  HA -->|HTTP /health :8090| CT120
  HA -->|ping| PVE
  HA -->|ntfy| Phone[notify.presence]
```

## HA packages (`homelab/ha-packages/`)

| Package | Purpose |
|---------|---------|
| `homelab_health.yaml` | Binary sensors: n8n, nourish API, Grocy, cloudflare CT, guessit-bot, Proxmox host |
| `homelab_alerts.yaml` | ntfy alert when any service offline 3+ min; recovery ping |
| `homelab_nourish_metrics.yaml` | REST sensors (shop interval, fuel prices); auto-sync `input_number.nourish_days_until_shop` |
| `homelab_proxmox.yaml` | Ping sensors for CT105/114/117/120 |
| `nourish_smart_shopping.yaml` | Supermarket zone automations + rest_commands |
| `nourish_supermarket_discovery.yaml` | Unknown supermarket detection |

`nourish_high_accuracy_gps.yaml` was removed. High-accuracy GPS is owned by the Companion app (zone + trigger range). Deploy deletes the old package from HA if it is still present. Since 2026-11-15 one short automation also forces it on for a few minutes after the home Wi-Fi drops (see "Zones + Companion high accuracy").

`nourish_wifi_presence.yaml` was removed on 2026-11-08 for the same reason: the home Wi-Fi sensor is a UI helper, not a package (see "Presence automations" below).

## Deploy

```bash
# 1. Refresh nourish API on CT117 (adds GET /health)
./homelab/install-smart-shopping.sh

# 2. Deploy HA packages + patch presence automations
HA_TOKEN=… ./homelab/deploy-ha-smart-shopping.sh

# 3. GuessIt bot health endpoint (CT120)
#    Redeploy bot code, then on CT120:
#    systemctl restart guessit-bot
#    curl http://192.168.1.116:8090/health

# 4. Optional n8n backup sync (daily 06:00)
#    Import homelab/n8n/nourish-sync-shop-interval-import.json
#    Replace HA_TOKEN_PLACEHOLDER, activate workflow
```

HA also syncs `input_number.nourish_days_until_shop` natively via `homelab_nourish_metrics.yaml` (every 30 min + 06:00 + 2 min after leaving supermarket). The n8n workflow is optional redundancy.

## Key entities

| Entity | Meaning |
|--------|---------|
| `binary_sensor.homelab_critical_services_ok` | All core services online |
| `sensor.nourish_suggested_days_until_shop` | Median days between supermarket visits |
| `sensor.fuel_diesel_median_pt` | National median diesel (DGEG via CT117) |
| `binary_sensor.francisco_em_wifi_de_casa` | Phone on home Wi‑Fi |
| `input_number.nourish_days_until_shop` | Used by leave-home despensa check |

## Presence automations (patched in `automations.yaml`)

### The home Wi-Fi sensor (a UI helper, not in this repo)

`binary_sensor.francisco_em_wifi_de_casa` is on while your phone is on a home Wi-Fi network. It is a **template helper made in the Home Assistant UI** (Settings → Devices & services → Helpers → "Francisco em WiFi de casa"). Its template is:

```
{{ states('sensor.telemovel_francisco_wi_fi_connection') in ['NOS-2774', 'NOS-2774-5', 'NOS-2774_EXT'] }}
```

How it works: the Companion app reports a sensor whose state is the name of the Wi-Fi network the phone is on (or `<not connected>`). Its id, `sensor.telemovel_francisco_wi_fi_connection`, was built by Home Assistant when the sensor was first created: the phone's device name ("telemóvel Francisco") + the sensor name ("Wi-Fi connection"), lowercase, no accents. It only exists while Companion app → Manage sensors → Wi-Fi connection is ON.

**Change the template when:**

- **The home Wi-Fi changes** (new router, new extender, renamed network): edit the list of network names.
- **The sensor's id changes.** This can happen with a new phone, a reinstalled or re-registered app, or a renamed phone or sensor. Read the new id under Settings → Devices & services → Mobile App → your phone → Wi-Fi connection → gear icon, and put it in the template.

If the id in the template is wrong, nothing shows an error: `states()` of a sensor that doesn't exist just returns `unknown`, so the helper stays "off" and the Wi-Fi triggers below never fire. Only the slower GPS backup keeps working. After any change, open the helper's Template options and check the preview says **On** while you are home on Wi-Fi.

Found 2026-11-08: the helper still read the old id `sensor.francisco_wi_fi_connection`, which no longer exists (no data for it since at least 2026-10-29, where Home Assistant's history starts; when it broke is not known). A YAML package, `nourish_wifi_presence.yaml`, also made a second copy of the sensor (`binary_sensor.francisco_em_wifi_de_casa_2`) that nothing read, which hid the problem; it was removed.

### Leave and arrive

**Leave home** (`francisco_sai_de_casa`) has **one trigger** (since 2026-11-13, at the owner's request): a template trigger tagged `wifi_and_gps` that wakes the rule when the Wi-Fi sensor is `off` **and** the person is not `home`, and that has held for 5 s. Before that it had three triggers (Wi-Fi off for 5 s, zone leave `zone.home`, person leaves `home`) plus a condition that checked the same thing. The two GPS triggers were the same signal twice.

**Leave conditions (changed 2026-11-13, at the owner's request).** The trigger itself is the agreement: Wi-Fi and GPS must both say you are away, and whichever comes second makes it true, so a real leave is announced when GPS catches up (not when the Wi-Fi drops). This stops the false leaves from a Wi-Fi dropout while GPS says home (19 of 20 dropouts between 31 Oct and 10 Nov) and from a GPS drift while the phone is still on the home Wi-Fi. The 5 s hold also filters a short Wi-Fi roam and a short GPS blip. Costs: a leave that GPS never sees is not announced, the Nourish webhooks below also fire later (and about 5 s later than before when GPS is the second signal), and an unavailable Wi-Fi sensor stops it. One condition remains: a 10-minute cooldown prevents a second leave notification right after the first. Live `automations.yaml` backups on the HA VM: `automations.yaml.bak-2026-11-13c` (before the Wi-Fi-and-GPS condition) and `automations.yaml.bak-2026-11-13d` (before the single template trigger); both take effect after an automations reload.

Actions: ntfy presence → n8n despensa check (`rest_command.nourish_despensa_check`, which adds pantry items that will run out before the next shop to the Grocy shopping list that Markety shows). The action `rest_command.nourish_event_leave_home` (`POST /event leave_home`, a leave counter that nothing in Nourish reads) was removed on 2026-11-13 at the owner's request; its rest_command is still defined in `nourish_smart_shopping.yaml`. Live backup before that: `automations.yaml.bak-2026-11-13e`.

**Arrive home** (`francisco_chega_a_casa`) triggers on any of:

- Person state `home` (no wait since 2026-11-10; it was 120 s)
- Wi‑Fi reconnect to home SSIDs (5 s wait since 2026-11-10; it was 45 s)

Action: ntfy presence only (no shopping alert).

**Arrive conditions.** The two triggers are tagged `gps` (person → `home`) and `wifi`. Condition 1 lets a run through if either of these is true: the GPS trigger woke it (`trigger.id == 'gps'`), or GPS does not say `home`. Otherwise it is treated as a Wi‑Fi flicker at home (GPS never saw you leave) and nothing is sent. Condition 2 is the 5‑minute cooldown. Changed 2026-11-13 at the owner's request: the GPS trigger's tag went from `person` to `gps`, the first part from `trigger.id != 'wifi'` to `trigger.id == 'gps'` (same result, since there are only two triggers), and the third part, "the leave rule ran in the last 8 hours (28800 s)", was dropped. That part only mattered when GPS stayed on `home` the whole time you were away (an arrival that GPS can't confirm is no longer announced), and it let a false "saiu de casa" open the door to false arrivals for 8 hours. The live `automations.yaml` was backed up on HA as `automations.yaml.bak-2026-11-13` (before the tag change) and `automations.yaml.bak-2026-11-13b` (before dropping part 3); the changes take effect after an automations reload.

**Waits (changed 2026-11-10, at the owner's request).** GPS arrival (person → `home`) does not wait. The Wi-Fi arrive trigger and the leave trigger (Wi-Fi and GPS agreeing, since 2026-11-13) wait 5 s (the Wi-Fi ones were 45 s). Why 5 s: in Home Assistant's history of the raw Wi-Fi sensor (31 Oct to 10 Nov) it showed `<not connected>` between two home networks 20 times, 19 of them while GPS said home. 8 lasted 5 s or less (roaming between the router, the 5 GHz band and the extender, which 5 s filters), 4 lasted between 5 and 45 s (about 20 s, which 5 s lets through: before 2026-11-13 they could send a false leave and then a false arrival; now a leave also needs GPS to say away), and 8 lasted from about 4 minutes to about 5 hours (real dropouts that no short wait fixes). A GPS blip into the home zone can fire a false arrival (limited by the 5-minute arrive cooldown). To change a wait, edit `"for": {"seconds": N}` on the trigger in `deploy-ha-smart-shopping.sh` and redeploy. The live `automations.yaml` was backed up on HA as `automations.yaml.bak-2026-11-10` (before any change) and `automations.yaml.bak-2026-11-10b` (waits removed, before the 5 s).

## Zones + Companion high accuracy

Live HA GPS zones (`.storage/zone`):

| Zone | Radius | Approx. distance |
|------|--------|------------------|
| `zone.home` | ~136 m | — |
| `zone.auchan` | ~135 m | ~2.3 km from home |

Nourish `zone-coords.json` / `supermarkets.json` on CT117 also list other Condeixa stores. Creating them as HA zones is automatic when CT117 has `HA_URL` + `HA_TOKEN` (see `docs/homelab-supermarket-zones.md`). Then select those zones in Companion high-accuracy.

Companion app → Background location → High accuracy:

1. Enable high accuracy mode
2. **Only when entering zone** → select **Home** and **Auchan**
3. **Trigger range** → **400–800 m** (keep under ~1000 m so expanded rings do not overlap)
4. Do **not** run an HA automation that forces high accuracy on for as long as you are away *without limits* (the removed `nourish_high_accuracy_gps` package did that: battery cost, and it fought the app's own rules). Since 2026-11-18 one package, `nourish_gps_battery.yaml`, decides it with limits: see the next paragraph. The app's ring rule above stays as the fallback for when HA can't be reached.

**GPS battery saver** (`ha-packages/nourish_gps_battery.yaml`, added 2026-11-18 at the owner's request; replaces the 2026-11-15 automation described after it). The owner's rule: off on any Wi-Fi, on when the Wi-Fi is lost, off when some kilometres from home, on again when back inside that radius. Why it was needed: the app's ring rule got stuck on at home. On 18 Nov at 09:00 a noisy 100 m fix made the app log `zone_entered zone.home_expanded` with no matching `zone_entered zone.home`, so high accuracy stayed on for 4 h 33 min on the home Wi-Fi (earlier days: 16, 4 and 2 minutes in total). Parts: (1) template sensor `binary_sensor.gps_preciso_desejado` ("wanted") is on when the phone's Wi-Fi sensor says `<not connected>` for 15 s and the phone is closer than 5 km to `zone.home` or to `zone.auchan` (a `zones` list in the template; Auchan added on 18 Nov at the owner's word as a zone of interest, so its 5 km reaches about 7.3 km from home on the far side; hysteresis: off only when beyond 5.0 km from all of them, on again below 4.5 km from any; the three supermarket zones are 2.3, 3.4 and 3.8 km from home, so already inside the home radius); Wi-Fi back for 10 s turns it off; there is no time cap at home (a 10-minute cap added the same day was removed at the owner's word, 18 Nov): if the Wi-Fi stays down while you are home, GPS stays on until it is back; if the Wi-Fi sensor or every distance is unknown it keeps its last answer. (2) automation `automation.gps_preciso_sem_wi_fi_e_perto_de_casa` sends `command_high_accuracy_mode` `force_on` / `force_off` through `notify.mobile_app_telemovel_francisco` whenever "wanted" and the phone's own `binary_sensor.telemovel_francisco_high_accuracy_mode` disagree. It checks when "wanted" changes, 30 s after the phone's mode changes (this is what undoes an app-side stuck state), every 10 minutes, and at HA start. Companion semantics (docs): `force_on` lasts until `force_off` or until the app's zone constraints go from active to inactive; `force_off` lasts until `force_on` or until they go from inactive to active. Template logic checked with 14 mocked cases in HA's own Jinja. Live check, 18 Nov 13:33: after the HA restart the sensor said off, the automation fired on it, sent `force_off`, and the phone's mode went off two seconds later after the stuck 4.5 hours. Change the radius or the zones: edit the `set` lines in the template and copy the file to the HA VM's `packages/` (a template change needs a core restart or "reload template entities"). Switch off: disable the automation in HA. Backups before the change: `automations.yaml.bak-2026-11-18`, `configuration.yaml.bak-2026-11-18` on the HA VM. Deployed by hand (only this package plus removing the old automation), not by the full deploy script: the live packages are older than this repo's copies (they lack the Markety arrival push), and the full script would also push those.

**Superseded by the above (kept for history):** the next paragraph describes the 2026-11-15 automation `francisco_gps_preciso_ao_sair`; the deploy script now removes it and it is no longer live.

**GPS preciso ao sair do Wi-Fi de casa** (`francisco_gps_preciso_ao_sair`, added 2026-11-15 at the owner's request, in `deploy-ha-smart-shopping.sh`). Why: at home the app gets a fix only about every 4 minutes, so after you drive off the app does not know it should switch on the approach ring; on 15 Nov the Wi-Fi dropped at 12:58 (weak signal at the extender's edge), the owner drove off around 13:07, and the first real fix came about 3.5 minutes later, 3.3 km away (the morning departure was also detected about 2 to 3.5 minutes late, exactly one slow-fix interval of 241 s after the last home fix). It triggers when the home Wi-Fi flag has been `off` for 15 s (30 s earlier on 15 Nov, shortened the same day at the owner's request) while the person is still `home`, then sends the Companion command `command_high_accuracy_mode` / `force_on` (`ttl: 0`, `priority: high`, so the push also wakes an idle phone) through `notify.mobile_app_telemovel_francisco` (the legacy service; the `notify.telemovel_francisco` entity cannot carry command data). It waits for the first of: the person leaves `home`, the Wi-Fi flag comes back `on`, or 10 minutes, then sends `force_off`. The 10-minute cap is the safety for a Wi-Fi that stays off while you are home (battery). Check it worked: the Trips page shows high accuracy turning on about 15 s after the Wi-Fi-gone event. Live backup before adding it: `automations.yaml.bak-2026-11-15`. Undo: disable the automation in HA, or restore that backup and reload automations.

At home, high accuracy should stay off (except for those minutes after the Wi-Fi drops). It turns on in the approach ring, then off again inside the zone. Geofence leave of `zone.home` is usually fast enough for a future garage-close “I can still see it” trigger; a leave now needs Wi-Fi and GPS to agree, so the Nourish leave-home event fires when the second of them catches up.

## Optional: full Proxmox VE integration

Ping sensors cover CT reachability. For CPU/RAM/disk and backup job status, add the official **Proxmox VE** integration in HA:

1. Proxmox → Datacenter → Permissions → API Tokens → create token for `ha@pve`
2. HA → Settings → Devices & services → Add integration → Proxmox VE
3. Host `192.168.1.3`, node `pve`, token auth, disable SSL verify (self-signed)

Then create automations on `binary_sensor.*_status` or backup sensors Proxmox exposes.

## Test

```bash
# Service health
curl -s http://192.168.1.27:8787/health
curl -s http://192.168.1.116:8090/health

# Metrics / shop interval
curl -s http://192.168.1.27:8787/metrics | jq .

# Manual n8n sync (after import)
curl -X POST http://192.168.1.24:5678/webhook/nourish-sync-shop-interval
```

In HA: **Developer Tools → States** → search `homelab_` or `nourish_suggested`.
