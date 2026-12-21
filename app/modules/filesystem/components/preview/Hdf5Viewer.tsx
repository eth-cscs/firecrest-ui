/*************************************************************************
 Copyright (c) 2025, ETH Zurich. All rights reserved.

  Please, refer to the LICENSE file in the root directory.
  SPDX-License-Identifier: BSD-3-Clause
*************************************************************************/

import { useEffect, useState } from 'react'
import {
  ChevronDownIcon,
  ChevronRightIcon,
  CubeIcon,
  FolderIcon,
  FolderOpenIcon,
  LinkIcon,
  QuestionMarkCircleIcon,
  TableCellsIcon,
} from '@heroicons/react/24/outline'
// helpers
import {
  HDF5_MAX_DEPTH,
  HDF5_MAX_NODES,
  buildHdf5Tree,
  formatShape,
  hasHdf5Signature,
} from '~/modules/filesystem/helpers/hdf5-helper'
import type { Hdf5GroupNode, Hdf5Node, Hdf5Tree } from '~/modules/filesystem/helpers/hdf5-helper'

interface Hdf5ViewerProps {
  // Resource route serving the raw file bytes
  previewUrl: string
  // Called with the HTTP status (null for non-HTTP failures) and a user-facing message
  onError: (statusCode: number | null, message: string | null) => void
}

type LoadState = { status: 'loading' } | { status: 'ready'; tree: Hdf5Tree }

// Parse the file in the browser with h5wasm (HDF5 compiled to WebAssembly). The library is
// imported dynamically so its ~1 MB (gzipped) bundle is only fetched when an HDF5 file is
// actually previewed, and it never runs on the server.
const parseHdf5 = async (bytes: Uint8Array): Promise<Hdf5Tree> => {
  const h5wasmModule = await import('h5wasm')
  const h5wasm = h5wasmModule.default
  await h5wasm.ready
  // FS is only populated once the wasm module is ready
  const FS = h5wasmModule.FS
  if (!FS) throw new Error('HDF5 runtime failed to initialise')
  const tmpName = `/preview-${Date.now()}-${Math.random().toString(36).slice(2)}.h5`
  FS.writeFile(tmpName, bytes)
  try {
    const file = new h5wasm.File(tmpName, 'r')
    try {
      return buildHdf5Tree(file)
    } finally {
      file.close()
    }
  } finally {
    FS.unlink(tmpName)
  }
}

const findNode = (node: Hdf5Node, path: string): Hdf5Node | null => {
  if (node.path === path) return node
  if (node.kind !== 'group') return null
  for (const child of node.children) {
    const found = findNode(child, path)
    if (found) return found
  }
  return null
}

const NodeIcon = ({ node, expanded }: { node: Hdf5Node; expanded: boolean }) => {
  const className = 'h-4 w-4 shrink-0'
  switch (node.kind) {
    case 'group':
      return expanded ? (
        <FolderOpenIcon className={`${className} text-yellow-600`} />
      ) : (
        <FolderIcon className={`${className} text-yellow-600`} />
      )
    case 'dataset':
      return <TableCellsIcon className={`${className} text-blue-600`} />
    case 'datatype':
      return <CubeIcon className={`${className} text-purple-600`} />
    case 'softlink':
    case 'externallink':
      return <LinkIcon className={`${className} text-gray-500`} />
    default:
      return <QuestionMarkCircleIcon className={`${className} text-gray-400`} />
  }
}

interface TreeItemProps {
  node: Hdf5Node
  depth: number
  selectedPath: string
  expandedPaths: Set<string>
  onSelect: (path: string) => void
  onToggle: (path: string) => void
}

const TreeItem = ({
  node,
  depth,
  selectedPath,
  expandedPaths,
  onSelect,
  onToggle,
}: TreeItemProps) => {
  const isGroup = node.kind === 'group'
  const expanded = isGroup && expandedPaths.has(node.path)
  const selected = node.path === selectedPath
  return (
    <li>
      <div
        className={`flex items-center gap-1 pr-2 py-0.5 rounded cursor-pointer select-none ${
          selected ? 'bg-blue-100 text-blue-900' : 'hover:bg-gray-100'
        }`}
        style={{ paddingLeft: `${depth * 0.75 + 0.25}rem` }}
      >
        {isGroup && (node.children.length > 0 || node.truncated) ? (
          <button
            type='button'
            className='p-0.5 text-gray-500 hover:text-gray-800'
            onClick={() => onToggle(node.path)}
            aria-label={expanded ? `Collapse ${node.name}` : `Expand ${node.name}`}
            aria-expanded={expanded}
          >
            {expanded ? (
              <ChevronDownIcon className='h-3 w-3' />
            ) : (
              <ChevronRightIcon className='h-3 w-3' />
            )}
          </button>
        ) : (
          <span className='inline-block w-4' />
        )}
        <button
          type='button'
          className='flex items-center gap-1.5 min-w-0 text-left'
          onClick={() => onSelect(node.path)}
          onDoubleClick={() => isGroup && onToggle(node.path)}
        >
          <NodeIcon node={node} expanded={expanded} />
          <span className='truncate font-mono text-xs'>{node.name}</span>
          {node.kind === 'dataset' && (
            <span className='text-gray-400 text-xs whitespace-nowrap'>
              {formatShape(node.shape)}
            </span>
          )}
        </button>
      </div>
      {expanded && (
        <ul>
          {node.children.map((child) => (
            <TreeItem
              key={child.path}
              node={child}
              depth={depth + 1}
              selectedPath={selectedPath}
              expandedPaths={expandedPaths}
              onSelect={onSelect}
              onToggle={onToggle}
            />
          ))}
          {node.truncated && (
            <li
              className='text-gray-400 text-xs italic py-0.5'
              style={{ paddingLeft: `${(depth + 1) * 0.75 + 1.25}rem` }}
            >
              more entries not shown
            </li>
          )}
        </ul>
      )}
    </li>
  )
}

