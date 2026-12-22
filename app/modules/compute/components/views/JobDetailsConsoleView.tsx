/*************************************************************************
 Copyright (c) 2025, ETH Zurich. All rights reserved.

  Please, refer to the LICENSE file in the root directory.
  SPDX-License-Identifier: BSD-3-Clause
*************************************************************************/

import { Link, useParams, useSearchParams } from 'react-router'
import React, { useEffect, useLayoutEffect, useRef, useMemo, useState } from 'react'
import {
  ArrowDownCircleIcon,
  Bars3BottomLeftIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  ChevronDoubleUpIcon,
  ChevronDoubleDownIcon,
  XMarkIcon,
  SignalIcon,
  QueueListIcon,
  PauseIcon,
  PlayIcon,
} from '@heroicons/react/24/outline'
// types
import type { System } from '~/types/api-status'
import { GetOpsTailResponse, GetOpsLsResponse, File } from '~/types/api-filesystem'
import { GetJobResponse, Job, JobMetadata, JobStateStatus } from '~/types/api-job'
// helpers
import { classNames } from '~/helpers/class-helper'
import { formatTime } from '~/helpers/time-helper'
import { nidStringToArray } from '~/helpers/nid-parser'
import { formatDateTimeFromTimestamp } from '~/helpers/date-helper'
import { jobCanBeCanceled } from '~/modules/compute/helpers/status-helper'
import {
  ByteAnchor,
  DEFAULT_BYTES_PER_LINE,
  LINE_HEIGHT_PX,
  LineMetrics,
  MIN_LINES_FOR_ESTIMATE,
  PRE_PADDING_Y_PX,
  anchorForScrollTop,
  buildLineIndex,
  computeLayout,
  isViewportOutsideWindow,
  measuredLineMetrics,
  scrollTopForAnchor,
} from '~/modules/compute/helpers/windowed-scroll-helper'
// badges
import LabelBadge, { LabelColor } from '~/components/badges/LabelBadge'
import JobStateBadge from '~/modules/compute/components/badges/JobStateBadge'
// lists
import { AttributesList, AttributesListItem } from '~/components/lists/AttributesList'
// buttons
import JobResubmitButton from '~/modules/compute/components/buttons/JobResubmitButton'
// dialogs
import JobCancelDialog from '~/modules/compute/components/dialogs/JobCancelDialog'
import DownloadDialog from '~/modules/filesystem/components/dialogs/DownloadDialog'
// apis
import { getLocalJob } from '~/apis/compute-api'
import { getLocalOpsTail, getLocalOpsLs } from '~/apis/filesystem-api'
import { isMaintenanceResponse, getMaintenanceMessage } from '~/apis/api'
// grafana
import EmbedPanelGrafana from '~/modules/compute/components/grafana/EmbedPanelGrafana'
// hooks
import {
  useWindowedFileView,
  UseWindowedFileViewResult,
} from '~/modules/compute/hooks/useWindowedFileView'

// contexts
import { useMaintenance } from '~/contexts/MaintenanceContext'

interface JobDetailsPanelProps {
  job?: Job
  jobMetadata?: JobMetadata
  system?: System
  stdoutFile?: File
  stderrFile?: File
}

const JobDetailsPanel: React.FC<JobDetailsPanelProps> = ({
  job,
  jobMetadata,
  system,
  stdoutFile,
  stderrFile,
}) => {
  const [cancelDialogOpen, setCancelDialogOpen] = useState(false)
  const [stdoutDownloadDialogOpen, setStdoutDownloadDialogOpen] = useState(false)
  const [stderrDownloadDialogOpen, setStderrDownloadDialogOpen] = useState(false)
  // From the URL, not the Group context: on a fresh load (e.g. a job opened in a new tab) the
  // context briefly falls back to the first group.
  const { accountName } = useParams()

  const handleStdoutDownload = () => {
    setStdoutDownloadDialogOpen(true)
  }
  const handleStderrDownload = () => {
    setStderrDownloadDialogOpen(true)
  }

  return (
    <>
      <JobCancelDialog
        job={job!}
        system={system?.name!}
        account={accountName ?? ''}
        open={cancelDialogOpen}
        onClose={() => setCancelDialogOpen(false)}
      />
      {/* Hidden when neither button applies, as before there was more than the cancel one. */}
      <div className='mt-2 mb-4 flex justify-end gap-2 empty:hidden'>
        <JobResubmitButton
          job={job}
          jobMetadata={jobMetadata}
          systemName={system?.name}
          className='flex items-center gap-1.5 rounded-md border border-gray-300 px-3 py-1.5 bg-white text-sm font-semibold text-gray-700 shadow-sm hover:bg-gray-50'
          iconClassName='w-4 h-4'
        />
        {job && jobCanBeCanceled(job) && (
          <button
            className='flex items-center gap-1.5 rounded-md border px-3 py-1.5 bg-red-600 text-sm font-semibold text-white shadow-sm hover:bg-red-500'
            onClick={() => setCancelDialogOpen(true)}
          >
            <XMarkIcon className='w-4 h-4' />
            Cancel job
          </button>
        )}
      </div>

      <h3 className='font-semibold mb-3'>Job details</h3>
      <AttributesList>
        <AttributesListItem label='Job ID'>#{job?.jobId}</AttributesListItem>
        <AttributesListItem label='Name'>{job?.name}</AttributesListItem>
        <AttributesListItem label='Status'>
          {job?.status && <JobStateBadge status={job?.status} />}
        </AttributesListItem>
        <AttributesListItem label='Submitted by'>
          <LabelBadge color={LabelColor.BLUE}>{job?.user}</LabelBadge>
        </AttributesListItem>
        <AttributesListItem label='Account'>
          {job?.account !== '' ? (
            <LabelBadge color={LabelColor.BLUE}>{job?.account}</LabelBadge>
          ) : (
            <LabelBadge color={LabelColor.GRAY}>undefined</LabelBadge>
          )}
        </AttributesListItem>
      </AttributesList>

      <h3 className='font-semibold mb-3 mt-9'>Execution times</h3>
      <AttributesList>
        <AttributesListItem label='Start time'>
          {formatDateTimeFromTimestamp({ timestamp: job?.time.start })}
        </AttributesListItem>
        <AttributesListItem label='End time'>
          {formatDateTimeFromTimestamp({ timestamp: job?.time.end })}
        </AttributesListItem>
        <AttributesListItem label='Execution time'>
          {formatTime({ time: job?.time.elapsed })}
        </AttributesListItem>
      </AttributesList>

      <h3 className='font-semibold mb-3 mt-9'>Files</h3>
      <AttributesList>
        <AttributesListItem label='StdOut'>
          <div className='flex flex-col gap-2 min-w-0'>
            <div className='flex-1 min-w-0 break-words'>{jobMetadata?.standardOutput || 'N/A'}</div>

            {stdoutFile && (
              <>
                <DownloadDialog
                  system={system?.name || ''}
                  file={stdoutFile}
                  accountName={accountName || ''}
                  downloadLimit={
                    system?.dataOperation?.max_ops_file_size || Number.MAX_SAFE_INTEGER
                  }
                  open={stdoutDownloadDialogOpen}
                  onClose={() => setStdoutDownloadDialogOpen(false)}
                />
                <button
                  onClick={handleStdoutDownload}
                  title='Download STDOUT log'
                  className='w-8 h-8 flex items-center justify-center rounded-md border text-white bg-blue-700 hover:bg-blue-500'
                >
                  <ArrowDownCircleIcon className='w-6 h-6' />
                </button>
              </>
            )}
          </div>
        </AttributesListItem>
        <AttributesListItem label='StdErr'>
          <div className='flex flex-col gap-2 min-w-0'>
            <div className='flex-1 min-w-0 break-words'>{jobMetadata?.standardError || 'N/A'}</div>
            {stderrFile && (
              <>
                <DownloadDialog
                  system={system?.name || ''}
                  file={stderrFile}
                  accountName={accountName || ''}
                  downloadLimit={
                    system?.dataOperation?.max_ops_file_size || Number.MAX_SAFE_INTEGER
                  }
                  open={stderrDownloadDialogOpen}
                  onClose={() => setStderrDownloadDialogOpen(false)}
                />
                <button
                  onClick={handleStderrDownload}
                  title='Download STDErr log'
                  className='w-8 h-8 flex items-center justify-center rounded-md border text-white bg-blue-700 hover:bg-blue-500'
                >
                  <ArrowDownCircleIcon className='w-6 h-6' />
                </button>
              </>
            )}
          </div>
        </AttributesListItem>
        <AttributesListItem label='StdIn'>
          <div className='flex-1 min-w-0 break-words'>{jobMetadata?.standardInput || 'N/A'}</div>
        </AttributesListItem>
        <AttributesListItem label='Working directory'>
          <div className='flex-1 min-w-0 break-words'>{job?.workingDirectory || 'N/A'}</div>
        </AttributesListItem>
      </AttributesList>

      <h3 className='font-semibold mb-3 mt-9'>System and resource details</h3>
      <AttributesList>
        <AttributesListItem label='System name'>
          <LabelBadge color={LabelColor.YELLOW}>{system?.name}</LabelBadge>
        </AttributesListItem>
        <AttributesListItem label='Cluster'>
          <LabelBadge color={LabelColor.YELLOW}>{job?.cluster}</LabelBadge>
        </AttributesListItem>
        <AttributesListItem label='Nodes'>{job?.nodes}</AttributesListItem>
        <AttributesListItem label='Partition'>{job?.partition}</AttributesListItem>
      </AttributesList>
    </>
  )
}

