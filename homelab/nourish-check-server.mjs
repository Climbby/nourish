#!/usr/bin/env node
/**
 * LAN HTTP API for n8n / HA: despensa check, visit metrics, shopping list at store.
 */
import http from 'http'
import { spawn } from 'child_process'
import fs from 'fs'
import path from 'path'
import { buildSupermarketVisits, medianDaysBetweenVisits, realSupermarketVisits } from './supermarket-visits.mjs'
import { getFuelPricesCached, reportFuelPriceIssue } from './fuel-prices.mjs'
import { enrichVisitsWithTripDistance, roundTripToSupermarket } from './trip-distance.mjs'
import {
  appendStorePrices,
  inferPriceUnit,
  listLatestByProduct,
  loadStorePrices,
  newObservationId,
  productHistory,
  storeSummary,
} from './store-prices.mjs'
import { fetchZoneCoordsFromHa, getZoneCoord, loadZoneCoords, saveZoneCoords } from './zone-coords.mjs'
import { fetchHaAtHome, HA_PERSON_ENTITY } from './ha-presence.mjs'
import { applyAliasChanges, seedAliasesFromReceipts } from './receipt-aliases.mjs'
import {
  blockSupermarket,
  filterBlockedVisits,
  loadSupermarkets,
  removeTrackedSupermarket,
  shouldPromptForPlace,
  syncTrackedSupermarketsToHa,
  trackSupermarket,
  unblockSupermarket,
} from './supermarkets.mjs'

const PORT = 8787
const HOST = '0.0.0.0'
const EVENTS_FILE = process.env.NOURISH_EVENTS_FILE || '/opt/nourish/events.jsonl'
const DATA_DIR = process.env.NOURISH_DATA_DIR || '/opt/nourish/data'
const FUEL_CACHE_FILE = path.join(DATA_DIR, 'fuel-prices-cache.json')

function dataPath(name) {
  return path.join(DATA_DIR, name)
}

function readJsonFile(name, fallback) {
  const file = dataPath(name)
  if (!fs.existsSync(file)) return fallback
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return fallback
  }
}

function writeJsonFile(name, data) {
  fs.mkdirSync(DATA_DIR, { recursive: true })
  fs.writeFileSync(dataPath(name), JSON.stringify(data, null, 2))
}

function loadJsonList(name, key) {
  const raw = readJsonFile(name, {})
  const list = raw[key]
  return Array.isArray(list) ? list : []
}

function upsertJsonListItem(name, key, item, matchFn) {
  const list = loadJsonList(name, key)
  const idx = list.findIndex(matchFn)
  if (idx >= 0) list[idx] = item
  else list.push(item)
  writeJsonFile(name, { [key]: list })
  return list
}

/** Receipt-name → product pairings; the first time, built from the saved receipts. */
function loadReceiptAliases() {
  const saved = readJsonFile('receipt-aliases.json', null)
  if (saved && typeof saved.aliases === 'object' && saved.aliases !== null) return saved.aliases
  const seeded = seedAliasesFromReceipts(loadJsonList('visit-receipts.json', 'receipts'))
  writeJsonFile('receipt-aliases.json', { aliases: seeded })
  return seeded
}

function removeJsonListItem(name, key, matchFn) {
  const list = loadJsonList(name, key).filter((item) => !matchFn(item))
  writeJsonFile(name, { [key]: list })
  return list
}
const VISIT_RECEIPTS_FILE = process.env.NOURISH_VISIT_RECEIPTS_FILE || '/opt/nourish/visit-receipts.json'
const VISIT_CARS_FILE = process.env.NOURISH_VISIT_CARS_FILE || '/opt/nourish/visit-cars.json'

function loadJsonArray(file) {
  if (!fs.existsSync(file)) return []
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'))
    return Array.isArray(data) ? data : []
  } catch {
    return []
  }
}

function saveJsonArray(file, items) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(items, null, 2))
}