const DetailRow = ({ label, value }: { label: string; value: string }) => (
  <div className='grid grid-cols-3 gap-2 py-1.5 border-b border-gray-100 text-sm'>
    <dt className='text-gray-500'>{label}</dt>
    <dd className='col-span-2 font-mono text-xs break-all text-gray-800'>{value}</dd>
  </div>
)

// Members actually in the group; when the walk stopped early, also how many are listed.
const formatMemberCount = (node: Hdf5GroupNode): string => {
  if (node.memberCount === null) return 'unknown'
  if (!node.truncated) return String(node.memberCount)
  return `${node.memberCount.toLocaleString()} (${node.children.length.toLocaleString()} shown)`
}

// Name the limit(s) that cut the tree short, rather than a generic message.
const truncationMessage = (tree: Hdf5Tree): string | null => {
  const nodes = `${HDF5_MAX_NODES.toLocaleString()} objects`
  const depth = `${HDF5_MAX_DEPTH} levels deep`
  if (tree.nodeLimitReached && tree.depthLimitReached)
    return `This file is large and deeply nested: only the first ${nodes}, down to ${depth}, are shown.`
  if (tree.nodeLimitReached) return `This file is large: only the first ${nodes} are shown.`
  if (tree.depthLimitReached)
    return `This file is deeply nested: only objects down to ${depth} are shown.`
  return null
}

const KIND_LABELS: Record<Hdf5Node['kind'], string> = {
  group: 'Group',
  dataset: 'Dataset',
  datatype: 'Named datatype',
  softlink: 'Soft link',
  externallink: 'External link',
  unknown: 'Unknown object',
}

interface NodeDetailsProps {
  node: Hdf5Node
  // Navigate to a soft link's target, when it exists in the displayed tree
  onGoTo?: (path: string) => void
}

