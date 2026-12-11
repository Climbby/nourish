import { grocy } from '../../api/grocy'
import { grocyConfig } from '../../config/grocy'
import type { Product } from '../../types/grocy'
import {
  buildDespensaDescription,
  getBuyAmountFromDesc,
  getGenericoFromDesc,
  getNomeCurtoFromDesc,
  getPriceFromDesc,
  getUnitGramsFromDesc,
  inferUnitGramsFromNames,
} from '../../utils/despensaAnalytics'
import { parseVerifiedFields } from '../../utils/verification'
import { normalizeReceiptName } from './parsers/utils'
import { getAliasProductId, setAlias } from './receiptAliases'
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

function lineGenerico(line: ReviewLine): string | null {
  const g = line.generico?.trim()
  return g || null
}

async function createSkuProduct(
  receiptName: string,
  line: ReviewLine,
  storeLabel?: string | null
): Promise<number> {
  const unitPrice = lineUnitPrice(line)
  const buyAmount =
    Number.isInteger(line.stockAmount) && line.stockAmount >= 1 ? line.stockAmount : 1
  const generico = lineGenerico(line)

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
    description: buildDespensaDescription(buyAmount, unitPrice, {
      verified: unitPrice != null ? new Set(['preco']) : new Set(),
      storeLabel,
      priceUnit: linePriceUnit(line),
      generico,
      nomeCurto: generico,
      unitGrams: lineUnitGrams(line),
    }),
  })
  return result.created_object_id
}

/** Persist receipt unit price + store + user's chosen [Generico] on an existing SKU product. */
async function syncProductFromReceipt(
  productId: number,
  line: ReviewLine,
  storeLabel?: string | null
): Promise<void> {
  const prod = await grocy.getProduct(productId)
  const unitPrice = lineUnitPrice(line) ?? getPriceFromDesc(prod.description)
  const buyAmount = getBuyAmountFromDesc(prod.description, productId)
  const verified = parseVerifiedFields(prod.description)
  if (unitPrice != null) verified.add('preco')
  const existingGen = getGenericoFromDesc(prod.description)
  const fromLine = lineGenerico(line)
  const generico = fromLine ?? existingGen
  const existingNomeCurto = getNomeCurtoFromDesc(prod.description)
  const nomeCurto =
    fromLine && (!existingNomeCurto || existingNomeCurto === existingGen)
      ? fromLine
      : undefined
  const unitGrams = getUnitGramsFromDesc(prod.description) ?? lineUnitGrams(line)
  await grocy.updateProduct(productId, {
    description: buildDespensaDescription(buyAmount, unitPrice, {
      verified,
      storeLabel,
      existingDescription: prod.description,
      priceUnit: linePriceUnit(line),
      generico: generico ?? undefined,
      nomeCurto,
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
  const rawProducts =
    opts?.products ??
    receiptProducts(await grocy.getProducts(), grocyConfig.despensaGroupId)
  const activeProducts = rawProducts.filter(isActiveProduct)
  const activeIds = new Set(activeProducts.map((p) => p.id))
  const byId = new Map(activeProducts.map((p) => [p.id, p]))
  const byNormName = new Map<string, Product>()
  for (const p of activeProducts) {
    const norm = normalizeReceiptName(p.name)
    if (norm && !byNormName.has(norm)) byNormName.set(norm, p)
  }

  for (const line of toCommit) {
    let productId: number | null = null
    let created = false
    try {
      const receiptName = (line.receiptLine.name || line.productName).trim()
      if (!receiptName) throw new Error('Nome de produto em falta')

      const aliasId = getAliasProductId(receiptName, activeIds)
      const normName = normalizeReceiptName(receiptName)
      const exactMatch =
        aliasId == null && normName ? byNormName.get(normName) : undefined
      const matchedProduct = aliasId != null ? byId.get(aliasId) : exactMatch

      let resolvedProductName = receiptName
      if (matchedProduct) {
        productId = matchedProduct.id
        resolvedProductName = matchedProduct.name
        created = false
      } else {
        productId = await createSkuProduct(receiptName, line, storeLabel)
        created = true
        const stub: Product = {
          id: productId,
          name: receiptName,
          description: null,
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
        await syncProductFromReceipt(productId, line, storeLabel)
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
