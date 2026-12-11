import { stepsTextFromAi } from '../utils/parseDescription'

const AI_URL = '/ai/v1/chat/completions'
const MODELS_URL = '/ai/v1/models'

export type ModelCapability = 'vision' | 'text'

/** OpenRouter accepts at most 3 entries in the `models` fallback array. */
const MAX_MODELS = 3

export const DEFAULT_VISION_MODELS = [
  'anthropic/claude-haiku-5.5',
  'google/gemini-3.5-flash-lite',
  'openai/gpt-5.4-nano',
]
export const DEFAULT_TEXT_MODELS = [
  'deepseek/deepseek-v4-flash',
  'anthropic/claude-haiku-5.5',
  'google/gemini-3.1-flash-lite',
]

/** The env override (if any) first, then the defaults, without repeats. */
export function resolveModelList(override: string | undefined, defaults: string[]): string[] {
  return [...new Set([override?.trim() ?? '', ...defaults].filter(Boolean))].slice(0, MAX_MODELS)
}

const MODELS: Record<ModelCapability, string[]> = {
  vision: resolveModelList(import.meta.env.VITE_OPENROUTER_VISION_MODEL, DEFAULT_VISION_MODELS),
  text: resolveModelList(import.meta.env.VITE_OPENROUTER_TEXT_MODEL, DEFAULT_TEXT_MODELS),
}

/** One entry of OpenRouter's /models catalog (only the fields used here). Prices are USD per token. */
export interface CatalogModel {
  id: string
  created?: number
  architecture?: { input_modalities?: string[]; output_modalities?: string[] }
  pricing?: { prompt?: string | number; completion?: string | number }
}

const TRUSTED_FAMILIES: Record<ModelCapability, RegExp[]> = {
  vision: [
    /^anthropic\/claude-haiku-/,
    /^google\/gemini-.*flash-lite/,
    /^google\/gemini-.*flash/,
    /^openai\/gpt-.*nano/,
    /^openai\/gpt-.*mini/,
  ],
  text: [
    /^deepseek\/deepseek-.*flash/,
    /^anthropic\/claude-haiku-/,
    /^google\/gemini-.*flash-lite/,
    /^openai\/gpt-.*nano/,
    /^openai\/gpt-.*mini/,
  ],
}

const MAX_PROMPT_PRICE = 1.0 / 1e6
const MAX_COMPLETION_PRICE = 5.0 / 1e6

function price(value: string | number | undefined, cap: number): number | null {
  const n = Number.parseFloat(String(value))
  // Negative prices are OpenRouter's "varies" sentinel (routers).
  return Number.isFinite(n) && n >= 0 && n <= cap ? n : null
}

/**
 * Pick up to 3 replacement models from OpenRouter's catalog: the newest cheap ones from trusted
 * families, one per provider first. With no trusted family left, the cheapest that can do the job.
 */
export function selectBestModelsFromCatalog(
  catalogModels: CatalogModel[],
  capability: ModelCapability
): string[] {
  const usable = catalogModels.flatMap((m) => {
    // ":free", ":batch", ":tee"... are variants and "~..." are router aliases.
    if (typeof m?.id !== 'string' || m.id.includes(':') || m.id.startsWith('~')) return []
    const input = m.architecture?.input_modalities ?? []
    const output = m.architecture?.output_modalities ?? []
    if (!input.includes(capability === 'vision' ? 'image' : 'text')) return []
    // Chat answers must be text: no image generators, no audio/video models.
    if (output.length !== 1 || output[0] !== 'text') return []
    if (/-image(-|$)/.test(m.id)) return []
    const prompt = price(m.pricing?.prompt, MAX_PROMPT_PRICE)
    const completion = price(m.pricing?.completion, MAX_COMPLETION_PRICE)
    if (prompt == null || completion == null) return []
    return [{ id: m.id, created: m.created ?? 0, cost: prompt + completion }]
  })

  const trusted = usable.filter((m) => TRUSTED_FAMILIES[capability].some((re) => re.test(m.id)))
  const ranked = trusted.length
    ? trusted.sort((a, b) => b.created - a.created)
    : usable.sort((a, b) => a.cost - b.cost || b.created - a.created)

  const providers = new Set<string>()
  const diverse: string[] = []
  const rest: string[] = []
  for (const { id } of ranked) {
    const provider = id.split('/')[0]
    if (providers.has(provider)) rest.push(id)
    else {
      providers.add(provider)
      diverse.push(id)
    }
  }
  return [...diverse, ...rest].slice(0, MAX_MODELS)
}