function upsertByKey(items, item, key) {
  const next = items.filter((x) => x[key] !== item[key])
  next.push(item)
  next.sort((a, b) => String(b[key]).localeCompare(String(a[key])))
  return next
}

function readBody(req) {
  return new Promise((resolve) => {
    let body = ''
    req.on('data', (c) => { body += c })
    req.on('end', () => resolve(body))
  })
}

function appendEvent(event) {
  const line =
    JSON.stringify({
      ...event,
      at: event.at ?? new Date().toISOString(),
    }) + '\n'
  fs.mkdirSync(path.dirname(EVENTS_FILE), { recursive: true })
  fs.appendFileSync(EVENTS_FILE, line)
}

function loadEvents(days = 30) {
  if (!fs.existsSync(EVENTS_FILE)) return []
  const cutoff = Date.now() - days * 86400000
  return fs
    .readFileSync(EVENTS_FILE, 'utf8')
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((l) => { try { return JSON.parse(l) } catch { return null } })
    .filter((e) => e && new Date(e.at).getTime() >= cutoff)
}

function configuredDaysUntilShop() {
  const n = parseFloat(process.env.DAYS_UNTIL_SHOP || process.env.NOURISH_DAYS_UNTIL_SHOP || '4')
  return Number.isFinite(n) && n > 0 ? n : 4
}

function clampShopInterval(days) {
  return Math.max(1, Math.min(21, Math.round(days * 10) / 10))
}

function computeMetrics(events) {
  const shopEvents = events.filter(
    (e) => e.type === 'supermarket_enter' || e.type === 'supermarket_leave'
  )
  const visits = buildSupermarketVisits(shopEvents)
  const realVisits = filterBlockedVisits(realSupermarketVisits(visits), loadSupermarkets().blocklist)
  const leaveHome = events.filter((e) => e.type === 'leave_home')
  const now = Date.now()
  const weekAgo = now - 7 * 86400000
  const monthAgo = now - 30 * 86400000
  const inWeek = (ms) => ms >= weekAgo
  const inMonth = (ms) => ms >= monthAgo
  const visitEnteredMs = (v) => new Date(v.entered_at).getTime()

  const avgDaysBetween = medianDaysBetweenVisits(realVisits)
  const fallback = configuredDaysUntilShop()
  const daysUntilShop =
    avgDaysBetween != null && avgDaysBetween > 0
      ? clampShopInterval(avgDaysBetween)
      : fallback

  return {
    days_until_shop: daysUntilShop,
    supermarket_visits_week: realVisits.filter((v) => inWeek(visitEnteredMs(v))).length,
    supermarket_visits_month: realVisits.filter((v) => inMonth(visitEnteredMs(v))).length,
    leave_home_week: leaveHome.filter((e) => inWeek(new Date(e.at).getTime())).length,
    leave_home_month: leaveHome.filter((e) => inMonth(new Date(e.at).getTime())).length,
    avg_days_between_shops: avgDaysBetween,
    suggested_days_until_shop: daysUntilShop,
  }
}

function runCheck(days) {
  return new Promise((resolve, reject) => {
    const args = days ? [String(days)] : []
    const proc = spawn('/opt/nourish/check.sh', args)
    let out = ''
    let err = ''
    proc.stdout.on('data', (d) => { out += d })
    proc.stderr.on('data', (d) => { err += d })
    proc.on('close', (code) => {
      if (code !== 0) reject(new Error(err || 'check failed'))
      else resolve(out)
    })
  })
}

function runScript(name, env = {}) {
  return new Promise((resolve, reject) => {
    const proc = spawn('node', [`/opt/nourish/${name}`], { env: { ...process.env, ...env } })
    let out = ''
    let err = ''
    proc.stdout.on('data', (d) => { out += d })
    proc.stderr.on('data', (d) => { err += d })
    proc.on('close', (code) => {
      if (code !== 0) reject(new Error(err || `${name} failed`))
      else resolve(out)
    })
  })
}