interface JobDetailCenterProps {
  job?: Job
  jobMetadata?: JobMetadata
  system?: System
  activeTab: OutputTabId
  stdout?: string
  stdoutFile?: File
  stdin?: string
  stderr?: string
  stderrFile?: File
  script?: string
  dashboards?: GrafanaDashboard[]
  onChangeTab: (id: OutputTabId) => void
  logMode: LogMode
  logViewModeEnabled: boolean
  onChangeLogMode: (mode: LogMode) => void
  tailPaused: boolean
  onToggleTailPaused: () => void
  stdoutView: UseWindowedFileViewResult
  stderrView: UseWindowedFileViewResult
}

const JobDetailCenter: React.FC<JobDetailCenterProps> = ({
  job,
  jobMetadata,
  system,
  activeTab,
  stdout,
  stdoutFile,
  stdin,
  stderr,
  stderrFile,
  script,
  dashboards,
  onChangeTab,
  logMode,
  logViewModeEnabled,
  onChangeLogMode,
  tailPaused,
  onToggleTailPaused,
  stdoutView,
  stderrView,
}) => {
  const [detailsOpen, setDetailsOpen] = useState(true)
  if (!dashboards || dashboards.length === 0) {
    OUTPUT_TABS.find((t) => t.id === 'resources')!.enabled = false
  }
  const isLogTab = activeTab === 'stdout' || activeTab === 'stderr'
  // A finished job's log is static - there's nothing left to tail, so Live/Pause has no meaning
  // and showing it (especially the green "Live" dot) would be misleading.
  const isJobActive =
    !!job && ![JobStateStatus.COMPLETED, JobStateStatus.FAILED].includes(job.status.state)
  return (
    <div
      className='flex-1 min-h-0 min-w-0 rounded-xl border bg-white shadow-sm m-6 pt-2'
      style={{ marginTop: '20px' }}
    >
      <div className='flex items-center justify-between bg-white p-4 px-3 py-2 shrink-0 z-9 '>
        <select
          name='datasource'
          value={activeTab}
          onChange={(e) => onChangeTab(e.target.value)}
          className='flex-none w-64 border-gray-300 focus:border-blue-300 focus:ring-blue-300 rounded-md border py-2 px-3 shadow-sm sm:text-sm focus:outline-none'
        >
          <option value='stdout'>Job StdOut</option>
          <option value='stderr'>Job StdErr</option>
          <option value='stdin'>Job StdIn</option>
          <option value='script'>Job Script</option>
          {dashboards && dashboards.length > 0 && <option value='resources'>Dashboards</option>}
        </select>
        {/* Only offered when the backend supports /ops/view (JOB_LOG_VIEW_MODE_ENABLED) */}
        {logViewModeEnabled && (
          <div className='flex items-center gap-3'>
            <div className='flex items-center rounded-lg border overflow-hidden'>
              <button
                type='button'
                onClick={() => onChangeLogMode('tail')}
                disabled={!isLogTab}
                data-active={logMode === 'tail'}
                title='Show the last lines of the file and keep following new output as it arrives'
                className='flex items-center gap-1.5 px-3 py-2 text-sm font-medium disabled:opacity-40 disabled:cursor-not-allowed data-[active=true]:bg-neutral-900 data-[active=true]:text-white'
              >
                <SignalIcon className='h-4 w-4' />
                Tail
              </button>
              <button
                type='button'
                onClick={() => onChangeLogMode('view')}
                disabled={!isLogTab}
                data-active={logMode === 'view'}
                title='Page through the file in windows instead of downloading it whole - better suited to large files'
                className='flex items-center gap-1.5 px-3 py-2 text-sm font-medium border-l disabled:opacity-40 disabled:cursor-not-allowed data-[active=true]:bg-neutral-900 data-[active=true]:text-white'
              >
                <QueueListIcon className='h-4 w-4' />
                View
              </button>
            </div>
          </div>
        )}
      </div>
      <div className='min-w-0 min-h-[50vh] pt-4 flex flex-col lg:h-full lg:min-h-0'>
        {activeTab === 'stdout' &&
          (logMode === 'tail' ? (
            <ConsolePane
              content={stdout}
              tailPaused={tailPaused}
              onToggleTailPaused={onToggleTailPaused}
              isJobActive={isJobActive}
            />
          ) : (
            <WindowedConsolePane
              view={stdoutView}
              tailPaused={tailPaused}
              onToggleTailPaused={onToggleTailPaused}
              isJobActive={isJobActive}
            />
          ))}
        {activeTab === 'stdin' && <ConsolePane content={stdin} />}
        {activeTab === 'stderr' &&
          (logMode === 'tail' ? (
            <ConsolePane
              content={stderr}
              tailPaused={tailPaused}
              onToggleTailPaused={onToggleTailPaused}
              isJobActive={isJobActive}
            />
          ) : (
            <WindowedConsolePane
              view={stderrView}
              tailPaused={tailPaused}
              onToggleTailPaused={onToggleTailPaused}
              isJobActive={isJobActive}
            />
          ))}
        {activeTab === 'script' && <ConsolePane content={script} />}
        {activeTab === 'resources' && dashboards && dashboards.length > 0 && (
          <ResourcesPaneMulti job={job!} dashboards={dashboards} title='Resources' />
        )}
      </div>
      <aside className='w-full border-t bg-white mt-6 lg:fixed lg:right-0 lg:top-16 lg:bottom-12 lg:w-[30rem] lg:mt-0 lg:border-t-0 lg:border-l lg:overflow-y-auto'>
        <button
          type='button'
          className='flex w-full items-center justify-between p-4 text-left font-semibold lg:hidden'
          onClick={() => setDetailsOpen((open) => !open)}
          aria-expanded={detailsOpen}
        >
          <span>Job details</span>
          <ChevronDownIcon
            className={classNames('h-5 w-5 transition-transform', detailsOpen ? 'rotate-180' : '')}
            aria-hidden='true'
          />
        </button>
        <div className={classNames(detailsOpen ? 'block' : 'hidden', 'p-4 lg:block')}>
          <JobDetailsPanel
            job={job}
            jobMetadata={jobMetadata}
            system={system}
            stdoutFile={stdoutFile}
            stderrFile={stderrFile}
          />
        </div>
      </aside>
    </div>
  )
}

