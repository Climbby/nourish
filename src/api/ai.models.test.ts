import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_TEXT_MODELS,
  DEFAULT_VISION_MODELS,
  analyzeProduct,
  extractIngredientNamesFromSteps,
  requestVisionJson,
  resolveModelList,
  selectBestModelsFromCatalog,
  type CatalogModel,
} from './ai'

function model(
  id: string,
  created: number,
  prompt: string,
  completion: string,
  input = ['text', 'image'],
  output = ['text']
): CatalogModel {
  return {
    id,
    created,
    pricing: { prompt, completion },
    architecture: { input_modalities: input, output_modalities: output },
  }
}

// Trimmed from the real catalog (Dec 2026), including the traps in it.
const CATALOG: CatalogModel[] = [
  model('google/gemini-4-hydrogen', 1794506460, '0.0000015', '0.0000075'),
  model('deepseek/deepseek-v4.1-flash-1017', 1792225624, '0.000000045', '0.00000025'),
  model('deepseek/deepseek-v4.1-flash-1017:tee', 1792225624, '0.0000003', '0.0000012'),
  model('~unbiased/pareto-latest', 1791933050, '-1', '-1'),
  model('anthropic/claude-haiku-5.5', 1791397883, '0.0000001', '0.0000005'),
  model('anthropic/claude-haiku-5.5:batch', 1791397883, '0.00000005', '0.00000025'),
  model('google/gemini-nano-banana-2.1', 1791300825, '0.0000005', '0.000003', ['image', 'text'], ['image', 'text']),
  model('~deepseek/deepseek-flash-latest', 1789399150, '0.000000026', '0.00000026'),
  model('google/gemini-3.8-flash', 1788362056, '0.000000825', '0.000004125'),
  model('google/gemini-9-flash:free', 1799999999, '0', '0'),
  model('google/gemini-9-flash-lite-image', 1799999999, '0.00000025', '0.0000015'),
  model('openai/gpt-9-mini', 1799999999, '-1', '-1'),
  model('openai/gpt-9-nano', 1799999999, '0.000002', '0.0000005'),
  model('anthropic/claude-haiku-9', 1799999999, '0.0000001', '0.000006'),
  model('deepseek/deepseek-v4-flash-0731', 1785478908, '0.00000006', '0.00000018', ['text']),
  model('google/gemini-3.5-flash-lite', 1784646726, '0.0000003', '0.0000025'),
  model('openai/gpt-audio-mini', 1768859419, '0.0000006', '0.0000024', ['text', 'audio'], ['text', 'audio']),
  model('openai/gpt-5.4-nano', 1773748187, '0.0000002', '0.00000125'),
  model('anthropic/claude-haiku-4.5', 1760547638, '0.000001', '0.000005'),
]

describe('model lists', () => {
  it('has the curated defaults', () => {
    expect(resolveModelList(undefined, DEFAULT_VISION_MODELS)).toEqual([
      'anthropic/claude-haiku-5.5',
      'google/gemini-3.5-flash-lite',
      'openai/gpt-5.4-nano',
    ])
    expect(resolveModelList('', DEFAULT_TEXT_MODELS)).toEqual([
      'deepseek/deepseek-v4-flash',
      'anthropic/claude-haiku-5.5',
      'google/gemini-3.1-flash-lite',
    ])
  })

  it('puts an env override first and caps the list at 3', () => {
    expect(resolveModelList(' x/custom ', DEFAULT_VISION_MODELS)).toEqual([
      'x/custom',
      'anthropic/claude-haiku-5.5',
      'google/gemini-3.5-flash-lite',
    ])
  })

  it('does not repeat an override that is already a default', () => {
    expect(resolveModelList('openai/gpt-5.4-nano', DEFAULT_VISION_MODELS)).toEqual([
      'openai/gpt-5.4-nano',
      'anthropic/claude-haiku-5.5',
      'google/gemini-3.5-flash-lite',
    ])
  })
})

