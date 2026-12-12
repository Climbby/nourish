import { grocy } from '../../api/grocy'
import { grocyConfig } from '../../config/grocy'
import type { Product } from '../../types/grocy'
import {
  buildDespensaDescription,
  getBuyAmountFromDesc,
  getGenericoFromDesc,
  getPriceFromDesc,
  getUnitGramsFromDesc,
  inferUnitGramsFromNames,
} from '../../utils/despensaAnalytics'
import { canonicalizeGenerico, listActiveGenericos } from '../../utils/genericoSuggestions'
import { parseVerifiedFields } from '../../utils/verification'
import { normalizeReceiptName } from './parsers/utils'
import { getExactAliasProductId, setAlias } from './receiptAliases'
import { syncReceiptIgnoreFromReview } from './receiptIgnore'
import { isActiveProduct, receiptProducts } from './receiptProducts'
import type { ReviewLine } from './types'

export interface CommitResult {
  succeeded: { lineId: string; productId: number; created?: boolean }[]
  failed: { lineId: string; productId: number | null; error: string }[]
  /** Product ids resolved/created even if stock add failed — for store-prices. */
  productIds: { lineId: string; productId: number; productName?: string }[]
}

function lineUnitPrice(line: ReviewLine): number | null {
  if (line.receiptLine.unitPrice > 0) return line.receiptLine.unitPrice
  if (line.price > 0) return line.price
  return null
}

function linePriceUnit(line: ReviewLine): 'kg' | 'un' {
  const qty = line.receiptLine.qty
  if (qty > 0 && (qty < 1 || !Number.isInteger(qty))) return 'kg'
  return 'un'
}

function lineUnitGrams(line: ReviewLine): number | null {
  if (linePriceUnit(line) === 'kg') return null
  return inferUnitGramsFromNames(line.receiptLine.name, line.productName)
}

async function createSkuProduct(
  receiptName: string,
  line: ReviewLine,
  generico: string,
  storeLabel?: string | null
): Promise<{ id: number; description: string }> {
  const unitPrice = lineUnitPrice(line)
  const buyAmount =
    Number.isInteger(line.stockAmount) && line.stockAmount >= 1 ? line.stockAmount : 1
  const description = buildDespensaDescription(buyAmount, unitPrice, {
    verified: unitPrice != null ? new Set(['preco']) : new Set(),
    storeLabel,
    priceUnit: linePriceUnit(line),
    generico,
    nomeCurto: generico,
    unitGrams: lineUnitGrams(line),
  })

  const result = await grocy.createProduct({
    name: receiptName,
    product_group_id: grocyConfig.despensaGroupId,
    location_id: grocyConfig.defaultLocationId,
    qu_id_purchase: grocyConfig.defaultQuId,
    qu_id_stock: grocyConfig.defaultQuId,
    qu_id_consume: grocyConfig.defaultQuId,
    qu_id_price: grocyConfig.defaultQuId,
    calories: null,
    active: 1,
    quick_consume_amount: 1,
    default_best_before_days: 0,
    description,
  })
  return { id: result.created_object_id, description }
}

/**
 * Persist receipt unit price + store on an existing SKU product. Its [Generico] is only written when
 * it had none, or the user picked or confirmed one on this line. [NomeCurto] is never touched.
 */
async function syncProductFromReceipt(
  productId: number,
  line: ReviewLine,
  generico: string,
  storeLabel?: string | null
): Promise<void> {
  const prod = await grocy.getProduct(productId)
  const unitPrice = lineUnitPrice(line) ?? getPriceFromDesc(prod.description)
  const buyAmount = getBuyAmountFromDesc(prod.description, productId)
  const verified = parseVerifiedFields(prod.description)
  if (unitPrice != null) verified.add('preco')
  const existingGen = getGenericoFromDesc(prod.description)
  const replaceGen = Boolean(generico) && (!existingGen || line.nameOrigin === 'manual')
  const unitGrams = getUnitGramsFromDesc(prod.description) ?? lineUnitGrams(line)
  await grocy.updateProduct(productId, {
    description: buildDespensaDescription(buyAmount, unitPrice, {
      verified,
      storeLabel,
      existingDescription: prod.description,
      priceUnit: linePriceUnit(line),
      generico: replaceGen ? generico : undefined,
      unitGrams: unitGrams ?? undefined,
    }),
  })
}

