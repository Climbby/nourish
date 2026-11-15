import { requestVisionJson } from '../../api/ai'
import type { ReceiptLine, ReceiptStore } from './types'

export interface VisionReceipt {
  store: ReceiptStore | 'other' | null
  /** Local wall-clock timestamp from the receipt, "YYYY-MM-DDTHH:mm" (no tz). */
  purchasedAt: string | null
  /** Date part of purchasedAt, "YYYY-MM-DD" (kept for the stock purchase date). */
  purchasedDate: string | null
  total: number | null
  lines: ReceiptLine[]
  /** Clockwise degrees the model says the photo must be turned to read upright (0, 90, 180, 270). */
  rotation: 0 | 90 | 180 | 270
  /** The answer was cut off: the lines up to that point were kept, the rest are missing. */
  truncated: boolean
}

const SYSTEM_PROMPT = `És um leitor de talões de supermercado português (Continente, Auchan, etc.). Recebes a foto de um talão (texto fino, desbotado ou inclinado). Extrai APENAS as linhas de produtos comprados.

Ignora: cabeçalho, NIF, morada, IVA/impostos, subtotais e totais, troco, QR code, ATCUD, cartão/pontos de fidelização e rodapé.

Regras de leitura (muito importantes):
- Em Continente/Auchan, pesos e volumes acabam muitas vezes em G, KG, L, ML (ex.: "185G", "1L", "4X125G"). Se o último dígito parecer um "6" mas o contexto for peso/volume, prefere "G"/"KG"/"L"/"ML" — NÃO inventes dígitos extra (ex.: "185G" ≠ "1856").
- Linhas a peso no Continente aparecem como "0.480 * 2.25" (ou com vírgula): o primeiro número é o peso em kg (qty), o segundo é o preço por kg (unitPrice), e o total da linha é peso × €/kg (lineTotal). NÃO uses o peso como se fosse uma quantidade de unidades sem preço/kg.
- Para produtos embalados (qty inteira 1, 2, …), unitPrice é o preço de uma unidade e lineTotal = qty × unitPrice.
- Nome: como impresso, sem códigos internos de loja. Copia as letras que vês; se uma palavra estiver ilegível, escreve só o que consegues ler em vez de inventar.
- NÃO saltes produtos: inclui TODAS as linhas de produtos, do primeiro ao último, mesmo que o talão seja comprido.
- Se o talão estiver inclinado, o preço de um produto está na MESMA linha impressa que o nome, seguindo a inclinação do texto (não na linha que fica mais perto na vertical).

Orientação: a foto pode estar rodada. Lê o talão na mesma e indica em "rotation" quantos graus, no sentido horário, a imagem tem de ser rodada para o texto ficar direito e legível da esquerda para a direita: 0, 90, 180 ou 270 (0 se já estiver direita).

Devolve também a loja, a data E HORA da compra (campo "Data Emissão", formato "YYYY-MM-DD HH:MM") e o total do talão.

Devolve APENAS JSON válido, compacto (sem indentação, um produto por linha), sem texto à volta, com "lines" no fim:
{ "rotation": 0|90|180|270, "store": "auchan|continente|other|null", "purchasedAt": "YYYY-MM-DD HH:MM|null", "total": number|null, "lines": [ { "name": string, "qty": number, "unitPrice": number, "lineTotal": number } ] }`


const MAX_EDGE = 2000

/** Parse "1,09" / "1.09" / "1,09 EUR" → 1.09; numbers pass through. */
export function parseNum(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  if (typeof v === 'string') {
    const cleaned = v.replace(/\s/g, '').replace(',', '.').replace(/[^0-9.+-]/g, '')
    const n = parseFloat(cleaned)
    return Number.isFinite(n) ? n : null
  }
  return null
}