// Parses a URL search param as a byte offset/size for the windowed view's shareable-link state -
// anything malformed or out of range returns null so the caller falls back to its own default
// (e.g. anchoring at the live end) rather than acting on garbage.
const parsePositiveInt = (
  raw: string | null,
  { allowZero = true }: { allowZero?: boolean } = {},
) => {
  if (raw === null) return null
  const n = Number(raw)
  if (!Number.isFinite(n) || !Number.isInteger(n)) return null
  if (allowZero ? n < 0 : n <= 0) return null
  return n
}

// Rewrites the address bar's query string in place via the raw History API, deliberately
// bypassing react-router's useSearchParams setter. This route has no shouldRevalidate override,
// so react-router's default behaviour re-runs the whole route loader (refetching job/metadata/
// systems) on every navigation - including a searchParams-only one. That's fine for the rare,
// user-initiated tab/mode change, but the shareable-window offset/size updates on every settled
// scroll (see WindowedConsolePane below), and doing that through the router created a genuine
// feedback loop in testing: each update revalidated the loader, which remounted this component,
// whose own mount effect then rewrote the params again, triggering another revalidation, forever -
// observed hammering the backend continuously. history.replaceState only changes what's displayed
// in the address bar; it never touches the router, so it can't cause any of that.
const replaceUrlSearchParams = (mutate: (params: URLSearchParams) => void) => {
  if (typeof window === 'undefined') return
  const params = new URLSearchParams(window.location.search)
  mutate(params)
  const query = params.toString()
  window.history.replaceState(
    null,
    '',
    `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`,
  )
}

// Normalizes line endings the same way for both the tail-based and windowed-view console panes.
const cleanConsoleContent = (content?: string): string | null => {
  if (!content) return null
  return content
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => {
      const parts = line.split('\r')
      return parts[parts.length - 1]
    })
    .join('\n')
}

// Shared by ConsolePane's and WindowedConsolePane's header rows so both panes come out exactly
// the same height regardless of which mode is active. overflow-x-auto is a safety net for very
// narrow viewports - whitespace-nowrap on the buttons below is what actually keeps the row a
// single line in the first place (without it, a button's own label text wraps to two lines
// before the row would ever need to scroll, growing the row's height either way).
const CONSOLE_TOOLBAR_ROW_CLASS =
  'flex items-center justify-between gap-2 border-b bg-white px-3 py-2 shrink-0 text-sm text-neutral-600 overflow-x-auto'
// The paging buttons' text labels only fit next to the mode's other controls on a wide screen;
// below that the buttons are icon-only (each keeps its label as tooltip and accessible name), so
// the toolbar doesn't have to scroll sideways on a laptop.
const CONSOLE_TOOLBAR_LABEL_CLASS = 'hidden min-[1700px]:inline'
const CONSOLE_TOOLBAR_BUTTON_CLASS =
  'flex items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 py-2 text-sm font-medium hover:bg-neutral-50 disabled:opacity-40 disabled:cursor-not-allowed shrink-0'

interface LiveTailingControlProps {
  tailPaused: boolean
  onToggleTailPaused: () => void
  // True once the job has finished - there's nothing left to tail, so the toggle is disabled
  // rather than removed, so the toolbar row keeps the same height/layout as an active job's
  // (removing the whole control instead would make Tail and View mode's panes come out different
  // sizes for a finished job, but not for a running one).
  disabled?: boolean
}

// Shared by ConsolePane's and WindowedConsolePane's header rows - always grouped together (the
// dot/label right next to the button it explains) so both panes read the same way regardless of
// mode.
const LiveTailingControl: React.FC<LiveTailingControlProps> = ({
  tailPaused,
  onToggleTailPaused,
  disabled,
}) => (
  <div className='flex items-center gap-3'>
    <div className='flex items-center gap-1.5 whitespace-nowrap shrink-0'>
      <span
        className={classNames(
          'inline-block h-2 w-2 rounded-full',
          disabled || tailPaused ? 'bg-neutral-400' : 'bg-green-500',
        )}
        aria-hidden='true'
      />
      {disabled ? 'Static' : tailPaused ? 'Paused' : 'Live'}
    </div>
    <button
      type='button'
      onClick={onToggleTailPaused}
      disabled={disabled}
      className={CONSOLE_TOOLBAR_BUTTON_CLASS}
      title={disabled ? 'This job has finished - there is nothing left to tail' : undefined}
    >
      {tailPaused ? <PlayIcon className='h-4 w-4' /> : <PauseIcon className='h-4 w-4' />}
      {tailPaused ? 'Resume tailing' : 'Pause tailing'}
    </button>
  </div>
)

interface ConsolePaneProps {
  content?: string
  // Only provided for the stdout/stderr tabs - when omitted, this pane skips the header row
  // entirely (e.g. StdIn/Script tabs, where live tailing doesn't apply).
  tailPaused?: boolean
  onToggleTailPaused?: () => void
  isJobActive?: boolean
}

const ConsolePane: React.FC<ConsolePaneProps> = ({
  content,
  tailPaused,
  onToggleTailPaused,
  isJobActive,
}) => {
  const scrollerRef = useRef<HTMLDivElement | null>(null)
  // The "was I already near the bottom" check below is unsatisfiable on the very first render -
  // scrollTop starts at 0, so with more than a screenful of content it always reads as "not near
  // bottom" and the initial tail never actually lands at the bottom. Force it once.
  const hasScrolledOnceRef = useRef(false)

  const cleanedContent = useMemo(() => cleanConsoleContent(content), [content])

  useEffect(() => {
    const el = scrollerRef.current
    if (!el) return
    if (!hasScrolledOnceRef.current && cleanedContent) {
      el.scrollTop = el.scrollHeight
      hasScrolledOnceRef.current = true
      return
    }
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80
    if (nearBottom) el.scrollTop = el.scrollHeight
  }, [cleanedContent])

  return (
    <section className='flex-1 min-h-0 flex flex-col'>
      {onToggleTailPaused && (
        <div className={CONSOLE_TOOLBAR_ROW_CLASS}>
          <div />
          <LiveTailingControl
            tailPaused={!!tailPaused}
            onToggleTailPaused={onToggleTailPaused}
            disabled={!isJobActive}
          />
        </div>
      )}
      <div
        ref={scrollerRef}
        className='flex-1 min-h-0 bg-black text-neutral-100 font-mono text-[12px] leading-5 overflow-auto'
      >
        <pre className='px-3 py-2 whitespace-pre-wrap'>
          {cleanedContent || '# No data available'}
        </pre>
      </div>
    </section>
  )
}