export async function commitReceiptLines(
  lines: ReviewLine[],
  purchasedDate: string,
  rememberAliases: boolean,
  opts?: { storeLabel?: string | null; products?: Product[] }
): Promise<CommitResult> {
  const toCommit = lines.filter((l) => l.included && l.stockAmount > 0)
  syncReceiptIgnoreFromReview(
    lines.map((l) => ({
      included: l.included,
      names: [l.receiptLine.name, l.productName],
    }))
  )
  const succeeded: CommitResult['succeeded'] = []
  const failed: CommitResult['failed'] = []
  const productIds: CommitResult['productIds'] = []
  if (toCommit.length === 0) return { succeeded, failed, productIds }

  const storeLabel = opts?.storeLabel ?? null
  // An empty list means "not loaded yet", never "empty pantry": matching against it would create a
  // duplicate of every product. Ask Grocy, and save nothing if it cannot answer.
  let rawProducts = opts?.products
  if (!rawProducts || rawProducts.length === 0) {
    try {
      // force: matching against a cached list could miss a product added moments ago and duplicate it.
      rawProducts = receiptProducts(await grocy.getProducts({ force: true }), grocyConfig.despensaGroupId)
    } catch {
      throw new Error('Não foi possível carregar os produtos. Nada foi guardado, tenta de novo.')
    }
  }
  const activeProducts = rawProducts.filter(isActiveProduct)
  const activeIds = new Set(activeProducts.map((p) => p.id))
  const byId = new Map(activeProducts.map((p) => [p.id, p]))
  const byNormName = new Map<string, Product>()
  for (const p of activeProducts) {
    const norm = normalizeReceiptName(p.name)
    if (norm && !byNormName.has(norm)) byNormName.set(norm, p)
  }

  const knownGenericos = listActiveGenericos(activeProducts)

  for (const line of toCommit) {
    let productId: number | null = null
    let created = false
    try {
      const receiptName = (line.receiptLine.name || line.productName).trim()
      if (!receiptName) throw new Error('Nome de produto em falta')

      // Which product gets written to: the one the line already points at (older drafts), else the
      // pairing for this exact name, else a product with this exact name. Never a lookalike.
      const aliasId = getExactAliasProductId(receiptName, activeIds)
      const normName = normalizeReceiptName(receiptName)
      const matchedProduct =
        (line.productId != null ? byId.get(line.productId) : undefined) ??
        (aliasId != null ? byId.get(aliasId) : undefined) ??
        (normName ? byNormName.get(normName) : undefined)

      const generico = canonicalizeGenerico(line.generico ?? '', knownGenericos)
      if (!generico && !getGenericoFromDesc(matchedProduct?.description ?? null)) {
        throw new Error(`${receiptName}: falta o nome genérico`)
      }
      if (generico && !knownGenericos.includes(generico)) knownGenericos.push(generico)

      let resolvedProductName = receiptName
      if (matchedProduct) {
        productId = matchedProduct.id
        resolvedProductName = matchedProduct.name
        created = false
      } else {
        const sku = await createSkuProduct(receiptName, line, generico, storeLabel)
        productId = sku.id
        created = true
        const stub: Product = {
          id: productId,
          name: receiptName,
          description: sku.description,
          product_group_id: grocyConfig.despensaGroupId,
          qu_id_stock: grocyConfig.defaultQuId,
          qu_id_purchase: grocyConfig.defaultQuId,
          picture_file_name: null,
          calories: null,
          active: 1,
        }
        activeIds.add(productId)
        byId.set(productId, stub)
        if (normName && !byNormName.has(normName)) byNormName.set(normName, stub)
      }

      productIds.push({ lineId: line.id, productId, productName: resolvedProductName })

      if (!created) {
        await syncProductFromReceipt(productId, line, generico, storeLabel)
      }

      await grocy.addStock(productId, line.stockAmount, {
        price: line.price > 0 ? line.price : undefined,
        purchased_date: purchasedDate,
        note: `Talão: ${line.receiptLine.name}`,
      })
      succeeded.push({ lineId: line.id, productId, created })
      if (rememberAliases) {
        setAlias(line.receiptLine.name, productId)
      }
    } catch (e) {
      failed.push({
        lineId: line.id,
        productId,
        error: e instanceof Error ? e.message : 'Erro desconhecido',
      })
    }
  }

  return { succeeded, failed, productIds }
}