const MODEL_CACHE_MS = 24 * 60 * 60 * 1000
const modelCacheKey = (capability: ModelCapability) => `nourish.aiModels.${capability}`

function readCachedModels(capability: ModelCapability): string[] | null {
  try {
    const raw = localStorage.getItem(modelCacheKey(capability))
    if (!raw) return null
    const { models, savedAt } = JSON.parse(raw)
    if (!Array.isArray(models) || models.length === 0) return null
    if (!(Date.now() - savedAt < MODEL_CACHE_MS)) return null
    return models.slice(0, MAX_MODELS)
  } catch {
    return null
  }
}

function cacheModels(capability: ModelCapability, models: string[]): void {
  try {
    localStorage.setItem(modelCacheKey(capability), JSON.stringify({ models, savedAt: Date.now() }))
  } catch {
    /* no storage: the next call discovers again */
  }
}

async function discoverModels(capability: ModelCapability, signal?: AbortSignal): Promise<string[]> {
  try {
    const res = await fetch(MODELS_URL, { signal })
    if (!res.ok) return []
    const data = await res.json()
    return selectBestModelsFromCatalog(Array.isArray(data?.data) ? data.data : [], capability)
  } catch (e) {
    if (e instanceof Error && e.name === 'AbortError') throw e
    return []
  }
}

function isModelUnavailable(status: number, body: string): boolean {
  return (
    (status === 404 || status === 400) &&
    /no endpoints found|not a valid model|model.*not found|deprecated|unavailable/i.test(body)
  )
}

/**
 * POST a chat completion with a fallback list, which OpenRouter walks through on provider errors.
 * If the models themselves are gone, pick new ones from the catalog, remember them for 24 h and
 * retry once. Returns the raw response so each caller keeps its own error handling.
 */
async function chatCompletion(
  capability: ModelCapability,
  body: Record<string, unknown>,
  signal?: AbortSignal
): Promise<Response> {
  const send = (models: string[]) =>
    fetch(AI_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({ model: models[0], models, ...body }),
    })

  const res = await send(readCachedModels(capability) ?? MODELS[capability])
  if (res.status !== 404 && res.status !== 400) return res
  const text = await res.clone().text().catch(() => '')
  if (!isModelUnavailable(res.status, text)) return res

  const found = await discoverModels(capability, signal)
  if (found.length === 0) return res
  cacheModels(capability, found)
  return send(found)
}

function aiRequestError(status: number, body: string): Error {
  if (status === 401) {
    return new Error(
      'Chave OpenRouter em falta ou inválida. Adiciona OPENROUTER_API_KEY ao .env e reinicia npm run dev. Em produção, faz deploy do nginx com a chave (skill /deploy).'
    )
  }
  if (isModelUnavailable(status, body)) {
    return new Error(
      'Modelo IA indisponível no OpenRouter. Atualiza VITE_OPENROUTER_TEXT_MODEL e VITE_OPENROUTER_VISION_MODEL no .env (ex.: deepseek/deepseek-v4-flash e anthropic/claude-haiku-5.5) e reinicia o servidor.'
    )
  }
  return new Error(`Análise IA falhou (${status}): ${body}`)
}

export interface MealAnalysis {
  calories: number | null
  protein: number | null
  carbs: number | null
  fat: number | null
  totalPrice: number | null
  ingredients: string[]
  steps: string
}

const SYSTEM_PROMPT = `És um assistente de cozinha Português. Dado o nome de uma refeição, opcionalmente uma foto e ingredientes conhecidos, devolve:

1. Estimativa nutricional por dose (calorias, proteína, hidratos, gordura)
2. Custo total estimado dos ingredientes em EUR (preços de supermercado Português)
3. Lista de ingredientes prováveis (só nomes, sem quantidades nem preços)
4. Passos de preparação curtos em PORTUGUÊS — um passo por entrada no array (4–8 passos), sem numerar no texto

Devolve APENAS JSON válido:
{
  "calories": number | null,
  "protein": number | null,
  "carbs": number | null,
  "fat": number | null,
  "totalPrice": number | null,
  "ingredients": string[],
  "steps": string[]
}

TUDO em Português. Cada passo = uma frase curta. Não juntes vários passos numa só string.`

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(new Error('Falha ao ler a imagem'))
    reader.readAsDataURL(file)
  })
}