// Index in `text` at which each line starts - the rendered text's counterpart to buildLineIndex's
// byte offsets, used to find a line in the DOM.
const charLineStarts = (text: string): Int32Array => {
  let count = 1
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) count++
  const starts = new Int32Array(count)
  let line = 1
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) starts[line++] = i + 1
  return starts
}

// Within this many px of the bottom counts as "following the live end".
const FOLLOW_EPSILON_PX = 80
// How long a scrollbar drag must rest in an unloaded region before a window is fetched there.
const JUMP_DEBOUNCE_MS = 150

interface WindowedConsolePaneProps {
  view: UseWindowedFileViewResult
  // Shared with ConsolePane's tail-mode polling: pausing stops auto-refresh while anchored at
  // EOF (only time this view auto-updates), same "follow the live log" toggle either way.
  tailPaused: boolean
  onToggleTailPaused: () => void
  // Hides the Live/Pause control once the job has finished - a finished job's log is static, so
  // there's nothing to tail and the auto-refresh this toggles never runs anyway (see
  // viewAutoRefreshIntervalMs).
  isJobActive: boolean
}

// Byte-windowed counterpart to ConsolePane, backed by useWindowedFileView. Only a window of the
// file is ever rendered, but the scroller is sized for the *whole* file: blank spacers above and
// below the window stand in for the unloaded bytes (height estimated from the window's average line
// length), so the scrollbar thumb always reflects where the window sits in the file and stays put
// as the user pages. Scroll position is tracked as a byte anchor (the file offset of the line at
// the viewport top), not a pixel value, so whenever the window changes - pages prepended/appended,
// far end trimmed, estimate refined - the same line is put back under the viewport. See
// helpers/windowed-scroll-helper.ts for the geometry. Long lines wrap by default; where each line
// then sits is measured from the rendered text. With wrapping switched off every line is one
// fixed-height row and long lines scroll horizontally.
const WindowedConsolePane: React.FC<WindowedConsolePaneProps> = ({
  view,
  tailPaused,
  onToggleTailPaused,
  isJobActive,
}) => {
  const {
    content,
    fileSize,
    loading,
    loadingReplace,
    loadingEarlier,
    loadingLater,
    error,
    notFound,
    ready,
    bufferStart,
    bufferEnd,
    pageSizeBytes,
    initialAnchor,
    loadWindowAt,
    loadEarlier,
    loadLater,
    jumpToEnd,
    jumpToStart,
  } = view
  const scrollerRef = useRef<HTMLDivElement | null>(null)
  const preRef = useRef<HTMLPreElement | null>(null)
  const [wrap, setWrap] = useState(true)
  // Rendered height of the window's text, tracked while wrapping (it can't be derived from the
  // line count then, and changes with the pane's width).
  const [measuredPx, setMeasuredPx] = useState<number | null>(null)

  const cleanedContent = useMemo(() => cleanConsoleContent(content), [content])
  const cleanedLineStarts = useMemo(() => charLineStarts(cleanedContent ?? ''), [cleanedContent])
  const lineIndex = useMemo(() => buildLineIndex(content), [content])
  const lines = lineIndex.length
  const windowPx = wrap && measuredPx !== null ? measuredPx : undefined
  // Kept across windows (only replaced once a window has enough lines to average over), so the
  // estimate - and with it the spacer sizes - doesn't wobble as small windows come and go.
  const bytesPerLineRef = useRef(DEFAULT_BYTES_PER_LINE)
  const bytesPerLine = useMemo(() => {
    if (lines >= MIN_LINES_FOR_ESTIMATE && bufferStart !== null && bufferEnd !== null) {
      const bytes = bufferEnd - bufferStart
      // Wrapped rows, not lines, are what take up height when wrapping.
      const rows =
        windowPx !== undefined
          ? Math.max(lines, (windowPx - 2 * PRE_PADDING_Y_PX) / LINE_HEIGHT_PX)
          : lines
      if (bytes > 0) bytesPerLineRef.current = bytes / rows
    }
    return bytesPerLineRef.current
  }, [bufferStart, bufferEnd, lines, windowPx])
  const layout = useMemo(
    () =>
      computeLayout({
        bufferStart: bufferStart ?? 0,
        bufferEnd: bufferEnd ?? 0,
        fileSize,
        lines,
        bytesPerLine,
        windowPx,
      }),
    [bufferStart, bufferEnd, fileSize, lines, bytesPerLine, windowPx],
  )

  // Latest render's values for the event handlers, timers and layout effect below - they are
  // created once (or capture an old render) but must always read current geometry and actions.
  const latestRef = useRef({
    layout,
    lineIndex,
    cleanedLineStarts,
    wrap,
    ready,
    bufferStart,
    bufferEnd,
    fileSize,
    pageSizeBytes,
    notFound,
    busy: loadingReplace || loadingEarlier || loadingLater,
    actions: { loadWindowAt, loadEarlier, loadLater },
  })
  latestRef.current = {
    layout,
    lineIndex,
    cleanedLineStarts,
    wrap,
    ready,
    bufferStart,
    bufferEnd,
    fileSize,
    pageSizeBytes,
    notFound,
    busy: loadingReplace || loadingEarlier || loadingLater,
    actions: { loadWindowAt, loadEarlier, loadLater },
  }

  // What the user is looking at, in file terms - restored after every window/layout change.
  const anchorRef = useRef<ByteAnchor | null>(null)
  // True while the viewport sits at the live end of the file; keeps following auto-refresh growth.
  const followRef = useRef(false)
  // Set right before Load top / Load bottom replace the window, to land at the matching edge.
  const pendingJumpRef = useRef<'start' | 'end' | null>(null)
  const initializedRef = useRef(false)
  const jumpTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Where each line sits when wrapping, read from the rendered text: a line's top is the row its
  // first character landed on. Undefined when not wrapping (the fixed-row default applies).
  const getMetrics = (): LineMetrics | undefined => {
    const pre = preRef.current
    const node = pre?.firstChild
    const s = latestRef.current
    if (!s.wrap || !pre || !node || node.nodeType !== Node.TEXT_NODE) return undefined
    const starts = s.cleanedLineStarts
    const length = (node as Text).length
    if (starts[starts.length - 1] > length) return undefined
    const range = document.createRange()
    const preTop = pre.getBoundingClientRect().top
    const rowOfChar = (index: number): number => {
      range.setStart(node, index)
      range.setEnd(node, index + 1)
      const rect = range.getClientRects()[0] ?? range.getBoundingClientRect()
      const middle = (rect.top + rect.bottom) / 2 - preTop - PRE_PADDING_Y_PX
      return Math.max(0, Math.floor(middle / LINE_HEIGHT_PX))
    }
    const isEmptyLine = (line: number) =>
      starts[line] >= length || (line + 1 < starts.length && starts[line + 1] - starts[line] === 1)
    const rows = new Map<number, number>()
    const rowOfLine = (line: number): number => {
      const known = rows.get(line)
      if (known !== undefined) return known
      let row: number
      if (!isEmptyLine(line)) {
        row = rowOfChar(starts[line])
      } else {
        // An empty line has no character to measure: count down from the end of the nearest
        // line above it that has one.
        let above = line - 1
        while (above >= 0 && isEmptyLine(above)) above--
        row = above < 0 ? line : rowOfChar(starts[above + 1] - 2) + (line - above)
      }
      rows.set(line, row)
      return row
    }
    return measuredLineMetrics(
      starts.length,
      (line) => PRE_PADDING_Y_PX + rowOfLine(line) * LINE_HEIGHT_PX,
    )
  }

  const captureAnchor = () => {
    const el = scrollerRef.current
    const s = latestRef.current
    if (!el || !s.ready || s.bufferEnd === null) return
    anchorRef.current = anchorForScrollTop(s.layout, s.lineIndex, el.scrollTop, getMetrics())
    followRef.current =
      s.bufferEnd >= s.fileSize &&
      el.scrollHeight - el.scrollTop - el.clientHeight < FOLLOW_EPSILON_PX
  }

  // Decides whether the viewport needs more of the file and asks for it: the user dragged into an
  // unloaded region (fetch a fresh window there, debounced so a drag only fetches where it lands),
  // or is within a screenful of the window's edge (fetch the adjacent page before they hit it).
  const evaluateLoads = () => {
    const el = scrollerRef.current
    const s = latestRef.current
    if (!el || !s.ready || s.bufferStart === null || s.bufferEnd === null || s.notFound) return
    const viewTop = el.scrollTop
    const viewBottom = viewTop + el.clientHeight
    const winTop = s.layout.topPx
    const winBottom = winTop + s.layout.windowPx
    if (isViewportOutsideWindow(s.layout, viewTop, el.clientHeight)) {
      if (jumpTimerRef.current) clearTimeout(jumpTimerRef.current)
      jumpTimerRef.current = setTimeout(() => {
        jumpTimerRef.current = null
        const el2 = scrollerRef.current
        const s2 = latestRef.current
        if (!el2 || !s2.ready) return
        const mid = anchorForScrollTop(
          s2.layout,
          s2.lineIndex,
          el2.scrollTop + el2.clientHeight / 2,
          getMetrics(),
        ).byte
        s2.actions.loadWindowAt(Math.min(mid, s2.fileSize) - s2.pageSizeBytes / 2)
      }, JUMP_DEBOUNCE_MS)
      return
    }
    if (jumpTimerRef.current) {
      clearTimeout(jumpTimerRef.current)
      jumpTimerRef.current = null
    }
    if (s.busy) return
    const margin = el.clientHeight
    if (viewTop - winTop < margin && s.bufferStart > 0) {
      s.actions.loadEarlier()
    } else if (winBottom - viewBottom < margin && s.bufferEnd < s.fileSize) {
      s.actions.loadLater()
    }
  }

  // Load earlier/later just scroll a screenful - the edge check above fetches the neighbouring
  // page as the viewport nears it, so both buttons work the same whether or not it's loaded yet.
  const handleLoadEarlier = () => {
    const el = scrollerRef.current
    if (el) el.scrollTop = Math.max(0, el.scrollTop - el.clientHeight)
  }

  const handleLoadLater = () => {
    const el = scrollerRef.current
    if (el) el.scrollTop += el.clientHeight
  }

  const handleJumpToStart = () => {
    const el = scrollerRef.current
    if (el && bufferStart === 0) {
      el.scrollTop = 0
      return
    }
    pendingJumpRef.current = 'start'
    jumpToStart()
  }

  const handleJumpToEnd = () => {
    const el = scrollerRef.current
    if (el && bufferEnd !== null && bufferEnd >= fileSize) {
      el.scrollTop = el.scrollHeight
      return
    }
    pendingJumpRef.current = 'end'
    jumpToEnd()
  }

  // Keeps the URL's offset/size in sync with whatever's actually visible (the anchor's byte).
  // Debounced since scroll fires continuously - only the settled position is worth a URL write.
  const reportVisibleOffsetTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const scheduleReportVisibleOffset = () => {
    if (reportVisibleOffsetTimeoutRef.current) clearTimeout(reportVisibleOffsetTimeoutRef.current)
    reportVisibleOffsetTimeoutRef.current = setTimeout(() => {
      const anchor = anchorRef.current
      if (!anchor) return
      const visibleOffset = Math.max(0, Math.round(anchor.byte))
      replaceUrlSearchParams((params) => {
        params.set('offset', String(visibleOffset))
        params.set('size', String(latestRef.current.pageSizeBytes))
      })
    }, 400)
  }
  useEffect(
    () => () => {
      if (reportVisibleOffsetTimeoutRef.current) clearTimeout(reportVisibleOffsetTimeoutRef.current)
      if (jumpTimerRef.current) clearTimeout(jumpTimerRef.current)
    },
    [],
  )

  const handleScroll = () => {
    captureAnchor()
    scheduleReportVisibleOffset()
    evaluateLoads()
  }

  // Runs after every change to the window or its estimated geometry, before paint: puts the
  // viewport back on the same line (or at the live end / an explicit jump target), then checks
  // whether it now needs more data.
  useLayoutEffect(() => {
    const el = scrollerRef.current
    const pre = preRef.current
    // The layout this render used predates the text now in the DOM: record its real height and let
    // the re-render that follows do the positioning against a layout that matches.
    if (wrap && pre && pre.offsetHeight !== measuredPx) {
      setMeasuredPx(pre.offsetHeight)
      return
    }
    if (!el || !ready || bufferEnd === null) return
    if (!initializedRef.current && content) {
      initializedRef.current = true
      if (initialAnchor !== null) {
        // Opened from a shared link: restore that position rather than following the live end.
        anchorRef.current = { byte: initialAnchor, intra: 0 }
        followRef.current = false
      } else {
        el.scrollTop = el.scrollHeight
        captureAnchor()
        scheduleReportVisibleOffset()
        evaluateLoads()
        return
      }
    }
    if (pendingJumpRef.current) {
      el.scrollTop = pendingJumpRef.current === 'start' ? 0 : el.scrollHeight
      pendingJumpRef.current = null
    } else if (followRef.current && bufferEnd >= fileSize) {
      el.scrollTop = el.scrollHeight
    } else if (anchorRef.current) {
      el.scrollTop = scrollTopForAnchor(layout, lineIndex, anchorRef.current, getMetrics())
    }
    captureAnchor()
    scheduleReportVisibleOffset()
    evaluateLoads()
    // The geometry inputs are what matter here; the rest is read through refs on purpose.
  }, [content, bufferStart, bufferEnd, fileSize, ready, layout, wrap, measuredPx])

  // The wrapped text's height also changes with the pane's width (window resize, side panel).
  useEffect(() => {
    const pre = preRef.current
    if (!pre || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => setMeasuredPx(pre.offsetHeight))
    observer.observe(pre)
    return () => observer.disconnect()
  }, [])

  return (
    <section className='flex-1 min-h-0 min-w-0 flex flex-col'>
      <div className={CONSOLE_TOOLBAR_ROW_CLASS}>
        <div className='flex items-center gap-2'>
          <button
            type='button'
            onClick={handleJumpToStart}
            // Deliberately not gated on atStart/ready: keeping button enablement in sync with
            // buffer position (which the background auto-refresh mutates independently) proved
            // fragile in practice. Instead the buttons stay clickable and the hook's own guards
            // (e.g. loadEarlier bailing out at bufferStart === 0) make an already-there click a
            // no-op - only "is my own request already in flight" disables a button.
            disabled={loadingReplace}
            className={CONSOLE_TOOLBAR_BUTTON_CLASS}
            title='Load the beginning of the file'
            aria-label='Load top'
          >
            <ChevronDoubleUpIcon className='h-4 w-4' />
            <span className={CONSOLE_TOOLBAR_LABEL_CLASS}>Load top</span>
          </button>
          <button
            type='button'
            onClick={handleLoadEarlier}
            // See Load top above - not gated on atStart/ready, the hook no-ops if there's
            // nothing earlier to fetch (or no position known yet).
            disabled={loadingReplace || loadingEarlier}
            className={CONSOLE_TOOLBAR_BUTTON_CLASS}
            title='Scroll up one screen, loading earlier output as needed'
            aria-label='Load earlier'
          >
            <ChevronUpIcon className='h-4 w-4' />
            <span className={CONSOLE_TOOLBAR_LABEL_CLASS}>Load earlier</span>
          </button>
          <button
            type='button'
            onClick={handleLoadLater}
            // See Load top above - not gated on atEnd/ready, the hook no-ops (or just re-confirms
            // the same live end) if there's nothing later to fetch yet.
            disabled={loadingReplace || loadingLater}
            className={CONSOLE_TOOLBAR_BUTTON_CLASS}
            title='Scroll down one screen, loading later output as needed'
            aria-label='Load later'
          >
            <ChevronDownIcon className='h-4 w-4' />
            <span className={CONSOLE_TOOLBAR_LABEL_CLASS}>Load later</span>
          </button>
          <button
            type='button'
            onClick={handleJumpToEnd}
            // See Load top above.
            disabled={loadingReplace}
            className={CONSOLE_TOOLBAR_BUTTON_CLASS}
            title='Load the end of the file'
            aria-label='Load bottom'
          >
            <ChevronDoubleDownIcon className='h-4 w-4' />
            <span className={CONSOLE_TOOLBAR_LABEL_CLASS}>Load bottom</span>
          </button>
          <button
            type='button'
            onClick={() => setWrap((on) => !on)}
            aria-pressed={wrap}
            data-active={wrap}
            className={classNames(
              CONSOLE_TOOLBAR_BUTTON_CLASS,
              'data-[active=true]:bg-neutral-900 data-[active=true]:text-white data-[active=true]:hover:bg-neutral-800',
            )}
            title='Wrap long lines to the width of the pane instead of scrolling sideways'
          >
            <Bars3BottomLeftIcon className='h-4 w-4' />
            Wrap
          </button>
        </div>
        {/* A job that hasn't written anything yet has no output file either - that's expected, and
            the view keeps checking for it, unlike a finished job whose file has gone. */}
        <div className='min-w-0 flex-1 truncate text-center'>
          {notFound
            ? isJobActive
              ? 'No output yet'
              : 'Output no longer available'
            : error
              ? 'Failed to load'
              : loading
                ? 'Loading…'
                : null}
        </div>
        <LiveTailingControl
          tailPaused={tailPaused}
          onToggleTailPaused={onToggleTailPaused}
          disabled={!isJobActive}
        />
      </div>
      <div
        ref={scrollerRef}
        onScroll={handleScroll}
        // The pane restores scroll position itself (see the layout effect); the browser's own
        // scroll anchoring would fight it whenever the spacers resize.
        style={{ overflowAnchor: 'none' }}
        className='flex-1 min-h-0 bg-black text-neutral-100 font-mono text-[12px] leading-5 overflow-auto'
      >
        <div style={{ height: layout.topPx }} aria-hidden='true' />
        <pre
          ref={preRef}
          className={classNames(
            'px-3 py-2',
            wrap ? 'whitespace-pre-wrap [overflow-wrap:anywhere]' : 'whitespace-pre',
          )}
        >
          {cleanedContent || '# No data available'}
        </pre>
        <div style={{ height: layout.bottomPx }} aria-hidden='true' />
      </div>
    </section>
  )
}

