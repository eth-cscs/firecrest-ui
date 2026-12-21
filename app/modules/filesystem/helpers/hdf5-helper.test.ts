/*************************************************************************
 Copyright (c) 2025, ETH Zurich. All rights reserved.

  Please, refer to the LICENSE file in the root directory.
  SPDX-License-Identifier: BSD-3-Clause
*************************************************************************/

import {
  buildHdf5Tree,
  formatDtype,
  formatShape,
  hasHdf5Signature,
} from '~/modules/filesystem/helpers/hdf5-helper'
import type {
  Hdf5DatasetNode,
  Hdf5GroupNode,
  Hdf5LinkNode,
} from '~/modules/filesystem/helpers/hdf5-helper'

import type { Dtype } from 'h5wasm'

const SIGNATURE = [0x89, 0x48, 0x44, 0x46, 0x0d, 0x0a, 0x1a, 0x0a]

// Minimal fakes of the h5wasm entities the walker uses
type FakeAttr = { name: string; dtype: Dtype; shape: number[] | null; value: unknown }
const attrs = (list: FakeAttr[] = []) => Object.fromEntries(list.map((a) => [a.name, a]))

const fakeDataset = (
  opts: Partial<{
    dtype: Dtype
    shape: number[]
    maxshape: number[]
    chunks: number[] | null
    filters: { id: number; name: string }[]
    attrs: FakeAttr[]
  }> = {},
) => ({
  type: 'Dataset',
  attrs: attrs(opts.attrs),
  dtype: opts.dtype ?? '<d',
  metadata: {
    shape: opts.shape ?? [10],
    maxshape: opts.maxshape ?? opts.shape ?? [10],
    chunks: opts.chunks ?? null,
  },
  filters: opts.filters ?? [],
})

type FakeGroup = {
  type: 'Group'
  attrs: Record<string, FakeAttr>
  children: Record<string, object>
  links: Record<string, string>
  keys(): string[]
  get(name: string): object | null
  get_link(path: string): string | null
}

// Builds a fake file where every group resolves absolute paths from the root, like h5wasm
const fakeFile = (spec: Record<string, unknown>, links: Record<string, string> = {}) => {
  const lookup = (path: string): object | null => {
    let node: object = root
    for (const segment of path.split('/').filter(Boolean)) {
      const group = node as FakeGroup
      if (group?.type !== 'Group' || !(segment in group.children)) return null
      node = group.children[segment]
    }
    return node
  }
  const makeGroup = (
    children: Record<string, object>,
    groupAttrs: FakeAttr[] = [],
  ): FakeGroup => ({
    type: 'Group',
    attrs: attrs(groupAttrs),
    children,
    links,
    keys: () => Object.keys(children),
    get(name: string) {
      if (name.startsWith('/')) return lookup(name)
      return children[name] ?? null
    },
    get_link: (path: string) => links[path] ?? null,
  })
  const convert = (value: unknown): object => {
    if (value && typeof value === 'object' && (value as { type?: string }).type) return value
    return makeGroup(
      Object.fromEntries(
        Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, convert(v)]),
      ),
    )
  }
  const root = convert(spec) as FakeGroup
  return root
}

describe('hasHdf5Signature', () => {
  it('detects the signature at offset 0', () => {
    expect(hasHdf5Signature(new Uint8Array([...SIGNATURE, 0, 0]))).toBe(true)
  })

  it('detects the signature after a 512-byte user block', () => {
    const bytes = new Uint8Array(1024)
    bytes.set(SIGNATURE, 512)
    expect(hasHdf5Signature(bytes)).toBe(true)
  })

  it('rejects other content', () => {
    expect(hasHdf5Signature(new TextEncoder().encode('not an hdf5 file at all'))).toBe(false)
    expect(hasHdf5Signature(new Uint8Array([]))).toBe(false)
  })
})

describe('formatDtype', () => {
  it.each([
    ['<d', 'float64'],
    ['<f', 'float32'],
    ['>i', 'int32 (big-endian)'],
    ['<B', 'uint8'],
    ['<Q', 'uint64'],
    ['<c16', 'complex128'],
    ['S', 'string (UTF-8, variable length)'],
    ['A10', 'string (ASCII, 10 bytes)'],
    ['Reference', 'object reference'],
    ['unknown', 'unknown'],
  ])('formats %s as %s', (dtype, expected) => {
    expect(formatDtype(dtype)).toBe(expected)
  })

  it('formats array types', () => {
    expect(formatDtype(['<f', [3, 2]])).toBe('float32 array (3 × 2)')
  })

  it('formats compound types', () => {
    expect(
      formatDtype([
        ['x', '<d'],
        ['tag', 'S'],
        ['v', '<i', [3]],
      ]),
    ).toBe('compound {x: float64, tag: string (UTF-8, variable length), v: int32 array (3)}')
  })
})