function parseJsonContent(content: string): unknown {
  const jsonStr = content.replace(/```json\s*/g, '').replace(/```\s*/g, '').trim()
  return JSON.parse(jsonStr)
}

/**
 * Pull whole `{...}` objects out of a JSON array's text, ignoring the unfinished one at the end.
 * Respects strings, so braces inside names don't confuse it.
 */
function completeObjects(text: string): unknown[] {
  const out: unknown[] = []
  let depth = 0
  let inString = false
  let escaped = false
  let start = -1
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (inString) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') inString = true
    else if (ch === '{') {
      if (depth === 0) start = i
      depth++
    } else if (ch === '}' && depth > 0) {
      depth--
      if (depth === 0 && start >= 0) {
        try {
          out.push(JSON.parse(text.slice(start, i + 1)))
        } catch {
          /* skip a malformed object */
        }
        start = -1
      }
    }
  }
  return out
}

/**
 * Parse the model's JSON. When the answer was cut off (finish_reason "length") a plain
 * JSON.parse fails and the whole read used to be lost; instead keep every complete line.
 */
export function parseModelJson(content: string, truncated = false): unknown {
  try {
    return parseJsonContent(content)
  } catch (e) {
    if (!truncated) throw e
    const at = content.indexOf('"lines"')
    const open = at >= 0 ? content.indexOf('[', at) : -1
    if (open < 0) throw e
    const lines = completeObjects(content.slice(open + 1))
    if (lines.length === 0) throw e
    const head = content.slice(0, at)
    const str = (key: string) => new RegExp(`"${key}"\\s*:\\s*"([^"]*)"`).exec(head)?.[1] ?? null
    const num = (key: string) => {
      const m = new RegExp(`"${key}"\\s*:\\s*(-?[0-9.]+)`).exec(head)
      return m ? Number(m[1]) : null
    }
    return {
      store: str('store'),
      purchasedAt: str('purchasedAt'),
      rotation: num('rotation'),
      total: null,
      lines,
      truncated: true,
    }
  }
}

/**
 * Low-level vision call: sends a system prompt + text + image and parses the
 * model's JSON reply. Shared by receipt extraction and other vision features.
 */
export async function requestVisionJson(
  systemPrompt: string,
  userText: string,
  imageDataUrl: string,
  // A 40-line receipt is ~2,200 tokens; 1,536 cut it off mid-JSON and the whole read failed.
  maxTokens = 8192,
  timeoutMs = 90_000,
  /** Lets the caller cancel (e.g. the user taps "Cancelar"); rejects with an AbortError. */
  externalSignal?: AbortSignal
): Promise<unknown> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const onExternalAbort = () => controller.abort()
  if (externalSignal?.aborted) controller.abort()
  else externalSignal?.addEventListener('abort', onExternalAbort, { once: true })

  try {
    const res = await chatCompletion(
      'vision',
      {
        messages: [
          { role: 'system', content: systemPrompt },
          {
            role: 'user',
            content: [
              { type: 'text', text: userText },
              { type: 'image_url', image_url: { url: imageDataUrl } },
            ],
          },
        ],
        max_tokens: maxTokens,
        temperature: 0.1,
      },
      controller.signal
    )

    if (!res.ok) {
      const text = await res.text().catch(() => '')
      throw aiRequestError(res.status, text)
    }

    const data = await res.json()
    const choice = data.choices?.[0]
    const content = choice?.message?.content
    if (!content) throw new Error('Resposta vazia da IA')
    return parseModelJson(content, choice?.finish_reason === 'length')
  } catch (e) {
    if (e instanceof Error && e.name === 'AbortError') {
      // The caller cancelled on purpose: pass the AbortError through untouched.
      if (externalSignal?.aborted) throw e
      throw new Error('A IA demorou demasiado. Tenta de novo ou desactiva a leitura inteligente.')
    }
    throw e
  } finally {
    clearTimeout(timer)
    externalSignal?.removeEventListener('abort', onExternalAbort)
  }
}