const NodeDetails = ({ node, onGoTo }: NodeDetailsProps) => {
  const attributes = 'attributes' in node ? node.attributes : []
  const kindLabel =
    node.kind === 'softlink' && node.broken ? 'Soft link (broken)' : KIND_LABELS[node.kind]
  return (
    <div className='flex flex-col gap-4'>
      <div>
        <div className='flex items-center gap-2'>
          <NodeIcon node={node} expanded={false} />
          <h2 className='font-semibold text-gray-800 break-all'>{node.name}</h2>
        </div>
        <p className='text-gray-500 text-xs mt-1'>{kindLabel}</p>
      </div>
      <dl>
        <DetailRow label='Path' value={node.path} />
        {node.kind === 'group' && <DetailRow label='Members' value={formatMemberCount(node)} />}
        {node.kind === 'dataset' && (
          <>
            <DetailRow label='Type' value={node.dtype} />
            <DetailRow label='Shape' value={formatShape(node.shape)} />
            {node.shape && node.shape.length > 0 && (
              <DetailRow
                label='Elements'
                value={node.shape.reduce((acc, n) => acc * n, 1).toLocaleString()}
              />
            )}
            {node.maxshape && (
              <DetailRow
                label='Max shape'
                value={`(${node.maxshape.map((n) => (n === null ? '∞' : n)).join(' × ')})`}
              />
            )}
            <DetailRow
              label='Layout'
              value={node.chunks ? `chunked ${formatShape(node.chunks)}` : 'contiguous'}
            />
            <DetailRow
              label='Filters'
              value={node.filters.length ? node.filters.join(', ') : 'none'}
            />
          </>
        )}
        {(node.kind === 'softlink' || node.kind === 'externallink') && (
          <DetailRow label='Target' value={node.target} />
        )}
      </dl>
      {node.kind === 'softlink' && !node.broken && node.resolvedPath && onGoTo && (
        <button
          type='button'
          className='self-start text-sm text-blue-600 hover:text-blue-800 hover:underline'
          onClick={() => onGoTo(node.resolvedPath as string)}
        >
          Go to target
        </button>
      )}
      <div>
        <h3 className='text-sm font-semibold text-gray-700 mb-1'>
          Attributes <span className='text-gray-400 font-normal'>({attributes.length})</span>
        </h3>
        {attributes.length === 0 ? (
          <p className='text-gray-400 text-xs'>No attributes</p>
        ) : (
          <div className='overflow-x-auto'>
            <table className='min-w-full text-xs'>
              <thead>
                <tr className='text-left text-gray-500 border-b border-gray-200'>
                  <th className='py-1 pr-3 font-medium'>Name</th>
                  <th className='py-1 pr-3 font-medium'>Value</th>
                  <th className='py-1 font-medium'>Type</th>
                </tr>
              </thead>
              <tbody>
                {attributes.map((attr) => (
                  <tr key={attr.name} className='border-b border-gray-100 align-top'>
                    <td className='py-1 pr-3 font-mono text-gray-800 break-all'>{attr.name}</td>
                    <td className='py-1 pr-3 font-mono text-gray-800 break-all whitespace-pre-wrap'>
                      {attr.value ?? (
                        <span className='text-gray-400 italic'>
                          {formatShape(attr.shape)} — too large to display
                        </span>
                      )}
                    </td>
                    <td className='py-1 text-gray-500 whitespace-nowrap'>
                      {attr.dtype}
                      {attr.shape && attr.shape.length > 0 && ` ${formatShape(attr.shape)}`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}

export default function Hdf5Viewer({ previewUrl, onError }: Hdf5ViewerProps) {
  const [state, setState] = useState<LoadState>({ status: 'loading' })
  const [selectedPath, setSelectedPath] = useState('/')
  const [expandedPaths, setExpandedPaths] = useState<Set<string>>(new Set(['/']))

  useEffect(() => {
    const controller = new AbortController()
    const load = async () => {
      const res = await fetch(previewUrl, { signal: controller.signal })
      if (!res.ok) {
        let statusCode = res.status
        try {
          const data = await res.json()
          statusCode = data?.error?.statusCode ?? res.status
        } catch {
          // non-JSON error body: keep the HTTP status
        }
        onError(statusCode, null)
        return
      }
      const bytes = new Uint8Array(await res.arrayBuffer())
      if (!hasHdf5Signature(bytes)) {
        onError(null, 'This file does not look like a valid HDF5 file.')
        return
      }
      const tree = await parseHdf5(bytes)
      if (controller.signal.aborted) return
      setState({ status: 'ready', tree })
    }
    load().catch((error) => {
      if (controller.signal.aborted) return
      console.error('HDF5 preview failed', error)
      onError(
        null,
        'The HDF5 file could not be read. It may be corrupted or use unsupported features.',
      )
    })
    return () => controller.abort()
    // onError is intentionally excluded: the file is loaded once per URL
  }, [previewUrl])

  if (state.status === 'loading') {
    return (
      <div className='flex flex-1 items-center justify-center text-gray-500 text-sm gap-2'>
        <div className='h-5 w-5 animate-spin rounded-full border-2 border-gray-300 border-t-blue-600' />
        Reading HDF5 structure…
      </div>
    )
  }

  const { tree } = state
  const selectedNode = findNode(tree.root, selectedPath) ?? tree.root
  const truncation = truncationMessage(tree)
  // Select a node by path and expand all its ancestors so it is visible in the tree
  const goTo = (path: string) => {
    if (!findNode(tree.root, path)) return
    setExpandedPaths((prev) => {
      const next = new Set(prev)
      const segments = path.split('/').filter(Boolean)
      for (let i = 0; i < segments.length; i++) {
        next.add(`/${segments.slice(0, i).join('/')}`)
      }
      return next
    })
    setSelectedPath(path)
  }
  const toggle = (path: string) =>
    setExpandedPaths((prev) => {
      const next = new Set(prev)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })

  return (
    <div className='flex flex-1 flex-col min-h-0'>
      {truncation && (
        <div className='px-4 py-1.5 bg-yellow-50 border-b border-yellow-200 text-yellow-800 text-xs'>
          {truncation}
        </div>
      )}
      <div className='flex flex-1 flex-col sm:flex-row min-h-0'>
        <nav
          aria-label='HDF5 structure'
          className='sm:w-1/2 max-h-[45%] sm:max-h-none overflow-auto border-b sm:border-b-0 sm:border-r border-gray-200 p-2'
        >
          <ul>
            <TreeItem
              node={tree.root}
              depth={0}
              selectedPath={selectedNode.path}
              expandedPaths={expandedPaths}
              onSelect={setSelectedPath}
              onToggle={toggle}
            />
          </ul>
        </nav>
        <section className='flex-1 overflow-auto p-4'>
          <NodeDetails
            node={selectedNode}
            onGoTo={
              selectedNode.kind === 'softlink' &&
              selectedNode.resolvedPath &&
              findNode(tree.root, selectedNode.resolvedPath)
                ? goTo
                : undefined
            }
          />
        </section>
      </div>
    </div>
  )
}