interface ResourcePaneProps {
  src?: string
  title?: string
}

const ResourcePane: React.FC<ResourcePaneProps> = ({ src, title }) => {
  return (
    <section className='flex-1 min-h-0 flex flex-col'>
      <div className='flex items-center justify-between border-b bg-white px-3 py-2 shrink-0'>
        <div className='text-sm font-medium'>{title || 'Resources'}</div>
      </div>
      <div className='flex-1 bg-white'>
        {src ? (
          <iframe
            src={src}
            className='w-full h-full min-h-[600px] border-0'
            title={title || 'Resources dashboard'}
            loading='lazy'
            referrerPolicy='no-referrer'
          />
        ) : (
          <div className='p-6 text-sm text-neutral-500'>No resource URL configured.</div>
        )}
      </div>
    </section>
  )
}

type GrafanaDashboard = { id: string; label: string; src: string }

interface ResourceGrafanaPaneProps {
  job: Job
  dashboard: GrafanaDashboard
}

const ResourceGrafanaPane: React.FC<ResourceGrafanaPaneProps> = ({ job, dashboard }) => {
  const startMs = job.time.start ? job.time.start * 1000 : Date.now() - 5 * 60 * 1000
  const endMs = job.time.end ? job.time.end * 1000 : Date.now()
  const nodes = nidStringToArray(job.nodes || '')
  const cluster = job.cluster || 'unknown'
  return (
    <div className='p-4'>
      <EmbedPanelGrafana
        baseUrl={dashboard.src}
        jobId={job.jobId}
        nodes={nodes}
        cluster={cluster}
        jobStartMs={startMs}
        jobEndMs={endMs}
        panelId={2}
        orgId={1}
        refresh='5s'
        width='100%'
        height={600}
        initialMinutes={5}
      />
    </div>
  )
}