function stripQuantity(name: string): string {
  return name
    .replace(/^\s*\d+[\s.,]?\d*\s*(g|kg|ml|l|cl|unid(?:ade)?s?|colh(?:eres?)?\s*(?:de\s*)?(sopa|chá|café)?|xícaras?|chávenas?|dentes?|folhas?|ramos?|fatias?|pedaços?|pequeno|média|grande|maior|menor)\s*/i, '')
    .replace(/^\s*\d+\s*[xX]\s*/, '')
    .replace(/^\s*\d+\s*/, '')
    .replace(/,\s*.*$/, '')
    .replace(/\s*\(.*?\)\s*/g, '')
    .trim()
    .toLowerCase()
}

export async function analyzeMeal(
  mealName: string,
  knownIngredients?: string[],
  photoFile?: File | null
): Promise<MealAnalysis> {
  const knownText =
    knownIngredients && knownIngredients.length > 0
      ? `\nIngredientes conhecidos: ${knownIngredients.filter(Boolean).join(', ')}`
      : ''

  const userText = `Refeição: ${mealName.trim() || 'refeição'}${knownText}`
  const useVision = !!photoFile

  const messages: unknown[] = [{ role: 'system', content: SYSTEM_PROMPT }]

  if (useVision) {
    const b64DataUrl = await fileToBase64(photoFile!)
    messages.push({
      role: 'user',
      content: [
        { type: 'text', text: userText },
        { type: 'image_url', image_url: { url: b64DataUrl } },
      ],
    })
  } else {
    messages.push({ role: 'user', content: userText })
  }

  const res = await chatCompletion(useVision ? 'vision' : 'text', {
    messages,
    max_tokens: 1024,
    temperature: 0.2,
  })

  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw aiRequestError(res.status, text)
  }

  const data = await res.json()
  const content = data.choices?.[0]?.message?.content
  if (!content) throw new Error('Resposta vazia da IA')

  const raw = parseJsonContent(content) as Record<string, unknown>
  const cleanIngredients = (Array.isArray(raw.ingredients) ? raw.ingredients : [])
    .map((n) => stripQuantity(String(n)))
    .filter((n) => n.length > 1)

  return {
    calories: raw.calories != null ? Number(raw.calories) : null,
    protein: raw.protein != null ? Number(raw.protein) : null,
    carbs: raw.carbs != null ? Number(raw.carbs) : null,
    fat: raw.fat != null ? Number(raw.fat) : null,
    totalPrice: raw.totalPrice != null ? Number(raw.totalPrice) : null,
    ingredients: cleanIngredients,
    steps: stepsTextFromAi(raw.steps),
  }
}

export async function suggestIngredients(
  query: string,
  existingProducts: string[]
): Promise<string[]> {
  if (!query.trim() || query.length < 2) return []

  const q = query.toLowerCase()
  const local = existingProducts.filter((p) => p.toLowerCase().includes(q)).slice(0, 5)
  if (local.length >= 3) return local

  const res = await fetch(AI_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'openrouter/auto',
      messages: [
        {
          role: 'system',
          content:
            'Sugere 3-5 nomes de ingredientes comuns em Português. Devolve APENAS um array JSON de strings, ex: ["frango", "frango desfiado", "peito de frango"]. Sem explicações.',
        },
        { role: 'user', content: `Input parcial: "${query}"` },
      ],
      max_tokens: 128,
      temperature: 0.3,
    }),
  })

  if (!res.ok) return local

  const data = await res.json()
  const content = data.choices?.[0]?.message?.content
  if (!content) return local

  try {
    const suggestions = parseJsonContent(content) as string[]
    return [...new Set([...local, ...suggestions])].slice(0, 6)
  } catch {
    return local
  }
}

/**
 * Extract ingredient names from recipe steps. Text-only — never send photos.
 * Used only when a local Despensa name-scan of the passos found nothing.
 */
export async function extractIngredientNamesFromSteps(steps: string): Promise<string[]> {
  const text = steps.trim()
  if (text.length < 12) return []

  const res = await chatCompletion('text', {
    messages: [
      {
        role: 'system',
        content:
          'És um assistente de cozinha Português. Dado os passos de uma receita, lista os ingredientes mencionados (só nomes, sem quantidades nem unidades). Devolve APENAS um array JSON de strings, ex: ["atum","esparguete","azeite"]. Sem explicações.',
      },
      { role: 'user', content: text },
    ],
    max_tokens: 256,
    temperature: 0.1,
  })

  if (!res.ok) return []
  const data = await res.json()
  const content = data.choices?.[0]?.message?.content
  if (!content) return []
  try {
    const names = parseJsonContent(content) as unknown
    if (!Array.isArray(names)) return []
    return names
      .map((n) => stripQuantity(String(n)))
      .filter((n) => n.length > 1)
  } catch {
    return []
  }
}

