#!/usr/bin/env bash
# Deploy Nourish + homelab monitoring packages to Home Assistant OS (VM 106).
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
PVE_HOST="${PVE_HOST:-root@192.168.1.3}"
SSH_KEY="${SSH_KEY:-$HOME/.ssh/pve_ed25519}"
HA_VMID="${HA_VMID:-106}"
HA_TOKEN="${HA_TOKEN:?Set HA_TOKEN (long-lived access token)}"

export SSH_KEY PVE_HOST HA_VMID HA_TOKEN ROOT

python3 <<'PY'
import json, subprocess, os, sys

SSH = os.environ["SSH_KEY"]
PVE = os.environ["PVE_HOST"]
VMID = os.environ["HA_VMID"]
ROOT = os.environ["ROOT"]

PKG_DIR = os.path.join(ROOT, "homelab/ha-packages")
PACKAGE_FILES = sorted(
    f for f in os.listdir(PKG_DIR) if f.endswith(".yaml") and not f.endswith(".example.yaml")
)


def guest(cmd: str, stdin: str | None = None) -> str:
    r = subprocess.run(
        ["ssh", "-i", SSH, "-o", "StrictHostKeyChecking=no", PVE, f"qm guest exec {VMID} -- {cmd}"],
        input=stdin,
        capture_output=True,
        text=True,
        check=True,
    )
    data = json.loads(r.stdout)
    if data.get("exitcode", 0) != 0:
        raise SystemExit(data.get("err-data") or data)
    out = data.get("out-data") or ""
    # `qm guest exec` returns the guest's UTF-8 bytes as latin-1 characters ("—" arrives as "â\x80\x94").
    # Undo that, or any file read here and written back (automations.yaml) comes out double-encoded.
    try:
        return out.encode("latin-1").decode("utf-8")
    except UnicodeError:
        return out


def guest_write(path: str, content: str) -> None:
    import base64

    # Atomic write: stream the chunks into a temp file, then `mv` into place only
    # once the whole file is written. With the old `rm {path}` + chunked-append
    # pattern, a slow/interrupted deploy could leave the live file missing or
    # half-written (a timed-out run once deleted automations.yaml this way).
    tmp = f"{path}.deploy-tmp"
    guest(f"rm -f {tmp}")
    raw = content.encode()
    chunk_size = 480
    for i in range(0, len(raw), chunk_size):
        chunk_b64 = base64.b64encode(raw[i : i + chunk_size]).decode()
        r = subprocess.run(
            [
                "ssh",
                "-i",
                SSH,
                "-o",
                "StrictHostKeyChecking=no",
                PVE,
                f"qm guest exec {VMID} -- sh -c \"echo {chunk_b64} | base64 -d >> {tmp}\"",
            ],
            capture_output=True,
            text=True,
        )
        if r.returncode != 0:
            raise SystemExit(f"guest_write chunk failed for {path}: {r.stderr or r.stdout}")
    guest(f"mv -f {tmp} {path}")


guest("mkdir -p /mnt/data/supervisor/homeassistant/packages")
for pkg_name in PACKAGE_FILES:
    with open(os.path.join(PKG_DIR, pkg_name)) as f:
        content = f.read()
    guest_write(f"/mnt/data/supervisor/homeassistant/packages/{pkg_name}", content)
    print(f"deployed package {pkg_name} ({len(content)} bytes)")

# Remove legacy duplicate package names
for legacy in (
    "nourish-smart-shopping.yaml",
    "nourish-supermarket-metrics.yaml",
    "nourish_supermarket_metrics.yaml",
    # Companion app owns high-accuracy now (zone + trigger range); do not force_on/off.
    "nourish_high_accuracy_gps.yaml",
    # The home Wi-Fi sensor is the UI helper binary_sensor.francisco_em_wifi_de_casa
    # (Settings > Devices & services > Helpers); the presence automations below read THAT one.
    # This package only made a redundant "_2" copy that nothing used, so it was removed
    # (2026-11-08). Do not re-add it.
    "nourish_wifi_presence.yaml",
):
    guest(f"rm -f /mnt/data/supervisor/homeassistant/packages/{legacy}")

cfg = guest("cat /mnt/data/supervisor/homeassistant/configuration.yaml")
if "include_dir_named packages" not in cfg:
    cfg = cfg.rstrip() + "\n\nhomeassistant:\n  packages: !include_dir_named packages\n"