describe('selectBestModelsFromCatalog', () => {
  it('picks the newest cheap trusted vision models, one per provider', () => {
    expect(selectBestModelsFromCatalog(CATALOG, 'vision')).toEqual([
      // DeepSeek is not a trusted vision family; pricier, :free, :batch, image-gen are all out.
      'anthropic/claude-haiku-5.5',
      'google/gemini-3.8-flash',
      'openai/gpt-5.4-nano',
    ])
  })

  it('picks the newest cheap trusted text models, one per provider', () => {
    expect(selectBestModelsFromCatalog(CATALOG, 'text')).toEqual([
      'deepseek/deepseek-v4.1-flash-1017',
      'anthropic/claude-haiku-5.5',
      'google/gemini-3.5-flash-lite',
    ])
  })

  it('fills from the same provider when there are not enough providers', () => {
    const only = [
      model('anthropic/claude-haiku-4', 1, '0.0000001', '0.0000005'),
      model('anthropic/claude-haiku-5', 2, '0.0000001', '0.0000005'),
    ]
    expect(selectBestModelsFromCatalog(only, 'text')).toEqual([
      'anthropic/claude-haiku-5',
      'anthropic/claude-haiku-4',
    ])
  })

  it('requires image input for vision', () => {
    const textOnly = [model('anthropic/claude-haiku-5', 1, '0.0000001', '0.0000005', ['text'])]
    expect(selectBestModelsFromCatalog(textOnly, 'vision')).toEqual([])
  })

  it('falls back to the cheapest valid models when no trusted family is left', () => {
    const others = [
      model('a/dear', 3, '0.0000009', '0.000004'),
      model('b/cheap', 1, '0.0000001', '0.0000002'),
      model('c/middle', 2, '0.0000003', '0.000001'),
      model('d/too-dear', 4, '0.000002', '0.000001'),
      model('e/blind', 5, '0', '0', ['text']),
    ]
    expect(selectBestModelsFromCatalog(others, 'vision')).toEqual(['b/cheap', 'c/middle', 'a/dear'])
  })
})

