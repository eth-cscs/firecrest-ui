/*************************************************************************
 Copyright (c) 2025, ETH Zurich. All rights reserved.

  Please, refer to the LICENSE file in the root directory.
  SPDX-License-Identifier: BSD-3-Clause
*************************************************************************/

// Type-only import: the h5wasm runtime (~1 MB gzipped, wasm embedded) is loaded lazily in the
// browser by the viewer component, never by this module, so it stays testable under Jest/Node
// and out of the server bundle.
import type { Dtype, Filter } from 'h5wasm'

// HDF5 files start with this 8-byte signature, either at offset 0 or, when the file has a user
// block, at 512, 1024, 2048, ... (doubling).
const HDF5_SIGNATURE = [0x89, 0x48, 0x44, 0x46, 0x0d, 0x0a, 0x1a, 0x0a]

// Safety limits for walking a file's structure. Files are already capped in size before preview,
// but a small file can still declare a huge number of objects or hard-link cycles.
const HDF5_MAX_NODES = 5000
const HDF5_MAX_DEPTH = 64
// Attribute values with more elements than this are summarized (shape + dtype) rather than read.
const HDF5_MAX_ATTR_ELEMENTS = 64
const HDF5_MAX_ATTR_STRING_LENGTH = 500

type Hdf5Attribute = {
  name: string
  dtype: string
  shape: number[] | null
  // Rendered value, or null when the attribute is too large/unsupported to display inline
  value: string | null
}

type Hdf5NodeBase = {
  name: string
  path: string
}

type Hdf5GroupNode = Hdf5NodeBase & {
  kind: 'group'
  attributes: Hdf5Attribute[]
  children: Hdf5Node[]
  // Number of members the group actually has, which can be more than children.length when the
  // walk was cut short. null when the member list could not be read.
  memberCount: number | null
  // Set when not every member is in children (depth limit / node limit reached)
  truncated?: boolean
}

type Hdf5DatasetNode = Hdf5NodeBase & {
  kind: 'dataset'
  attributes: Hdf5Attribute[]
  dtype: string
  shape: number[] | null
  // null entries are unlimited dimensions
  maxshape: (number | null)[] | null
  chunks: number[] | null
  filters: string[]
}

type Hdf5DatatypeNode = Hdf5NodeBase & {
  kind: 'datatype'
  attributes: Hdf5Attribute[]
}

type Hdf5LinkNode = Hdf5NodeBase & {
  kind: 'softlink' | 'externallink'
  target: string
  // Soft links only: absolute path of the target, and whether it resolves to an object
  resolvedPath?: string
  broken?: boolean
}

type Hdf5UnknownNode = Hdf5NodeBase & {
  kind: 'unknown'
}

type Hdf5Node = Hdf5GroupNode | Hdf5DatasetNode | Hdf5DatatypeNode | Hdf5LinkNode | Hdf5UnknownNode

type Hdf5Tree = {
  root: Hdf5GroupNode
  nodeCount: number
  // Which safety limit(s) cut the walk short, so the UI can say why the tree is incomplete
  nodeLimitReached: boolean
  depthLimitReached: boolean
}

// Minimal structural view of the h5wasm entities this module touches, so the walker can be unit
// tested with plain fakes instead of the wasm runtime.
type H5Entity = { type?: string; target?: unknown; filename?: unknown; obj_path?: unknown }
type H5Attribute = { name: string; dtype: Dtype; shape: number[] | null; value: unknown }
type H5HasAttrs = { attrs: Record<string, H5Attribute> }
type H5Group = H5HasAttrs & {
  keys(): string[]
  get(name: string): object | null
  get_link?(path: string): string | null
}
type H5Dataset = H5HasAttrs & {
  dtype: Dtype
  shape: number[] | null
  metadata: { shape: number[] | null; maxshape: number[] | null; chunks: number[] | null }
  filters: Filter[]
}

const hasHdf5Signature = (bytes: Uint8Array): boolean => {
  for (let offset = 0; offset + HDF5_SIGNATURE.length <= bytes.length; ) {
    if (HDF5_SIGNATURE.every((b, i) => bytes[offset + i] === b)) return true
    offset = offset === 0 ? 512 : offset * 2
  }
  return false
}

const DTYPE_NAMES: Record<string, string> = {
  b: 'int8',
  B: 'uint8',
  h: 'int16',
  H: 'uint16',
  i: 'int32',
  I: 'uint32',
  q: 'int64',
  Q: 'uint64',
  e: 'float16',
  f: 'float32',
  d: 'float64',
}