if "nourish_despensa_check" not in cfg:
    block = """  nourish_despensa_check:
    url: "http://192.168.1.24:5678/webhook/nourish-leave-home"
    method: POST
    content_type: "application/json"
    payload: '{"days_until_shop": {{ states("input_number.nourish_days_until_shop") | float(default=4) }}}'
    timeout: 120
"""
    if "  ntfy_laundry:" in cfg:
        cfg = cfg.replace("  ntfy_laundry:", block + "  ntfy_laundry:")
    else:
        cfg = cfg.rstrip() + "\nrest_command:\n" + block
if "input_number:" not in cfg:
    cfg = cfg.rstrip() + """
input_number:
  nourish_days_until_shop:
    name: Dias ate ao supermercado
    min: 1
    max: 21
    step: 0.5
    unit_of_measurement: days
    icon: mdi:cart-outline
    initial: 4
"""
guest_write("/mnt/data/supervisor/homeassistant/configuration.yaml", cfg)

import yaml

autos = yaml.safe_load(guest("cat /mnt/data/supervisor/homeassistant/automations.yaml")) or []

leave_home_triggers = [
    # ONE trigger (2026-11-13, owner's request): wake the rule the moment Wi-Fi AND GPS both
    # say you are away (Wi-Fi sensor off, person not home) and that has held for 5 s. It
    # replaced three triggers (Wi-Fi off, zone leave, person leaves home) plus a condition
    # that checked the same thing: the two GPS triggers were the same signal twice. Whichever
    # of Wi-Fi and GPS comes second makes the sentence true (usually GPS, which lags when you
    # walk out). The 5 s wait (it was 5 s on the old Wi-Fi trigger, set 2026-11-10; before
    # that 45 s) filters the 1-3 s `<not connected>` blip the Wi-Fi sensor emits while roaming
    # between home APs/bands (router / 5GHz / extender), and a short GPS blip out of the zone.
    # Stops the false leaves from a Wi-Fi dropout while GPS says home (19 of 20 dropouts
    # between 31 Oct and 10 Nov) and from a GPS drift while the phone is still on the home
    # Wi-Fi. Cost: a real leave is announced when GPS catches up, not when the Wi-Fi drops
    # (and about 5 s later than before when GPS is the second signal), a leave that GPS never
    # sees is not announced, and an unavailable Wi-Fi sensor stops it.
    {
        "trigger": "template",
        "value_template": (
            "{{ is_state('binary_sensor.francisco_em_wifi_de_casa', 'off') "
            "and not is_state('person.francisco_fernandes', 'home') }}"
        ),
        "for": {"seconds": 5},
        "id": "wifi_and_gps",
    },
]
leave_home_conditions = [
    # Suppress a second leave notification (e.g. a later wobble) right after the first one ran.
    {
        "condition": "template",
        "value_template": (
            "{% set last = state_attr('automation.francisco_sai_de_casa', 'last_triggered') %}"
            "{{ last is none or (as_timestamp(now()) - as_timestamp(last)) > 600 }}"
        ),
    },
]
leave_home_actions = [
    {
        "action": "notify.send_message",
        "target": {"entity_id": "notify.presence"},
        "data": {
            "title": "{{ state_attr('person.francisco_fernandes', 'friendly_name') | default('Francisco') }} saiu de casa",
            "message": "{{ state_attr('person.francisco_fernandes', 'friendly_name') | default('Francisco') }} saiu de casa",
        },
    },
    # `rest_command.nourish_event_leave_home` (POST /event leave_home, a leave counter that
    # nothing in Nourish reads) was removed from here on 2026-11-13 at the owner's request.
    # Its rest_command is still defined in ha-packages/nourish_smart_shopping.yaml.
    {"action": "rest_command.nourish_despensa_check"},
]