const server = http.createServer(async (req, res) => {
  const send = (code, obj) => {
    res.writeHead(code, { 'Content-Type': 'application/json' })
    res.end(typeof obj === 'string' ? obj : JSON.stringify(obj))
  }

  try {
    if (req.method === 'GET' && (req.url === '/health' || req.url === '/')) {
      return send(200, { ok: true, service: 'nourish-check' })
    }

    if (req.method === 'GET' && req.url === '/metrics') {
      const events = loadEvents(90)
      return send(200, computeMetrics(events))
    }

    if (req.method === 'GET' && (req.url === '/supermarket-visits' || req.url?.startsWith('/supermarket-visits?'))) {
      const url = new URL(req.url, 'http://localhost')
      const days = Math.min(365, Math.max(1, parseInt(url.searchParams.get('days') || '90', 10) || 90))
      const events = loadEvents(days).filter(
        (e) => e.type === 'supermarket_enter' || e.type === 'supermarket_leave'
      )
      const visits = filterBlockedVisits(
        realSupermarketVisits(buildSupermarketVisits(events)),
        loadSupermarkets().blocklist
      )
      const enriched = await enrichVisitsWithTripDistance(visits)
      return send(200, { visits: enriched, days })
    }

    if (req.method === 'GET' && req.url === '/supermarkets') {
      return send(200, loadSupermarkets())
    }

    if (req.method === 'POST' && req.url === '/supermarket-prompt') {
      const body = await readBody(req)
      const j = JSON.parse(body || '{}')
      const place = String(j.place || '').trim()
      if (!place) return send(400, { error: 'place required' })
      const data = loadSupermarkets()
      const check = shouldPromptForPlace(place, data.tracked, data.blocklist)
      return send(200, {
        prompt: check.prompt,
        reason: check.reason ?? null,
        place,
        place_key: check.place_key ?? null,
      })
    }

    if (req.method === 'POST' && req.url === '/supermarkets/respond') {
      const body = await readBody(req)
      const j = JSON.parse(body || '{}')
      const place = String(j.place || '').trim()
      const action = j.action
      if (!place) return send(400, { error: 'place required' })
      if (action === 'track') {
        const result = await trackSupermarket({
          place,
          latitude: j.latitude,
          longitude: j.longitude,
          zone_id: j.zone_id,
          radius: j.radius,
          create_ha_zone: j.create_ha_zone,
          register_visit: j.register_visit === true,
        })
        return send(200, result)
      }
      if (action === 'block') {
        return send(200, blockSupermarket(place, { zone_id: j.zone_id }))
      }
      return send(400, { error: 'action must be track or block' })
    }

    if (req.method === 'DELETE' && req.url === '/supermarkets/blocklist') {
      const body = await readBody(req)
      const j = JSON.parse(body || '{}')
      if (!j.place_key) return send(400, { error: 'place_key required' })
      return send(200, unblockSupermarket(j.place_key))
    }

    if (req.method === 'DELETE' && req.url === '/supermarkets/tracked') {
      const body = await readBody(req)
      const j = JSON.parse(body || '{}')
      if (!j.place_key) return send(400, { error: 'place_key required' })
      return send(200, removeTrackedSupermarket(j.place_key))
    }

    if (req.method === 'GET' && (req.url === '/trip-distance' || req.url?.startsWith('/trip-distance?'))) {
      const url = new URL(req.url, 'http://localhost')
      const zone = url.searchParams.get('zone') || undefined
      const trip = await roundTripToSupermarket(zone)
      if (trip == null) {
        return send(503, { error: 'Trip distance unavailable — configure zone-coords.json' })
      }
      return send(200, {
        zone: zone || loadZoneCoords().default_supermarket_zone,
        round_trip_km: trip.km,
        source: trip.source,
      })
    }

    if (req.method === 'GET' && req.url === '/home-coords') {
      const config = loadZoneCoords()
      const home = getZoneCoord(config, config.home_zone)
      if (!home) {
        return send(503, { error: 'Home coords unavailable — configure zone-coords.json' })
      }
      return send(200, {
        latitude: home.latitude,
        longitude: home.longitude,
        zone: config.home_zone,
      })
    }

    if (req.method === 'GET' && req.url === '/at-home') {
      const haUrl = process.env.HA_URL
      const haToken = process.env.HA_TOKEN
      if (!haUrl || !haToken) {
        return send(503, { error: 'HA_URL and HA_TOKEN required on server' })
      }
      const presence = await fetchHaAtHome(haUrl, haToken, HA_PERSON_ENTITY)
      return send(200, presence)
    }

    if (req.method === 'POST' && req.url === '/sync-zone-coords') {
      const haUrl = process.env.HA_URL
      const haToken = process.env.HA_TOKEN
      if (!haUrl || !haToken) {
        return send(503, { error: 'HA_URL and HA_TOKEN required on server' })
      }
      const zoneIds = (process.env.HA_ZONES || 'zone.home,zone.auchan')
        .split(',')
        .map((z) => z.trim())
        .filter(Boolean)
      const config = loadZoneCoords()
      const fetched = await fetchZoneCoordsFromHa(haUrl, haToken, zoneIds)
      config.zones = { ...config.zones, ...fetched }
      saveZoneCoords(config)
      return send(200, { ok: true, zones: fetched })
    }

    // Create/repair HA zones + enter/leave for every tracked supermarket with coords.
    if (req.method === 'POST' && req.url === '/supermarkets/ensure-ha-zones') {
      const result = await syncTrackedSupermarketsToHa()
      return send(result.ok ? 200 : 503, result)
    }

    if (req.method === 'GET' && req.url === '/cars') {
      return send(200, { cars: loadJsonList('cars.json', 'cars') })
    }

    if (req.method === 'PUT' && req.url === '/cars') {
      const body = await readBody(req)
      const j = JSON.parse(body || '{}')
      const cars = Array.isArray(j.cars) ? j.cars : []
      writeJsonFile('cars.json', { cars })
      return send(200, { ok: true, cars })
    }

    const DEFAULT_PROFILES = [
      { id: 'francisco', name: 'Francisco', color: '#2dd4bf' },
      { id: 'pai', name: 'Pai', color: '#f59e0b' },
    ]

    if (req.method === 'GET' && req.url === '/profiles') {
      let profiles = loadJsonList('profiles.json', 'profiles')
      if (profiles.length === 0) {
        writeJsonFile('profiles.json', { profiles: DEFAULT_PROFILES })
        profiles = DEFAULT_PROFILES
      }
      return send(200, { profiles })
    }

    if (req.method === 'PUT' && req.url === '/profiles') {
      const body = await readBody(req)
      const j = JSON.parse(body || '{}')
      const profiles = Array.isArray(j.profiles) ? j.profiles : []
      if (profiles.length === 0) return send(400, { error: 'profiles required' })
      for (const p of profiles) {
        if (!p?.id || !p?.name) return send(400, { error: 'each profile needs id and name' })
      }
      writeJsonFile('profiles.json', { profiles })
      return send(200, { ok: true, profiles })
    }

    if (req.method === 'GET' && req.url === '/visit-attributions') {
      return send(200, { attributions: loadJsonList('visit-attributions.json', 'attributions') })
    }

    if (req.method === 'POST' && req.url === '/visit-attributions') {
      const body = await readBody(req)
      const row = JSON.parse(body || '{}')
      if (!row.visit_entered_at || !row.owner_profile_id) {
        return send(400, { error: 'visit_entered_at and owner_profile_id required' })
      }
      const owners = Array.isArray(row.owner_profile_ids)
        ? [...new Set(row.owner_profile_ids.map((x) => String(x).trim()).filter(Boolean))]
        : [String(row.owner_profile_id)]
      if (owners.length === 0) {
        return send(400, { error: 'at least one owner required' })
      }
      const item = {
        visit_entered_at: String(row.visit_entered_at),
        owner_profile_id: owners[0],
        owner_profile_ids: owners,
        share_with_family: true,
      }
      const attributions = upsertJsonListItem(
        'visit-attributions.json',
        'attributions',
        item,
        (a) => a.visit_entered_at === item.visit_entered_at
      )
      return send(200, { ok: true, attributions })
    }

    if (req.method === 'DELETE' && req.url === '/visit-attributions') {
      const body = await readBody(req)
      const j = JSON.parse(body || '{}')
      if (!j.visit_entered_at) return send(400, { error: 'visit_entered_at required' })
      const attributions = removeJsonListItem(
        'visit-attributions.json',
        'attributions',
        (a) => a.visit_entered_at === j.visit_entered_at
      )
      return send(200, { ok: true, attributions })
    }

    if (req.method === 'GET' && req.url === '/visit-cars') {
      return send(200, { links: loadJsonList('visit-cars.json', 'links') })
    }

    if (req.method === 'POST' && req.url === '/visit-cars') {
      const body = await readBody(req)
      const link = JSON.parse(body || '{}')
      if (!link.visit_entered_at || !link.car_id) {
        return send(400, { error: 'visit_entered_at and car_id required' })
      }
      const links = upsertJsonListItem(
        'visit-cars.json',
        'links',
        link,
        (l) => l.visit_entered_at === link.visit_entered_at
      )
      return send(200, { ok: true, links })
    }

    if (req.method === 'DELETE' && req.url === '/visit-cars') {
      const body = await readBody(req)
      const j = JSON.parse(body || '{}')
      if (!j.visit_entered_at) return send(400, { error: 'visit_entered_at required' })
      const links = removeJsonListItem(
        'visit-cars.json',
        'links',
        (l) => l.visit_entered_at === j.visit_entered_at
      )
      return send(200, { ok: true, links })
    }

    if (req.method === 'GET' && req.url === '/visit-receipts') {
      return send(200, { receipts: loadJsonList('visit-receipts.json', 'receipts') })
    }

    if (req.method === 'POST' && req.url === '/visit-receipts') {
      const body = await readBody(req)
      const receipt = JSON.parse(body || '{}')
      if (!receipt.visit_entered_at) {
        return send(400, { error: 'visit_entered_at required' })
      }
      const receipts = upsertJsonListItem(
        'visit-receipts.json',
        'receipts',
        receipt,
        (r) => r.visit_entered_at === receipt.visit_entered_at
      )
      return send(200, { ok: true, receipts })
    }

    if (req.method === 'GET' && req.url === '/receipt-aliases') {
      return send(200, { aliases: loadReceiptAliases() })
    }

    if (req.method === 'POST' && req.url === '/receipt-aliases') {
      const body = await readBody(req)
      const j = JSON.parse(body || '{}')
      const aliases = applyAliasChanges(loadReceiptAliases(), j.aliases)
      writeJsonFile('receipt-aliases.json', { aliases })
      return send(200, { ok: true, aliases })
    }

    if (req.method === 'GET' && req.url === '/visit-overrides') {
      return send(200, { overrides: loadJsonList('visit-overrides.json', 'overrides') })
    }

    if (req.method === 'POST' && req.url === '/visit-overrides') {
      const body = await readBody(req)
      const override = JSON.parse(body || '{}')
      if (!override.visit_entered_at || !['closed', 'dismissed'].includes(override.action)) {
        return send(400, { error: 'visit_entered_at and action (closed|dismissed) required' })
      }
      const overrides = upsertJsonListItem(
        'visit-overrides.json',
        'overrides',
        {
          visit_entered_at: override.visit_entered_at,
          action: override.action,
          left_at: override.left_at ?? null,
          updated_at: override.updated_at || new Date().toISOString(),
        },
        (o) => o.visit_entered_at === override.visit_entered_at
      )
      return send(200, { ok: true, overrides })
    }

    if (req.method === 'GET' && req.url === '/fuel-prices') {
      const prices = await getFuelPricesCached(
        (p) => (fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null),
        (p, data) => {
          fs.mkdirSync(path.dirname(p), { recursive: true })
          fs.writeFileSync(p, data)
        },
        FUEL_CACHE_FILE
      )
      return send(200, prices)
    }

    if (req.method === 'POST' && req.url === '/fuel-prices/report') {
      const body = await readBody(req)
      const j = JSON.parse(body || '{}')
      const fuel = String(j.fuel || '').toLowerCase()
      if (!['diesel', 'gasoline', 'gpl'].includes(fuel)) {
        return send(400, { error: 'fuel must be diesel, gasoline, or gpl' })
      }
      const reportsFile = path.join(DATA_DIR, 'fuel-price-reports.jsonl')
      const result = await reportFuelPriceIssue(
        { fuel, note: j.note, prices_snapshot: j.prices_snapshot ?? null },
        {
          reportsPath: reportsFile,
          appendFile: (p, data) => {
            fs.mkdirSync(path.dirname(p), { recursive: true })
            fs.appendFileSync(p, data)
          },
          notify: async (row) => {
            const topic = process.env.NTFY_TOPIC
            const base = (process.env.NTFY_URL || 'https://ntfy.sh').replace(/\/$/, '')
            if (!topic) return
            try {
              await fetch(`${base}/${topic}`, {
                method: 'POST',
                headers: {
                  Title: 'Nourish · preço combustível',
                  Priority: 'default',
                  Tags: 'fuel,warning',
                },
                body: `Preço em falta/errado: ${row.fuel}${row.note ? ` — ${row.note}` : ''}`,
              })
            } catch {
              /* optional */
            }
          },
        }
      )
      return send(200, result)
    }

    if (req.method === 'POST' && req.url === '/event') {
      const body = await readBody(req)
      const j = JSON.parse(body || '{}')
      if (!['supermarket_enter', 'supermarket_leave', 'leave_home'].includes(j.type)) {
        return send(400, {
          error: 'type must be supermarket_enter, supermarket_leave, or leave_home',
        })
      }
      const event = { type: j.type, at: j.at }
      if (j.type === 'supermarket_enter' && j.zone) event.zone = String(j.zone)
      appendEvent(event)
      return send(200, { ok: true })
    }

    if (req.method === 'POST' && req.url === '/check') {
      const body = await readBody(req)
      let days = ''
      try {
        const j = JSON.parse(body || '{}')
        days = String(j.days_until_shop ?? j.days ?? '')
      } catch { /* empty */ }
      const out = await runCheck(days)
      return send(200, out)
    }

    if (req.method === 'POST' && req.url === '/at-supermarket') {
      const out = await runScript('shopping-list-summary.mjs')
      return send(200, out)
    }

    if (req.method === 'GET' && req.url === '/visit-receipts') {
      return send(200, { receipts: loadJsonArray(VISIT_RECEIPTS_FILE) })
    }

    if (req.method === 'POST' && req.url === '/visit-receipts') {
      const body = await readBody(req)
      const j = JSON.parse(body || '{}')
      if (!j.visit_entered_at) return send(400, { error: 'visit_entered_at required' })
      const receipts = upsertByKey(loadJsonArray(VISIT_RECEIPTS_FILE), j, 'visit_entered_at')
      saveJsonArray(VISIT_RECEIPTS_FILE, receipts)
      return send(200, { ok: true })
    }

    if (req.method === 'GET' && req.url === '/visit-cars') {
      return send(200, { links: loadJsonArray(VISIT_CARS_FILE) })
    }

    if (req.method === 'POST' && req.url === '/visit-cars') {
      const body = await readBody(req)
      const j = JSON.parse(body || '{}')
      if (!j.visit_entered_at || !j.car_id) return send(400, { error: 'visit_entered_at and car_id required' })
      const links = upsertByKey(loadJsonArray(VISIT_CARS_FILE), j, 'visit_entered_at')
      saveJsonArray(VISIT_CARS_FILE, links)
      return send(200, { ok: true })
    }

    if (req.method === 'DELETE' && req.url === '/visit-cars') {
      const body = await readBody(req)
      const j = JSON.parse(body || '{}')
      if (!j.visit_entered_at) return send(400, { error: 'visit_entered_at required' })
      const links = loadJsonArray(VISIT_CARS_FILE).filter((x) => x.visit_entered_at !== j.visit_entered_at)
      saveJsonArray(VISIT_CARS_FILE, links)
      return send(200, { ok: true })
    }

    if (req.method === 'POST' && req.url === '/store-prices') {
      const body = await readBody(req)
      const j = JSON.parse(body || '{}')
      const items = Array.isArray(j.items) ? j.items : Array.isArray(j) ? j : null
      if (!items || items.length === 0) return send(400, { error: 'items required' })
      const observedAt = j.observed_at || new Date().toISOString()
      const storeId = String(j.store_id || 'unknown')
      const storeLabel = String(j.store_label || storeId)
      const source = j.source === 'manual' ? 'manual' : 'receipt'
      const rows = items
        .map((it) => {
          const unitPrice = Number(it.unit_price ?? it.price)
          const productName = String(it.product_name || it.name || '').trim()
          if (!productName || !Number.isFinite(unitPrice) || unitPrice < 0) return null
          return {
            id: newObservationId(),
            store_id: storeId,
            store_label: storeLabel,
            product_name: productName,
            product_id: typeof it.product_id === 'number' ? it.product_id : null,
            unit_price: Math.round(unitPrice * 100) / 100,
            qty: Number.isFinite(Number(it.qty)) ? Number(it.qty) : null,
            unit: it.unit === 'kg' || it.unit === 'un' ? it.unit : inferPriceUnit(it.qty),
            observed_at: String(it.observed_at || observedAt),
            source,
          }
        })
        .filter(Boolean)
      if (rows.length === 0) return send(400, { error: 'no valid items' })
      return send(200, appendStorePrices(rows))
    }

    if (req.method === 'GET' && (req.url === '/store-prices' || req.url?.startsWith('/store-prices?'))) {
      const url = new URL(req.url, 'http://localhost')
      const all = loadStorePrices()
      const storeId = url.searchParams.get('store_id') || undefined
      const q = url.searchParams.get('q') || undefined
      const limit = Number(url.searchParams.get('limit') || 200)
      return send(200, {
        items: listLatestByProduct(all, { store_id: storeId, q, limit }),
        stores: storeSummary(all),
        total_observations: all.length,
      })
    }

    if (req.method === 'GET' && req.url?.startsWith('/store-prices/history')) {
      const url = new URL(req.url, 'http://localhost')
      const productIdRaw = url.searchParams.get('product_id')
      const productId = productIdRaw != null ? Number(productIdRaw) : undefined
      const productName = url.searchParams.get('product_name') || undefined
      const storeId = url.searchParams.get('store_id') || undefined
      if (productId == null && !productName) {
        return send(400, { error: 'product_id or product_name required' })
      }
      const all = loadStorePrices()
      return send(200, {
        items: productHistory(all, {
          product_id: Number.isFinite(productId) ? productId : undefined,
          product_name: productName,
          store_id: storeId,
        }),
      })
    }

    send(404, { error: 'Not found' })
  } catch (e) {
    send(500, { error: e.message })
  }
})

server.listen(PORT, HOST, () => {
  console.log(`nourish check server on ${HOST}:${PORT}`)
  if (process.env.HA_URL && process.env.HA_TOKEN && process.env.NOURISH_ENSURE_HA_ZONES_ON_START !== '0') {
    syncTrackedSupermarketsToHa()
      .then((r) => console.log('ensure-ha-zones', JSON.stringify(r)))
      .catch((e) => console.warn('ensure-ha-zones failed', e.message))
  } else if (!process.env.HA_URL || !process.env.HA_TOKEN) {
    console.warn('HA_URL/HA_TOKEN unset — tracked supermarkets will not auto-create HA zones')
  }
})