/**
 * Fallback NLU when the local Portuguese list parser finds nothing.
 * Text-only — the transcript already came from SpeechRecognition.
 */
export async function extractShoppingNamesFromTranscript(transcript: string): Promise<string[]> {
  const text = transcript.trim()
  if (text.length < 2) return []

  const res = await chatCompletion('text', {
    messages: [
      {
        role: 'system',
        content:
          'És um assistente de lista de compras em Português (Portugal). Dado o que a pessoa disse em voz alta, extrai APENAS os nomes dos produtos a comprar. Exemplos: "preciso de leite e pão" → ["leite","pão"]; "atum, ovos e saco do lixo" → ["atum","ovos","saco do lixo"]. Não inventes produtos. Não incluas verbos nem frases de preenchimento (preciso, quero, compra, disto). Devolve APENAS um array JSON de strings. Sem explicações.',
      },
      { role: 'user', content: text },
    ],
    max_tokens: 256,
    temperature: 0.1,
  })

  if (!res.ok) return []
  const data = await res.json()
  const content = data.choices?.[0]?.message?.content
  if (!content) return []
  try {
    const names = parseJsonContent(content) as unknown
    if (!Array.isArray(names)) return []
    return names
      .map((n) => String(n).trim())
      .filter((n) => n.length > 1)
  } catch {
    return []
  }
}

export async function analyzeProduct(
  productName: string,
  photoFile?: File | null
): Promise<{ calories: number | null; price: number | null }> {
  const useVision = !!photoFile
  const messages: unknown[] = [
    {
      role: 'system',
      content:
        'Dado um nome de produto e opcionalmente uma foto, estima as calorias por unidade e preço em EUR. Devolve APENAS {"calories": number|null, "price": number|null}.',
    },
  ]

  if (useVision) {
    const b64DataUrl = await fileToBase64(photoFile!)
    messages.push({
      role: 'user',
      content: [
        { type: 'text', text: `Produto: ${productName}` },
        { type: 'image_url', image_url: { url: b64DataUrl } },
      ],
    })
  } else {
    messages.push({ role: 'user', content: `Produto: ${productName}` })
  }

  const res = await chatCompletion(useVision ? 'vision' : 'text', {
    messages,
    max_tokens: 128,
    temperature: 0.1,
  })

  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw aiRequestError(res.status, text)
  }

  const data = await res.json()
  const content = data.choices?.[0]?.message?.content
  if (!content) throw new Error('Resposta vazia da IA')

  return parseJsonContent(content) as { calories: number | null; price: number | null }
}

/**
 * Batch-suggest generic Despensa family names for receipt SKU lines.
 * Returns a map of lineId → suggested Generico. On failure, returns {}.
 */
export async function suggestReceiptGenericos(
  lines: { id: string; name: string }[],
  knownGenericos: string[]
): Promise<Record<string, string>> {
  if (lines.length === 0) return {}

  const knownText =
    knownGenericos.length > 0
      ? `\nFamílias já usadas na despensa (prefere estas quando fizer sentido):\n${knownGenericos.slice(0, 40).join(', ')}`
      : ''

  const listText = lines.map((l) => `- id=${l.id}: ${l.name}`).join('\n')

  try {
    const res = await chatCompletion('text', {
      messages: [
        {
          role: 'system',
          content: `És um assistente de despensa em Português (Portugal). Dado nomes de produtos de talão de supermercado (SKUs longos), sugere um nome genérico curto da família (ex: "Cogumelos Continente Laminados 250g" → "Cogumelos").

Devolve APENAS JSON válido: um objecto { "<id>": "<genérico>", ... } com uma entrada por id.
Sem explicações. Preferir nomes já usados quando forem uma boa correspondência.`,
        },
        {
          role: 'user',
          content: `Linhas do talão:\n${listText}${knownText}`,
        },
      ],
      max_tokens: 512,
      temperature: 0.2,
    })

    if (!res.ok) return {}
    const data = await res.json()
    const content = data.choices?.[0]?.message?.content
    if (!content) return {}
    const raw = parseJsonContent(content) as Record<string, unknown>
    const out: Record<string, string> = {}
    for (const line of lines) {
      const v = raw[line.id]
      if (typeof v === 'string' && v.trim()) out[line.id] = v.trim()
    }
    return out
  } catch {
    return {}
  }
}