describe('formatShape', () => {
  it('formats scalar, null and n-dimensional shapes', () => {
    expect(formatShape([])).toBe('scalar')
    expect(formatShape(null)).toBe('null')
    expect(formatShape([4, 5])).toBe('(4 × 5)')
  })
})

describe('buildHdf5Tree', () => {
  it('walks groups and datasets, reading dataset metadata and small attributes', () => {
    const file = fakeFile({
      results: {
        temperature: fakeDataset({
          shape: [10, 100],
          maxshape: [18446744073709552000, 100],
          chunks: [5, 100],
          filters: [
            { id: 2, name: 'shuffle' },
            { id: 1, name: 'deflate' },
            { id: 32001, name: 'blosc' },
          ],
          attrs: [
            { name: 'units', dtype: 'S', shape: [], value: 'K' },
            { name: 'scale', dtype: '<f', shape: [2], value: new Float32Array([1.5, 2.5]) },
            { name: 'big', dtype: '<i', shape: [500], value: new Int32Array(500) },
          ],
        }),
      },
    })
    const tree = buildHdf5Tree(file)
    expect(tree.nodeLimitReached).toBe(false)
    expect(tree.depthLimitReached).toBe(false)
    expect(tree.nodeCount).toBe(3)
    expect(tree.root.memberCount).toBe(1)
    const results = tree.root.children[0] as Hdf5GroupNode
    expect(results.path).toBe('/results')
    expect(results.memberCount).toBe(1)
    const ds = results.children[0] as Hdf5DatasetNode
    expect(ds).toMatchObject({
      kind: 'dataset',
      path: '/results/temperature',
      dtype: 'float64',
      shape: [10, 100],
      maxshape: [null, 100],
      chunks: [5, 100],
      filters: ['shuffle', 'gzip', 'blosc'],
    })
    expect(ds.attributes).toEqual([
      { name: 'units', dtype: 'string (UTF-8, variable length)', shape: [], value: 'K' },
      { name: 'scale', dtype: 'float32', shape: [2], value: '[1.5, 2.5]' },
      { name: 'big', dtype: 'int32', shape: [500], value: null },
    ])
  })

  it('lists soft links without following them and flags broken ones', () => {
    const file = fakeFile(
      { data: { x: fakeDataset() }, alias: fakeDataset(), dangling: fakeDataset() },
      { '/alias': '/data/x', '/dangling': '../missing' },
    )
    const tree = buildHdf5Tree(file)
    const [, alias, dangling] = tree.root.children as Hdf5LinkNode[]
    expect(alias).toMatchObject({
      kind: 'softlink',
      target: '/data/x',
      resolvedPath: '/data/x',
      broken: false,
    })
    expect(dangling).toMatchObject({ kind: 'softlink', resolvedPath: '/missing', broken: true })
  })

  it('keeps walking when a single entry fails to load', () => {
    const file = fakeFile({ ok: fakeDataset(), bad: fakeDataset() })
    const originalGet = file.get.bind(file)
    file.get = (name: string) => {
      if (name === 'bad') throw new Error('boom')
      return originalGet(name)
    }
    const tree = buildHdf5Tree(file)
    expect(tree.root.children.map((c) => [c.name, c.kind])).toEqual([
      ['ok', 'dataset'],
      ['bad', 'unknown'],
    ])
  })

  it('stops at the node limit and keeps the real member count', () => {
    const wide = fakeFile({
      a: fakeDataset(),
      b: fakeDataset(),
      c: fakeDataset(),
      d: fakeDataset(),
    })
    const capped = buildHdf5Tree(wide, { maxNodes: 3 })
    expect(capped.nodeLimitReached).toBe(true)
    expect(capped.depthLimitReached).toBe(false)
    expect(capped.root.truncated).toBe(true)
    expect(capped.root.children).toHaveLength(2)
    expect(capped.root.memberCount).toBe(4)
  })

  it('stops at the depth limit and reports it as such', () => {
    const deep = fakeFile({ l1: { l2: { l3: { leaf: fakeDataset() } } } })
    const shallow = buildHdf5Tree(deep, { maxDepth: 2 })
    expect(shallow.depthLimitReached).toBe(true)
    expect(shallow.nodeLimitReached).toBe(false)
    const l2 = (shallow.root.children[0] as Hdf5GroupNode).children[0] as Hdf5GroupNode
    expect(l2.truncated).toBe(true)
    expect(l2.children).toHaveLength(0)
    expect(l2.memberCount).toBe(1)
  })

  it('does not flag an empty group at the depth limit as truncated', () => {
    const tree = buildHdf5Tree(fakeFile({ l1: { l2: {} } }), { maxDepth: 2 })
    const l2 = (tree.root.children[0] as Hdf5GroupNode).children[0] as Hdf5GroupNode
    expect(l2.truncated).toBeUndefined()
    expect(l2.memberCount).toBe(0)
    expect(tree.depthLimitReached).toBe(false)
  })
})
