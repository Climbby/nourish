import assert from 'node:assert/strict'
import test from 'node:test'
import { aliasKey, applyAliasChanges, seedAliasesFromReceipts } from './receipt-aliases.mjs'

test('aliasKey trims and lower-cases', () => {
  assert.equal(aliasKey('  QJ LIGHT CNT  '), 'qj light cnt')
  assert.equal(aliasKey(null), '')
})

test('seed takes the product each saved line ended up on, newest receipt winning', () => {
  const receipts = [
    {
      linked_at: '2026-08-13T10:31:44Z',
      lines: [{ name: 'CER ESP SILH CNT EQ FR VER 375G', product_id: 22 }],
    },
    {
      linked_at: '2026-08-07T13:24:43Z',
      lines: [
        { name: 'CER ESP SILH CNT EQ FR VER 375G', product_id: 33 },
        { name: 'QJ LIGHT CNT EQUILIB FTS 2X', product_id: '18' },
        { name: 'SEM PRODUTO', product_id: null },
        { name: '', product_id: 5 },
      ],
    },
  ]
  assert.deepEqual(seedAliasesFromReceipts(receipts), {
    'cer esp silh cnt eq fr ver 375g': 22,
    'qj light cnt equilib fts 2x': 18,
  })
})

test('seed copes with missing or odd data', () => {
  assert.deepEqual(seedAliasesFromReceipts(undefined), {})
  assert.deepEqual(seedAliasesFromReceipts([{ lines: 'nope' }, null]), {})
})

test('changes set, replace and forget pairings', () => {
  const next = applyAliasChanges(
    { 'pao da avo': 25, velho: 9 },
    { 'PAO DA AVO': 26, novo: 3, velho: null }
  )
  assert.deepEqual(next, { 'pao da avo': 26, novo: 3 })
})

test('changes ignore malformed entries and never touch the input', () => {
  const current = { a: 1 }
  const next = applyAliasChanges(current, { b: 'x', c: -2, d: 1.5, e: 7, '': 4 })
  assert.deepEqual(next, { a: 1, e: 7 })
  assert.deepEqual(current, { a: 1 })
  assert.deepEqual(applyAliasChanges(current, [1, 2]), { a: 1 })
  assert.deepEqual(applyAliasChanges(null, { x: 2 }), { x: 2 })
})