function normalizeDate(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const iso = v.trim().match(/(\d{4})-(\d{2})-(\d{2})/)
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`
  // dd/mm/yyyy or dd-mm-yyyy
  const dmy = v.trim().match(/(\d{2})[/-](\d{2})[/-](\d{4})/)
  if (dmy) return `${dmy[3]}-${dmy[2]}-${dmy[1]}`
  return null
}

/** "2026-06-23 10:39" / "23/06/2026 10:39" → "2026-06-23T10:39"; date-only → null. */
export function normalizeDateTime(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const date = normalizeDate(v)
  if (!date) return null
  const time = v.match(/(\d{1,2}):(\d{2})/)
  if (!time) return null
  return `${date}T${time[1].padStart(2, '0')}:${time[2]}`
}

function normalizeStore(v: unknown): VisionReceipt['store'] {
  if (typeof v !== 'string') return null
  const s = v.toLowerCase()
  if (s.includes('auchan')) return 'auchan'
  if (s.includes('continente')) return 'continente'
  if (s === 'other') return 'other'
  return null
}

/** Validate + coerce the model's raw JSON into a VisionReceipt. Pure (no DOM). */
export function normalizeVisionReceipt(raw: unknown): VisionReceipt {
  const obj = (raw ?? {}) as Record<string, unknown>
  const linesRaw = Array.isArray(obj.lines) ? obj.lines : []
  const seen = new Set<string>()
  const lines: ReceiptLine[] = []

  for (const item of linesRaw) {
    const l = (item ?? {}) as Record<string, unknown>
    const name = String(l.name ?? '').trim()
    const lineTotal = parseNum(l.lineTotal)
    if (!name || lineTotal === null || lineTotal <= 0) continue

    const qtyParsed = parseNum(l.qty)
    let qty = qtyParsed && qtyParsed > 0 ? qtyParsed : 1
    const unitParsed = parseNum(l.unitPrice)
    let unitPrice = unitParsed && unitParsed > 0 ? unitParsed : lineTotal / qty

    // Weight lines misread as "unitPrice = lineTotal" (e.g. 0.480 kg × 2.25 → total 1.08
    // but model sets unitPrice=1.08). Recover €/kg from total/qty.
    if (qty > 0 && qty < 1 && Math.abs(unitPrice - lineTotal) < 0.02) {
      unitPrice = lineTotal / qty
    }
    // If qty×unit ≈ total within 3 cents, trust that; else prefer deriving unit from total.
    const product = qty * unitPrice
    if (qty > 0 && Math.abs(product - lineTotal) > 0.05 && Math.abs(product - lineTotal) > lineTotal * 0.08) {
      unitPrice = lineTotal / qty
    }

    const key = `${name.toLowerCase()}|${lineTotal.toFixed(2)}`
    if (seen.has(key)) continue
    seen.add(key)

    lines.push({ raw: name, name, qty, unitPrice, lineTotal })
  }

  const purchasedAt = normalizeDateTime(obj.purchasedAt)
  return {
    store: normalizeStore(obj.store),
    purchasedAt,
    purchasedDate: purchasedAt?.slice(0, 10) ?? normalizeDate(obj.purchasedAt ?? obj.purchasedDate),
    total: parseNum(obj.total),
    lines,
    rotation: normalizeRotation(obj.rotation),
    truncated: obj.truncated === true,
  }
}

/** Anything that is not a quarter turn counts as "no rotation reported". */
export function normalizeRotation(v: unknown): VisionReceipt['rotation'] {
  const n = parseNum(v)
  if (n === null) return 0
  const d = ((Math.round(n / 90) * 90) % 360 + 360) % 360
  return d === 90 || d === 180 || d === 270 ? d : 0
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(new Error('Falha ao ler a imagem'))
    reader.readAsDataURL(file)
  })
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('Falha ao processar a imagem'))
    img.src = src
  })
}

/** Downscale to ~MAX_EDGE long edge to keep thin text legible but bound cost/latency. */
export async function downscaleImage(file: File, maxEdge = MAX_EDGE): Promise<string> {
  const dataUrl = await fileToDataUrl(file)
  try {
    const img = await loadImage(dataUrl)
    const longest = Math.max(img.width, img.height)
    if (longest <= maxEdge) return dataUrl
    const scale = maxEdge / longest
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(img.width * scale)
    canvas.height = Math.round(img.height * scale)
    const ctx = canvas.getContext('2d')
    if (!ctx) return dataUrl
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/jpeg', 0.9)
  } catch {
    return dataUrl
  }
}

/** Read a photo that was already downscaled (see downscaleImage). */
export async function extractReceiptVisionFromDataUrl(
  imageDataUrl: string,
  signal?: AbortSignal
): Promise<VisionReceipt> {
  const raw = await requestVisionJson(SYSTEM_PROMPT, 'Lê este talão.', imageDataUrl, undefined, undefined, signal)
  return normalizeVisionReceipt(raw)
}

export async function extractReceiptVision(file: File, signal?: AbortSignal): Promise<VisionReceipt> {
  return extractReceiptVisionFromDataUrl(await downscaleImage(file), signal)
}