// h5wasm dtypes (see metadata_to_dtype in h5wasm) are numpy-like strings ('<f', '>Q', '<c16',
// 'S10', 'A', 'Reference', 'unknown', ...), a [baseDtype, shape] tuple for array types, or a list
// of [name, dtype, shape?] members for compound types. Map them to readable names, falling back
// to the raw form for anything unrecognised.
const formatDtype = (dtype: Dtype): string => {
  if (typeof dtype === 'string') {
    const endian = dtype.startsWith('>') ? ' (big-endian)' : ''
    const scalar = /^[<>]([a-zA-Z])$/.exec(dtype)
    if (scalar && DTYPE_NAMES[scalar[1]]) return `${DTYPE_NAMES[scalar[1]]}${endian}`
    const complex = /^[<>]c(\d+)$/.exec(dtype)
    if (complex) return `complex${Number(complex[1]) * 8}${endian}`
    const str = /^([SA])(\d*)$/.exec(dtype)
    if (str) {
      const charset = str[1] === 'S' ? 'UTF-8' : 'ASCII'
      return str[2]
        ? `string (${charset}, ${str[2]} bytes)`
        : `string (${charset}, variable length)`
    }
    if (dtype === 'Reference') return 'object reference'
    if (dtype === 'RegionReference') return 'region reference'
    return dtype
  }
  if (Array.isArray(dtype)) {
    // Array type: [baseDtype, shape]
    if (
      dtype.length === 2 &&
      typeof dtype[0] === 'string' &&
      Array.isArray(dtype[1]) &&
      dtype[1].every((n) => typeof n === 'number')
    ) {
      return `${formatDtype(dtype[0])} array ${formatShape(dtype[1] as number[])}`
    }
    // Compound type: [[name, dtype, shape?], ...]
    const members = (dtype as unknown[]).map((member) => {
      if (!Array.isArray(member)) return String(member)
      const [name, memberDtype, shape] = member as [string, Dtype, number[] | undefined]
      const formatted = formatDtype(memberDtype)
      return `${name}: ${shape ? `${formatted} array ${formatShape(shape)}` : formatted}`
    })
    return `compound {${members.join(', ')}}`
  }
  return JSON.stringify(dtype)
}

// Reading .dtype throws in h5wasm for some types (e.g. unusual integer sizes); never let a single
// odd dataset break the whole tree.
const safeDtype = (read: () => Dtype): string => {
  try {
    return formatDtype(read())
  } catch {
    return 'unsupported'
  }
}

const formatShape = (shape: number[] | null | undefined): string => {
  if (shape === null || shape === undefined) return 'null'
  if (shape.length === 0) return 'scalar'
  return `(${shape.join(' × ')})`
}

const countElements = (shape: number[] | null): number =>
  shape === null ? 0 : shape.reduce((acc, n) => acc * n, 1)

const stringifyValue = (value: unknown): string => {
  if (typeof value === 'bigint') return value.toString()
  if (ArrayBuffer.isView(value) && !(value instanceof DataView)) {
    return `[${Array.from(value as unknown as ArrayLike<number | bigint>, (v) => String(v)).join(', ')}]`
  }
  if (Array.isArray(value)) return `[${value.map(stringifyValue).join(', ')}]`
  if (typeof value === 'string') return value
  return JSON.stringify(value) ?? String(value)
}

const readAttribute = (attr: H5Attribute): Hdf5Attribute => {
  const dtype = safeDtype(() => attr.dtype)
  const shape = attr.shape
  let value: string | null = null
  if (countElements(shape) <= HDF5_MAX_ATTR_ELEMENTS) {
    try {
      value = stringifyValue(attr.value)
      if (value.length > HDF5_MAX_ATTR_STRING_LENGTH) {
        value = `${value.substring(0, HDF5_MAX_ATTR_STRING_LENGTH)}…`
      }
    } catch {
      value = null
    }
  }
  return { name: attr.name, dtype, shape, value }
}

const readAttributes = (entity: H5HasAttrs): Hdf5Attribute[] => {
  try {
    return Object.values(entity.attrs).map(readAttribute)
  } catch {
    return []
  }
}

const formatFilter = (filter: Filter): string => {
  // Standard HDF5 filter ids; unknown/plugin filters (e.g. blosc 32001) are shown by name/id.
  const known: Record<number, string> = {
    1: 'gzip',
    2: 'shuffle',
    3: 'fletcher32',
    4: 'szip',
    5: 'nbit',
    6: 'scaleoffset',
  }
  return known[filter.id] ?? (filter.name || `filter ${filter.id}`)
}

const safeFilters = (ds: H5Dataset): string[] => {
  try {
    return ds.filters.map(formatFilter)
  } catch {
    return []
  }
}

const joinPath = (parent: string, name: string): string =>
  parent === '/' ? `/${name}` : `${parent}/${name}`