/** What the model decided about one receipt line. */
export interface PantryLineMatch {
  /** The pantry product this line is (same product, not just the same kind), or null. */
  productId: number | null
  /** The generic family (no brand, size, % or flavour), or null. */
  family: string | null
}

function foldKey(s: string): string {
  return s
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
}

/**
 * Read the model's answer `{ "<line id>": { "p": <product id>|null, "f": "<family>"|null } }`.
 * A product id that is not in the pantry becomes null (a made-up id must never link a line); a
 * family spelled like an existing one is written the way the pantry already writes it, so
 * "leite" and "Leite" do not become two families.
 */
export function parsePantryMatches(
  content: string,
  lineIds: string[],
  validProductIds: Set<number>,
  knownFamilies: string[]
): Record<string, PantryLineMatch> {
  let raw: unknown
  try {
    raw = parseJsonContent(content)
  } catch {
    return {}
  }
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const known = new Map(knownFamilies.map((f) => [foldKey(f), f]))
  const out: Record<string, PantryLineMatch> = {}
  for (const id of lineIds) {
    const v = obj[id]
    if (!v || typeof v !== 'object') continue
    const entry = v as Record<string, unknown>
    const p = typeof entry.p === 'number' && Number.isInteger(entry.p) && validProductIds.has(entry.p) ? entry.p : null
    let family: string | null = null
    if (typeof entry.f === 'string') {
      const f = entry.f.trim().replace(/^["']+|["']+$/g, '').trim()
      if (f.length >= 2 && f.length <= 40) {
        family = known.get(foldKey(f)) ?? f.charAt(0).toUpperCase() + f.slice(1)
      }
    }
    if (p != null || family) out[id] = { productId: p, family }
  }
  return out
}

/**
 * Tie receipt lines to the pantry: which existing product each one is, and which generic family
 * it belongs to (the family is what lets variants such as milk 1.5% and 3.5% be counted together).
 * Text only, after the photo was read. Returns lineId → match; on any failure returns {}.
 */
export async function matchReceiptLinesToPantry(
  lines: { id: string; name: string; qty: number; lineTotal: number; listItem?: string | null }[],
  catalog: string,
  validProductIds: Set<number>,
  knownFamilies: string[],
  signal?: AbortSignal
): Promise<Record<string, PantryLineMatch>> {
  if (lines.length === 0 || !catalog.trim()) return {}

  const linesText = lines
    .map(
      (l) =>
        `- id=${l.id}: ${l.name} (qtd ${l.qty}, €${l.lineTotal.toFixed(2)})${l.listItem ? ` [item da lista de compras: ${l.listItem}]` : ''}`
    )
    .join('\n')

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 25_000)
  const onAbort = () => controller.abort()
  signal?.addEventListener('abort', onAbort)
  try {
    const res = await chatCompletion(
      'text',
      {
        messages: [
          {
            role: 'system',
            content: `És um assistente de despensa em Português (Portugal). Recebes (A) a despensa do utilizador, com os produtos agrupados por família (nomes genéricos como "Leite", "Bolachas"), e (B) as linhas de um talão de supermercado, com nomes abreviados e cheios de pormenores (marca, tamanho, percentagens como "1,5%", sabor). Algumas linhas trazem o item da lista de compras que o utilizador marcou como comprado nessa ida: é o nome genérico que ele próprio usa.

Para cada linha do talão devolve:
- "p": o id do produto da despensa que é EXATAMENTE este produto (mesmo tipo, marca e variante, como o mesmo teor de gordura ou o mesmo sabor). Diferenças de tamanho da embalagem ou de número de unidades NÃO contam: "ARROZ AGULHA CNT 1KG" e "Arroz Agulha Continente 5 kg" são o mesmo produto. Se só existir OUTRA variante do mesmo tipo de produto (ex.: a despensa tem leite gordo 3,5% e a linha é leite magro 0,5%), "p" é null. Se não tens a certeza, null: é melhor não associar do que associar mal.
- "f": a família genérica da linha: um nome curto SEM marca, tamanho, percentagem, sabor nem abreviaturas (ex.: "LEITE UHT MG CNT 1L 1,5%" → "Leite"). Escolhe, por esta ordem: (1) uma família que já existe na despensa e corresponde ao que o produto é, copiada tal e qual; (2) o item da lista de compras da linha, quando existe; (3) um nome genérico novo e curto, no mesmo estilo dos da despensa. Se "p" não é null, "f" é a família desse produto quando ele tem uma. Dá sempre "f", a não ser que a linha não seja um produto (ex.: taxa, saco).

Devolve APENAS JSON válido: um objecto { "<id da linha>": { "p": <id do produto>|null, "f": "<família>"|null }, ... } com uma entrada por linha. Sem explicações.`,
          },
          {
            role: 'user',
            content: `(A) Despensa:\n${catalog}\n\n(B) Linhas do talão:\n${linesText}`,
          },
        ],
        max_tokens: 4096,
        temperature: 0,
        // Same as the list mapping: the default model "thinks" first and can use the whole budget on it.
        reasoning: { enabled: false },
      },
      controller.signal
    )
    if (!res.ok) return {}
    const data = await res.json()
    const content = data.choices?.[0]?.message?.content
    if (!content) return {}
    return parsePantryMatches(
      content,
      lines.map((l) => l.id),
      validProductIds,
      knownFamilies
    )
  } catch {
    return {}
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

/**
 * Read the model's answer to "which list item is each receipt line": `{ "<line id>": <item number>|null }`.
 * Anything that is not a valid 1-based item number becomes null, so a confused answer ties nothing.
 */
export function parseListMapping(content: string, lineIds: string[], itemCount: number): Record<string, number | null> {
  let raw: unknown
  try {
    raw = parseJsonContent(content)
  } catch {
    return {}
  }
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const out: Record<string, number | null> = {}
  for (const id of lineIds) {
    const v = obj[id]
    out[id] = typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= itemCount ? v : null
  }
  return out
}

/**
 * Tie unclear receipt lines to the shopping-list items bought on the same trip (from Markety).
 * Text only, after the photo was read, so it can never disturb the reading itself.
 * Returns lineId → 1-based item number (null = not on the list). On any failure returns {}.
 */
export async function mapReceiptLinesToList(
  lines: { id: string; name: string; qty: number; lineTotal: number }[],
  items: string[],
  signal?: AbortSignal
): Promise<Record<string, number | null>> {
  if (lines.length === 0 || items.length === 0) return {}

  const itemsText = items.map((n, i) => `${i + 1}. ${n}`).join('\n')
  const linesText = lines
    .map((l) => `- id=${l.id}: ${l.name} (qtd ${l.qty}, €${l.lineTotal.toFixed(2)})`)
    .join('\n')

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 15_000)
  const onAbort = () => controller.abort()
  signal?.addEventListener('abort', onAbort)
  try {
    const res = await chatCompletion(
      'text',
      {
        messages: [
          {
            role: 'system',
            content: `És um assistente de compras em Português (Portugal). Recebes (A) a lista do que o utilizador marcou como comprado numa ida ao supermercado, com nomes genéricos (ex.: "Bolachas", "Detergente roupa"), e (B) as linhas do talão dessa mesma ida, com nomes abreviados e muitas vezes pouco claros (ex.: "PAST ELITE CHOC 200G").

Para cada linha do talão diz a que item da lista (A) corresponde, usando o número do item, ou null se for algo que não está na lista. Usa o que o produto é, a quantidade e o preço para decidir (um pacote de bolachas custa cêntimos, um detergente de roupa vários euros). Se não tiveres a certeza, responde null: é melhor não associar do que associar mal. Vários itens da lista podem corresponder a linhas diferentes; um item pode ter mais do que uma linha.

Devolve APENAS JSON válido: um objecto { "<id da linha>": <número do item>|null, ... } com uma entrada por linha. Sem explicações.`,
          },
          {
            role: 'user',
            content: `(A) Lista da ida:\n${itemsText}\n\n(B) Linhas do talão:\n${linesText}`,
          },
        ],
        max_tokens: 1536,
        temperature: 0,
        // The default text model "thinks" first and used the whole token budget on that, leaving no
        // answer (finish_reason "length"). The mapping is simple enough to answer straight away:
        // same answers, 0.7 s instead of 7-11 s.
        reasoning: { enabled: false },
      },
      controller.signal
    )
    if (!res.ok) return {}
    const data = await res.json()
    const content = data.choices?.[0]?.message?.content
    if (!content) return {}
    return parseListMapping(
      content,
      lines.map((l) => l.id),
      items.length
    )
  } catch {
    return {}
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}