arrive_home_triggers = [
    # GPS path: fires the moment person -> home, with NO wait. The old 120 s debounce was
    # removed on 2026-11-10 at the owner's request (he wants arrival to be instant, e.g.
    # for a garage door). Cost: a drift/geofence blip into zone.home (like the 18 s
    # 12:52 phantom) can now fire a false "chegou a casa"; the 5-minute cooldown in the
    # conditions below limits that to one per 5 minutes.
    # The zone-enter trigger was removed earlier: it is the same transition as person->home.
    {"trigger": "state", "entity_id": "person.francisco_fernandes", "to": "home", "id": "gps"},
    # Waits only 5 s (set 2026-11-10 at the owner's request; it was 45 s) so the 1-3 s
    # `<not connected>` blip the Wi-Fi sensor emits while roaming between home APs/bands
    # (router / 5GHz / extender) does not count as arriving. `id: wifi` lets the condition
    # below ignore it while GPS already says the person is home.
    {"trigger": "state", "entity_id": "binary_sensor.francisco_em_wifi_de_casa", "from": "off", "to": "on", "for": {"seconds": 5}, "id": "wifi"},
]
# Only fire on a genuine arrival: the Wi-Fi trigger is ignored if the person is
# already 'home' (GPS never saw you leave, so a Wi-Fi return is just a flicker at home
# or the same arrival GPS already announced). The GPS trigger (id: gps) always passes.
# Changed 2026-11-13 at the owner's request: `trigger.id != 'wifi'` became
# `trigger.id == 'gps'` (same result, there are only these two triggers), and the third
# part, "the leave rule ran in the last 8 hours (28800 s)", was dropped. It only helped
# when GPS stayed on 'home' the whole time you were away (the owner doesn't care about
# those), and it let a false "saiu de casa" open the door to false arrivals for 8 h.
arrive_home_conditions = [
    {
        "condition": "template",
        "value_template": (
            "{{ trigger.id == 'gps' "
            "or not is_state('person.francisco_fernandes', 'home') }}"
        ),
    },
    # Cooldown: collapse the two arrival paths (person/geofence + Wi-Fi reconnect) into a
    # single notification. A genuine arrival trips both within ~2-3 min; whichever fires
    # first announces, the second is suppressed because we announced <5 min ago.
    {
        "condition": "template",
        "value_template": (
            "{% set last = state_attr('automation.francisco_chega_a_casa', 'last_triggered') %}"
            "{{ last is none or (as_timestamp(now()) - as_timestamp(last)) > 300 }}"
        ),
    },
]
arrive_home_actions = [
    {
        "action": "notify.send_message",
        "target": {"entity_id": "notify.presence"},
        "data": {
            "title": "{{ state_attr('person.francisco_fernandes', 'friendly_name') | default('Francisco') }} chegou a casa",
            "message": "{{ state_attr('person.francisco_fernandes', 'friendly_name') | default('Francisco') }} chegou a casa",
        },
    },
]


def patch_automation(autos, automation_id, triggers, actions, conditions=None):
    for a in autos:
        if a.get("id") != automation_id:
            continue
        new_style = "triggers" in a or any("trigger" in k for k in a)
        if new_style:
            a["triggers"] = triggers
            a["conditions"] = conditions or []
            a["actions"] = actions
        else:
            a["trigger"] = triggers
            a["condition"] = conditions or []
            a["action"] = actions
        a["mode"] = "single"
        a["description"] = a.get("description") or automation_id
        return True
    return False


if not patch_automation(autos, "francisco_sai_de_casa", leave_home_triggers, leave_home_actions, leave_home_conditions):
    sys.exit("automation francisco_sai_de_casa not found")
if not patch_automation(autos, "francisco_chega_a_casa", arrive_home_triggers, arrive_home_actions, arrive_home_conditions):
    sys.exit("automation francisco_chega_a_casa not found")


# The narrow automation "GPS preciso ao sair do Wi-Fi de casa" (francisco_gps_preciso_ao_sair, added
# 2026-11-15) is replaced by ha-packages/nourish_gps_battery.yaml (2026-11-18, owner's request: high
# accuracy only with no Wi-Fi and within 5 km of home). Remove the old one here, or the two would fight
# over force_on / force_off.
autos = [a for a in autos if a.get("id") != "francisco_gps_preciso_ao_sair"]

guest_write("/mnt/data/supervisor/homeassistant/automations.yaml", yaml.dump(autos, allow_unicode=True, sort_keys=False))
print("HA config written")
PY

# reload_all picks up package/automation YAML without a full restart: it runs a
# config check first (aborts safely on error) and returns a real success/failure,
# unlike homeassistant/restart, which drops the HTTP connection mid-restart and
# false-negatives even when it worked.
# NOTE: the first time the `packages:` include is added to configuration.yaml a
# one-time full restart is still needed; subsequent deploys reload cleanly.
HA_API="${HA_API:-http://192.168.1.61:8123}"
if curl -sf -X POST "$HA_API/api/services/homeassistant/reload_all" \
    -H "Authorization: Bearer $HA_TOKEN" -H "Content-Type: application/json" -d '{}' >/dev/null; then
  echo "HA config reloaded — packages + automations are live now."
else
  echo "WARN: reload_all failed — check HA_TOKEN/connectivity, or reload manually:"
  echo "      Developer Tools → YAML → All YAML configuration."
fi

echo ""
echo "Deployed packages:"
echo "  homelab_health, homelab_alerts, homelab_nourish_metrics, homelab_proxmox"
echo "  nourish_smart_shopping, nourish_supermarket_discovery, nourish_gps_battery"
echo ""
echo "Next: import homelab/n8n/nourish-sync-shop-interval-import.json into n8n (CT114)."
echo "Restart guessit-bot on CT120 after deploying bot health endpoint (:8090/health)."