// Resolve a soft link target (absolute, or relative to the link's parent group) to an absolute
// path, collapsing '.' and '..' segments.
const resolveLinkTarget = (parentPath: string, target: string): string => {
  const base = target.startsWith('/') ? [] : parentPath.split('/').filter(Boolean)
  for (const segment of target.split('/')) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') base.pop()
    else base.push(segment)
  }
  return `/${base.join('/')}`
}

// HDF5 stores unlimited dimensions as H5S_UNLIMITED (2^64 - 1), which h5wasm surfaces as a huge
// float; normalise those to null.
const normaliseMaxshape = (maxshape: number[] | null): (number | null)[] | null =>
  maxshape === null ? null : maxshape.map((n) => (n > Number.MAX_SAFE_INTEGER ? null : n))

// Walk the file structure into a plain, serializable tree. Only metadata is read (plus small
// attribute values), never dataset contents, so compressed data with unsupported filters is fine.
const buildHdf5Tree = (
  file: H5Group,
  limits: { maxNodes?: number; maxDepth?: number } = {},
): Hdf5Tree => {
  const maxNodes = limits.maxNodes ?? HDF5_MAX_NODES
  const maxDepth = limits.maxDepth ?? HDF5_MAX_DEPTH
  let nodeCount = 1
  let nodeLimitReached = false
  let depthLimitReached = false

  const walkGroup = (group: H5Group, name: string, path: string, depth: number): Hdf5GroupNode => {
    let keys: string[] | null
    try {
      keys = group.keys()
    } catch {
      keys = null
    }
    const node: Hdf5GroupNode = {
      kind: 'group',
      name,
      path,
      attributes: readAttributes(group),
      children: [],
      memberCount: keys === null ? null : keys.length,
    }
    if (!keys || keys.length === 0) return node
    if (depth >= maxDepth) {
      node.truncated = true
      depthLimitReached = true
      return node
    }
    for (const key of keys) {
      if (nodeCount >= maxNodes) {
        node.truncated = true
        nodeLimitReached = true
        break
      }
      nodeCount++
      const childPath = joinPath(path, key)
      let child: Hdf5Node
      try {
        child = readChild(group, key, path, childPath, depth + 1)
      } catch {
        child = { kind: 'unknown', name: key, path: childPath }
      }
      node.children.push(child)
    }
    return node
  }

  // Soft links are listed as links rather than followed: following them can duplicate subtrees
  // or loop, and h5wasm's get() misreports broken soft links as groups, so detect them first.
  const readChild = (
    group: H5Group,
    key: string,
    parentPath: string,
    childPath: string,
    depth: number,
  ): Hdf5Node => {
    const linkTarget = group.get_link?.(childPath) ?? null
    if (linkTarget !== null) {
      const resolvedPath = resolveLinkTarget(parentPath, linkTarget)
      let broken = true
      try {
        broken = group.get(resolvedPath) === null
      } catch {
        broken = true
      }
      return {
        kind: 'softlink',
        name: key,
        path: childPath,
        target: linkTarget,
        resolvedPath,
        broken,
      }
    }
    return toNode(group.get(key), key, childPath, depth)
  }

  const toNode = (
    rawEntity: object | null,
    name: string,
    path: string,
    depth: number,
  ): Hdf5Node => {
    const entity = rawEntity as H5Entity | null
    switch (entity?.type) {
      case 'Group':
        return walkGroup(entity as unknown as H5Group, name, path, depth)
      case 'Dataset': {
        const ds = entity as unknown as H5Dataset
        const metadata = ds.metadata
        return {
          kind: 'dataset',
          name,
          path,
          attributes: readAttributes(ds),
          dtype: safeDtype(() => ds.dtype),
          shape: metadata.shape,
          maxshape: normaliseMaxshape(metadata.maxshape),
          chunks: metadata.chunks,
          filters: safeFilters(ds),
        }
      }
      case 'Datatype':
        return {
          kind: 'datatype',
          name,
          path,
          attributes: readAttributes(entity as unknown as H5HasAttrs),
        }
      case 'BrokenSoftLink':
        return { kind: 'softlink', name, path, target: String(entity.target), broken: true }
      case 'ExternalLink':
        return {
          kind: 'externallink',
          name,
          path,
          target: `${String(entity.filename)}:${String(entity.obj_path)}`,
        }
      default:
        return { kind: 'unknown', name, path }
    }
  }

  const root = walkGroup(file, '/', '/', 0)
  return { root, nodeCount, nodeLimitReached, depthLimitReached }
}

export type {
  Hdf5Attribute,
  Hdf5Node,
  Hdf5GroupNode,
  Hdf5DatasetNode,
  Hdf5DatatypeNode,
  Hdf5LinkNode,
  Hdf5Tree,
}

export { HDF5_MAX_NODES, HDF5_MAX_DEPTH, hasHdf5Signature, formatDtype, formatShape, buildHdf5Tree }