interface ResourcesPaneMultiProps {
  job: Job
  dashboards: GrafanaDashboard[]
  title?: string
}

const ResourcesPaneMulti: React.FC<ResourcesPaneMultiProps> = ({ job, dashboards, title }) => {
  const [activeId, setActiveId] = React.useState<string>(dashboards?.[0]?.id ?? '')
  const [showAll, setShowAll] = React.useState(dashboards.length > 1)
  const active = React.useMemo(
    () => dashboards.find((d) => d.id === activeId) ?? dashboards[0],
    [dashboards, activeId],
  )
  return (
    <section className='flex-1 min-h-0 flex flex-col'>
      <div className='flex items-center justify-between border-b bg-white px-3 py-2 shrink-0'>
        <div className='flex items-center gap-2'>
          <div className='text-sm font-medium'>{title || 'Resources'}</div>
          <div className='hidden md:flex items-center gap-1 ml-3'>
            {dashboards.map((d) => (
              <button
                key={d.id}
                onClick={() => {
                  setShowAll(false)
                  setActiveId(d.id)
                }}
                data-active={showAll || active?.id === d.id}
                className='text-xs rounded-md border px-2 py-1 bg-white hover:bg-neutral-50 data-[active=true]:bg-neutral-900 data-[active=true]:text-white'
                title={d.label}
              >
                {d.label}
              </button>
            ))}
          </div>
        </div>
        <div className='flex items-center gap-2'>
          {dashboards.length > 1 && (
            <label className='flex items-center gap-1 text-xs text-neutral-600'>
              <input
                type='checkbox'
                className='accent-neutral-800'
                checked={showAll}
                onChange={(e) => setShowAll(e.target.checked)}
              />
              Show all
            </label>
          )}
          <select
            className='md:hidden text-xs border rounded px-2 py-1 bg-white'
            value={activeId}
            onChange={(e) => {
              setShowAll(false)
              setActiveId(e.target.value)
            }}
          >
            {dashboards.map((d) => (
              <option key={d.id} value={d.id}>
                {d.label}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className='flex-1 bg-white'>
        {!dashboards?.length ? (
          <div className='p-6 text-sm text-neutral-500'>No Grafana dashboards configured.</div>
        ) : showAll ? (
          <div className='p-3 grid grid-cols-1 md:grid-cols-2 gap-3'>
            {dashboards.map((d) => (
              <div key={d.id} className='rounded-lg border overflow-hidden'>
                <div className='px-3 py-2 text-xs font-semibold border-b bg-white'>{d.label}</div>
                {/* <iframe
                  src={d.src}
                  className='w-full h-[600px] border-0'
                  title={d.label}
                  loading='lazy'
                  referrerPolicy='no-referrer'
                /> */}
                <ResourceGrafanaPane job={job} dashboard={d} />
              </div>
            ))}
          </div>
        ) : (
          // <iframe
          //   key={active?.id}
          //   src={active?.src}
          //   className='w-full h-full min-h-[600px] border-0'
          //   title={active?.label || 'Grafana dashboard'}
          //   loading='lazy'
          //   referrerPolicy='no-referrer'
          // />
          <ResourceGrafanaPane job={job} dashboard={active} />
        )}
      </div>
    </section>
  )
}

let OUTPUT_TABS = [
  { id: 'stdout', label: 'STD OUT', enabled: true },
  { id: 'stdin', label: 'STD IN', enabled: true },
  { id: 'stderr', label: 'STD ERR', enabled: true },
  { id: 'script', label: 'SCRIPT', enabled: true },
  { id: 'resources', label: 'RESOURCES', enabled: true },
]

type OutputTabId = (typeof OUTPUT_TABS)[number]['id']

// 'tail' mirrors today's behaviour (last N lines, polled while the job runs). 'view' pages
// through the file with GET /ops/view, anchored at EOF by default - see
// project_windowed_log_preview_assessment memory for the design discussion behind this.
export type LogMode = 'tail' | 'view'

interface JobDetailsLayoutProps {
  job?: Job
  jobMetadata?: JobMetadata
  system?: System
  activeTab: OutputTabId
  stdout?: string
  stdoutFile?: File
  stdin?: string
  stderr?: string
  stderrFile?: File
  script?: string
  dashboards?: GrafanaDashboard[]
  onChangeTab: (id: OutputTabId) => void
  logMode: LogMode
  logViewModeEnabled: boolean
  onChangeLogMode: (mode: LogMode) => void
  tailPaused: boolean
  onToggleTailPaused: () => void
  stdoutView: UseWindowedFileViewResult
  stderrView: UseWindowedFileViewResult
}

const JobDetailsLayout: React.FC<JobDetailsLayoutProps> = ({
  job,
  jobMetadata,
  system,
  activeTab,
  stdout,
  stdoutFile,
  stdin,
  stderr,
  stderrFile,
  script,
  dashboards,
  onChangeTab,
  logMode,
  logViewModeEnabled,
  onChangeLogMode,
  tailPaused,
  onToggleTailPaused,
  stdoutView,
  stderrView,
}) => {
  return (
    <div className='flex flex-1 min-h-0 flex-col gap-4 pb-20'>
      <div className='flex flex-1 h-full min-h-0'>
        <JobDetailCenter
          job={job}
          jobMetadata={jobMetadata}
          system={system}
          activeTab={activeTab}
          stdout={stdout}
          stdoutFile={stdoutFile}
          stdin={stdin}
          stderr={stderr}
          stderrFile={stderrFile}
          script={script}
          dashboards={dashboards}
          onChangeTab={onChangeTab}
          logMode={logMode}
          logViewModeEnabled={logViewModeEnabled}
          onChangeLogMode={onChangeLogMode}
          tailPaused={tailPaused}
          onToggleTailPaused={onToggleTailPaused}
          stdoutView={stdoutView}
          stderrView={stderrView}
        />
      </div>
    </div>
  )
}

interface JobDetailsConsoleViewProps {
  jobs: Job[]
  jobsMetadata: JobMetadata[]
  system: any
  error: any
  dashboard: any
  logViewModeEnabled?: boolean
  defaultLogMode?: LogMode
}

const JobDetailsConsoleView: React.FC<JobDetailsConsoleViewProps> = ({
  jobs,
  jobsMetadata,
  system,
  error,
  dashboard,
  logViewModeEnabled = false,
  defaultLogMode,
}: JobDetailsConsoleViewProps) => {
  const job = useMemo<Job | null>(() => (jobs && jobs.length > 0 ? jobs[0] : null), [jobs])
  const jobMetadata = useMemo<JobMetadata | null>(
    () => (jobsMetadata && jobsMetadata.length > 0 ? jobsMetadata[0] : null),
    [jobsMetadata],
  )
  const [currentJob, setCurrentJob] = useState<Job | null>(() => job)
  const [jobStandardOuput, setJobStandardOuput] = useState<GetOpsTailResponse | null>(null)
  const [jobStandardOutputFile, setJobStandardOutputFile] = useState<File | null>(null)
  const [jobStandardError, setJobStandardError] = useState<GetOpsTailResponse | null>(null)
  const [jobStandardErrorFile, setJobStandardErrorFile] = useState<File | null>(null)
  const [localError, setLocalError] = useState<any>(error)
  // `searchParams` also carries the shareable view state (tab/mode/offset/size) - read once below
  // to seed the initial tab/mode/window, then kept in sync (one-way, state -> URL, via
  // replaceUrlSearchParams below - never this hook's own setter, see why there) by effects near
  // the bottom of this component and in WindowedConsolePane. See
  // project_windowed_log_preview_assessment memory for the design behind sharing a specific log
  // window via URL.
  const [searchParams] = useSearchParams()
  const [activeTab, setActiveTab] = React.useState<OutputTabId>(() => {
    const tab = searchParams.get('tab')
    return tab === 'stdout' || tab === 'stderr' ? tab : 'stdout'
  })
  const [logMode, setLogMode] = useState<LogMode>(() => {
    // Without View mode support only 'tail' exists, whatever the URL or default asks for.
    if (!logViewModeEnabled) return 'tail'
    const mode = searchParams.get('mode')
    if (mode === 'view' || mode === 'tail') return mode
    return defaultLogMode ?? 'tail'
  })
  // Parsed once from the URL this component mounted with - only ever consumed by the matching
  // view's very first fetch (see initialOffset/initialSize on useWindowedFileView), never updated
  // again, so re-reading `searchParams` later (once we start writing to it ourselves) can't loop.
  const [initialViewOffset] = useState<number | null>(() =>
    parsePositiveInt(searchParams.get('offset')),
  )
  const [initialViewSize] = useState<number | null>(() =>
    parsePositiveInt(searchParams.get('size'), { allowZero: false }),
  )
  const [tailPaused, setTailPaused] = useState(false)
  const { setMaintenance } = useMaintenance()

  const isJobActive =
    currentJob !== null &&
    ![JobStateStatus.COMPLETED, JobStateStatus.FAILED].includes(currentJob.status.state)

  // Shared with tail mode's own polling - pausing "follows the live log" regardless of which
  // mode you're currently looking at it through.
  const viewAutoRefreshIntervalMs = isJobActive && !tailPaused ? 2000 : null

  // The URL's offset/size only ever apply to whichever tab it named - the other view still just
  // anchors at the live end as usual.
  const stdoutView = useWindowedFileView({
    systemName: system?.name,
    filePath: jobMetadata?.standardOutput,
    enabled: logMode === 'view',
    autoRefreshIntervalMs: viewAutoRefreshIntervalMs,
    initialOffset: activeTab === 'stdout' ? initialViewOffset : null,
    initialSize: activeTab === 'stdout' ? initialViewSize : null,
  })
  const stderrView = useWindowedFileView({
    systemName: system?.name,
    filePath: jobMetadata?.standardError,
    enabled: logMode === 'view',
    autoRefreshIntervalMs: viewAutoRefreshIntervalMs,
    initialOffset: activeTab === 'stderr' ? initialViewOffset : null,
    initialSize: activeTab === 'stderr' ? initialViewSize : null,
  })

  // Keeps the URL's tab/mode in sync so copying the address bar always names the right one.
  // offset/size are a different component's concern (WindowedConsolePane, below) since they need
  // the actual visible scroll position, not just what's been fetched - it merges its own updates
  // in independently rather than colliding with this effect. Clearing them here on every tab/mode
  // change (rather than trying to decide whether they're still valid) is deliberate: they belong
  // to whichever tab/mode was active when last set, and the newly-active WindowedConsolePane (if
  // any) reports its own within the same render pass anyway.
  useEffect(() => {
    replaceUrlSearchParams((params) => {
      params.set('tab', activeTab)
      if (logViewModeEnabled) {
        params.set('mode', logMode)
      } else {
        params.delete('mode')
      }
      params.delete('offset')
      params.delete('size')
    })
  }, [activeTab, logMode, logViewModeEnabled])

  const handlePollingError = async (error: any) => {
    if (isMaintenanceResponse(error)) {
      setMaintenance(true, await getMaintenanceMessage(error))
    } else {
      setLocalError(error)
    }
  }

  const fetchJob = async (
    jobId: string,
    setter: React.Dispatch<React.SetStateAction<Job | null>>,
  ) => {
    try {
      const response: GetJobResponse = await getLocalJob(system.name, jobId)
      const [job] = response.jobs
      setter(job)
    } catch (error) {
      await handlePollingError(error)
    }
  }

  const fetchJobFileContent = async (
    filePath: string,
    setter: React.Dispatch<React.SetStateAction<GetOpsTailResponse | null>>,
  ) => {
    try {
      const response: GetOpsTailResponse = await getLocalOpsTail(system.name, filePath, '500')
      setter(response)
    } catch (error) {
      await handlePollingError(error)
    }
  }

  const fetchJobStandardFileContent = (jobMetadata: JobMetadata) => {
    if (jobMetadata.standardOutput !== null && jobMetadata.standardOutput !== '') {
      fetchJobFileContent(jobMetadata.standardOutput, setJobStandardOuput)
    }
    if (jobMetadata.standardError !== null && jobMetadata.standardError !== '') {
      fetchJobFileContent(jobMetadata.standardError, setJobStandardError)
    }
  }

  const fecthJobFile = async (
    filePath: string,
    setter: React.Dispatch<React.SetStateAction<File | null>>,
  ) => {
    try {
      const response: GetOpsLsResponse = await getLocalOpsLs(system.name, filePath)
      if (response.output && response.output.length > 0) {
        setter(response.output[0])
      }
    } catch (error) {
      await handlePollingError(error)
    }
  }

  const fecthJobStandardFile = async (jobMetadata: JobMetadata) => {
    if (jobMetadata.standardOutput !== null && jobMetadata.standardOutput !== '') {
      fecthJobFile(jobMetadata.standardOutput, setJobStandardOutputFile)
    }
    if (jobMetadata.standardError !== null && jobMetadata.standardError !== '') {
      fecthJobFile(jobMetadata.standardError, setJobStandardErrorFile)
    }
  }

  useEffect(() => {
    setCurrentJob(job ?? null)
    if (currentJob !== null) {
      const currentJobStateStatus = currentJob.status.state
      const fecthJobAndJobStandardFileContent = (jobStateStatus: JobStateStatus) => {
        fetchJob(currentJob.jobId, setCurrentJob)
        if (jobMetadata && jobMetadata !== null) {
          // Get job standard output/s
          if (![JobStateStatus.PENDING].includes(jobStateStatus)) {
            // The file metadata (for the download button) is independent of log mode/pause -
            // only the tail content fetch itself is gated. In 'view' mode, useWindowedFileView
            // fetches its own content separately.
            if (logMode === 'tail' && !tailPaused) {
              fetchJobStandardFileContent(jobMetadata)
            }
            fecthJobStandardFile(jobMetadata)
          }
        }
      }
      fecthJobAndJobStandardFileContent(currentJobStateStatus)
      if (![JobStateStatus.COMPLETED, JobStateStatus.FAILED].includes(currentJobStateStatus)) {
        const intervalId = setInterval(
          () => fecthJobAndJobStandardFileContent(currentJobStateStatus),
          2000,
        )
        return () => clearInterval(intervalId)
      }
    }
  }, [job, logMode, tailPaused])

  useEffect(() => {
    setLocalError(error ?? null)
  }, [error])

  let dashboards: GrafanaDashboard[] = []
  if (dashboard && dashboard !== null && dashboard !== '') {
    dashboards = [
      {
        id: '1',
        label: 'Grafana Dashboard',
        src: dashboard,
      },
    ]
  }

  return (
    // <ActiveScrollCtx.Provider value={ctxValue}>
    // </ActiveScrollCtx.Provider>
    <JobDetailsLayout
      job={currentJob || undefined}
      jobMetadata={jobMetadata || undefined}
      system={system}
      activeTab={activeTab}
      stdout={jobStandardOuput?.output?.content}
      stdoutFile={jobStandardOutputFile || undefined}
      stdin={jobMetadata?.standardInput || undefined}
      stderr={jobStandardError?.output?.content}
      stderrFile={jobStandardErrorFile || undefined}
      script={jobMetadata?.script || undefined}
      dashboards={dashboards}
      onChangeTab={setActiveTab}
      logMode={logMode}
      logViewModeEnabled={logViewModeEnabled}
      onChangeLogMode={setLogMode}
      tailPaused={tailPaused}
      onToggleTailPaused={() => setTailPaused((paused) => !paused)}
      stdoutView={stdoutView}
      stderrView={stderrView}
    />
  )
}

export default JobDetailsConsoleView