describe('self-healing fallback', () => {
  const CHAT = '/ai/v1/chat/completions'
  const LIST = '/ai/v1/models'
  const GONE = '{"error":{"message":"No endpoints found for google/gemini-2.5-flash.","code":404}}'
  let store: Map<string, string>
  let calls: { url: string; body?: any; signal?: AbortSignal | null }[]

  const answer = (content: string) =>
    new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 })
  const catalog = () => new Response(JSON.stringify({ data: CATALOG }), { status: 200 })

  /** `chat` answers each completion request, given the models it asked for. */
  function mockFetch(chat: (models: string[]) => Response, list: () => Response = catalog) {
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : undefined
      calls.push({ url, body, signal: init?.signal })
      return url === LIST ? list() : chat(body.models)
    })
  }

  beforeEach(() => {
    store = new Map()
    calls = []
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('makes a single call with the fallback list when all is well', async () => {
    mockFetch(() => answer('{"ok":true}'))
    await expect(requestVisionJson('s', 'u', 'data:image/png;base64,AA')).resolves.toEqual({ ok: true })
    expect(calls.map((c) => c.url)).toEqual([CHAT])
    expect(calls[0].body.model).toBe(calls[0].body.models[0])
    expect(calls[0].body.models).toHaveLength(3)
    expect(calls[0].body.max_tokens).toBe(8192)
    expect(calls[0].body.temperature).toBe(0.1)
  })

  it('discovers models on a 404, retries once, then reuses them without asking again', async () => {
    const found = selectBestModelsFromCatalog(CATALOG, 'vision')
    mockFetch((models) =>
      models[1] === found[1] ? answer('{"ok":true}') : new Response(GONE, { status: 404 })
    )

    await expect(requestVisionJson('s', 'u', 'data:image/png;base64,AA')).resolves.toEqual({ ok: true })
    expect(calls.map((c) => c.url)).toEqual([CHAT, LIST, CHAT])
    expect(calls[2].body.models).toEqual(found)
    expect(calls[2].body.model).toBe(found[0])
    expect(calls[2].body.messages).toEqual(calls[0].body.messages)
    expect(calls[1].signal).toBe(calls[0].signal)
    expect(JSON.parse(store.get('nourish.aiModels.vision')!).models).toEqual(found)

    calls = []
    await requestVisionJson('s', 'u', 'data:image/png;base64,AA')
    expect(calls.map((c) => c.url)).toEqual([CHAT])
    expect(calls[0].body.models).toEqual(found)
  })

  it('heals text calls on a 400 and caches them separately', async () => {
    const found = selectBestModelsFromCatalog(CATALOG, 'text')
    mockFetch((models) =>
      models[0] === found[0]
        ? answer('["atum"]')
        : new Response('{"error":{"message":"x/y is not a valid model ID"}}', { status: 400 })
    )
    await expect(extractIngredientNamesFromSteps('cozer o atum com massa')).resolves.toEqual(['atum'])
    expect(calls.map((c) => c.url)).toEqual([CHAT, LIST, CHAT])
    expect([...store.keys()]).toEqual(['nourish.aiModels.text'])
  })

  it('looks again after 24 hours', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    store.set('nourish.aiModels.text', JSON.stringify({ models: ['old/model'], savedAt: Date.now() }))
    mockFetch(() => answer('[]'))
    vi.advanceTimersByTime(25 * 60 * 60 * 1000)
    await extractIngredientNamesFromSteps('cozer o atum com massa')
    expect(calls[0].body.models).toEqual(
      resolveModelList(import.meta.env.VITE_OPENROUTER_TEXT_MODEL, DEFAULT_TEXT_MODELS)
    )
  })

  it('replaces a cached list that has died too', async () => {
    store.set('nourish.aiModels.text', JSON.stringify({ models: ['old/model'], savedAt: Date.now() }))
    mockFetch((models) =>
      models[0] === 'old/model' ? new Response(GONE, { status: 404 }) : answer('[]')
    )
    await extractIngredientNamesFromSteps('cozer o atum com massa')
    expect(calls.map((c) => c.url)).toEqual([CHAT, LIST, CHAT])
    expect(JSON.parse(store.get('nourish.aiModels.text')!).models).not.toContain('old/model')
  })

  it('retries only once and keeps the readable error', async () => {
    mockFetch(() => new Response(GONE, { status: 404 }))
    await expect(analyzeProduct('leite')).rejects.toThrow('Modelo IA indisponível')
    expect(calls.map((c) => c.url)).toEqual([CHAT, LIST, CHAT])
  })

  it('keeps the original error when the catalog cannot be fetched', async () => {
    mockFetch(
      () => new Response(GONE, { status: 404 }),
      () => new Response('down', { status: 502 })
    )
    await expect(analyzeProduct('leite')).rejects.toThrow('Modelo IA indisponível')
    expect(calls.map((c) => c.url)).toEqual([CHAT, LIST])
    expect(store.size).toBe(0)
  })

  it('leaves other errors alone', async () => {
    mockFetch(() => new Response('max_tokens too large', { status: 400 }))
    await expect(analyzeProduct('leite')).rejects.toThrow('Análise IA falhou (400): max_tokens too large')
    expect(calls.map((c) => c.url)).toEqual([CHAT])
  })

  it('still heals when localStorage is unavailable', async () => {
    vi.stubGlobal('localStorage', undefined)
    let first = true
    mockFetch(() => {
      if (!first) return answer('["atum"]')
      first = false
      return new Response(GONE, { status: 404 })
    })
    await expect(extractIngredientNamesFromSteps('cozer o atum com massa')).resolves.toEqual(['atum'])
  })
})
