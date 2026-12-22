/*************************************************************************
 Copyright (c) 2025, ETH Zurich. All rights reserved.

  Please, refer to the LICENSE file in the root directory.
  SPDX-License-Identifier: BSD-3-Clause
*************************************************************************/

import React, { useState, useEffect } from 'react'
import { Link, useHref, useLocation, useParams } from 'react-router'
import { StatusCodes } from 'http-status-codes'
import {
  CalendarIcon,
  ClockIcon,
  XMarkIcon,
  CommandLineIcon,
  LinkIcon,
  ArrowPathRoundedSquareIcon,
  MagnifyingGlassIcon,
  FunnelIcon,
  ChevronDownIcon,
  InformationCircleIcon,
} from '@heroicons/react/24/outline'
// types
import { Job, JobStateStatus, SystemJob } from '~/types/api-job'
// helpers
import { formatTime } from '~/helpers/time-helper'
import { formatDateTimeFromTimestamp } from '~/helpers/date-helper'
import { jobCanBeCanceled } from '~/modules/compute/helpers/status-helper'
import { canOfferResubmit } from '~/modules/compute/helpers/resubmit-helper'
// hooks
import { useAuthUsername } from '~/modules/compute/hooks/useAuthUsername'
import {
  sortJobs,
  filterJobs,
  normalizeJobSearch,
  normalizeJobTimeWindow,
  getJobTimeWindowStart,
  JOB_SEARCH_MAX_LENGTH,
  JOB_STATUS_FILTERS,
  JOB_STATUS_FILTER_LABELS,
  JOB_TIME_WINDOWS,
  JOB_TIME_WINDOW_LABELS,
  DEFAULT_JOB_TIME_WINDOW,
} from '~/modules/compute/helpers/job-helper'
import type { JobStatusFilter, JobTimeWindow } from '~/modules/compute/helpers/job-helper'
// badges
import LabelBadge, { LabelColor } from '~/components/badges/LabelBadge'
import JobStateBadge from '~/modules/compute/components/badges/JobStateBadge'
// alerts
import AlertInfo from '~/components/alerts/AlertInfo'
// dialogs
import JobDetailsDialog from '~/modules/compute/components/dialogs/JobDetailsDialog'
import JobCancelDialog from '~/modules/compute/components/dialogs/JobCancelDialog'
import JobResubmitSlideOver from '~/modules/compute/components/dialogs/JobResubmitSlideOver'
// tooltips
import SimpleTooltip from '~/components/tooltips/SimpleTooltip'
// buttons
import CopyToClipboardButton from '~/components/buttons/CopyToClipboardButton'
// apis
import { isMaintenancePayload, getMaintenancePayloadMessage } from '~/apis/api'
// types
import type { GetSystemJobsResponse } from '~/types/api-job'
import type { MaintenancePayload } from '~/apis/api'
// contexts
import { useRefreshing } from '~/contexts/RefreshingContext'
import { useMaintenance } from '~/contexts/MaintenanceContext'
// alerts
import AlertError from '~/components/alerts/AlertError'
// spinners
import LoadingSpinner from '~/components/spinners/LoadingSpinner'

interface JobTableRowProps {
  job: Job
  system: string
  account: string
}

enum DisplayField {
  clusterName,
}

interface JobListItemProps {
  job: Job
  hideFields: [DisplayField] | []
}

const mustHideField = (field: DisplayField, hideFields: [DisplayField] | []) => {
  if (!hideFields || hideFields.length == 0 || !hideFields.includes(field)) {
    return false
  }
  return true
}

// Shared between the desktop Job column and the mobile-only stacked summary folded into the
// Status cell, so the two don't drift out of sync (and there's one place to fix, e.g. the
// PENDING check below using the enum instead of a stray string literal).
const JobNameAndId: React.FC<{ job: Job; detailsUrl: string }> = ({ job, detailsUrl }) => {
  return (
    <>
      {/* min-w-0 + truncate on the text (not the row) so long names still get an ellipsis while
        the copy icon next to them stays visible. */}
      <div className='flex min-w-0 items-center gap-1 mb-3'>
        {/* A real link (not a button + navigate) so the browser's own open-in-new-tab, middle-click
          and copy-link-address work on it. */}
        <Link
          to={detailsUrl}
          className='min-w-0 truncate font-medium text-gray-900 text-sm hover:underline'
        >
          {job.name}
        </Link>
        <CopyToClipboardButton value={job.name} label='Copy job name' />
      </div>
      <div className='flex min-w-0 items-center gap-1 text-gray-500 text-xs mb-1'>
        <span className='truncate'>Job Id: {job.jobId}</span>
        <CopyToClipboardButton value={job.jobId} label='Copy job ID' />
      </div>
    </>
  )
}

const JobUserBadge: React.FC<{ job: Job }> = ({ job }) =>
  job.user !== '' ? (
    <LabelBadge color={LabelColor.BLUE}>{job.user}</LabelBadge>
  ) : (
    <LabelBadge color={LabelColor.GRAY}>N/A</LabelBadge>
  )

const JobPartitionOrPendingReason: React.FC<{ job: Job }> = ({ job }) => (
  <>
    {(job.status.state === JobStateStatus.RUNNING ||
      job.status.state === JobStateStatus.COMPLETED) && (
      <div className='truncate text-gray-500 text-xs mb-1'>Partition: {job.partition}</div>
    )}
    {job.status.state === JobStateStatus.PENDING && (
      <div className='truncate text-gray-500 text-xs mb-1'>
        Pending reason: {job.status.stateReason}
      </div>
    )}
  </>
)

// Shared look of the bordered icon buttons in each row's action group (Cancel, Resubmit, Copy
// link, Go to details). Callers add the rounded corners for the first/last button.
const ACTION_BUTTON_CLASSES =
  'relative -ml-px inline-flex items-center bg-white px-2 py-2 text-gray-400 ring-1 ring-inset ring-gray-300 hover:bg-gray-50 focus:z-10'

const JobTableRow: React.FC<JobTableRowProps> = ({ system, job, account }: JobTableRowProps) => {
  const [detailsDialogOpen, setDetailsDialogOpen] = useState(false)
  const [cancelDialogOpen, setCancelDialogOpen] = useState(false)
  const [resubmitOpen, setResubmitOpen] = useState(false)

  const detailsUrl = `/compute/systems/${system}/accounts/${account}/jobs/${job.jobId}`
  // useHref adds the router basename, if any; the origin is added at click time (no window on SSR).
  const detailsHref = useHref(detailsUrl)
  const canCancel = jobCanBeCanceled(job)
  // From the job alone: the list has no script, and fetching the metadata of every row would
  // cost an SSH round trip per job. The panel says so if the script turns out missing.
  const username = useAuthUsername()
  const canResubmit = canOfferResubmit(job, username)

  return (
    <tr className='border-b border-gray-100'>
      <td className='py-3 align-top tabular-nums text-gray-700'>
        <div>
          <JobStateBadge status={job.status} />
        </div>
        <div className='flex items-center text-xs text-gray-500 mb-1'>
          <CalendarIcon aria-hidden='true' className='mr-1 h-4 w-4 flex-shrink-0 text-gray-500' />
          <span className='truncate min-w-0'>
            {formatDateTimeFromTimestamp({ timestamp: job.time.start })}
          </span>
        </div>
        <div className='flex items-center text-xs text-gray-500'>
          <ClockIcon aria-hidden='true' className='mr-1 h-4 w-4 flex-shrink-0 text-gray-500' />
          <span className='truncate min-w-0'>{formatTime({ time: job.time.elapsed })}</span>
        </div>
        {/* Below lg, the Job/User/Info columns are hidden - fold their content in here instead
            of losing it, so mobile/tablet stays a 2-column layout (this cell + actions). Cuts
            in at lg rather than md because the persistent sidebar (md:w-64) also appears at md,
            eating ~256px right when a narrower breakpoint would otherwise try to fit 5 columns
            into whatever's left. */}
        <div className='lg:hidden mt-3'>
          <JobNameAndId job={job} detailsUrl={detailsUrl} />
          <div className='mb-1'>
            <JobUserBadge job={job} />
          </div>
          <JobPartitionOrPendingReason job={job} />
        </div>
      </td>
      <td className='hidden lg:table-cell py-3 align-top tabular-nums text-gray-700'>
        <JobNameAndId job={job} detailsUrl={detailsUrl} />
      </td>
      <td className='hidden lg:table-cell py-3 align-top tabular-nums text-gray-700'>
        <JobUserBadge job={job} />
      </td>
      <td className='hidden lg:table-cell py-3 align-top tabular-nums text-gray-700'>
        <JobPartitionOrPendingReason job={job} />
      </td>
      <td className='py-3 align-top text-right'>
        <JobDetailsDialog
          job={job}
          open={detailsDialogOpen}
          onClose={() => setDetailsDialogOpen(false)}
        />
        <JobCancelDialog
          job={job}
          system={system}
          account={account}
          open={cancelDialogOpen}
          onClose={() => setCancelDialogOpen(false)}
        />
        {canResubmit && (
          <JobResubmitSlideOver
            job={job}
            systemName={system}
            open={resubmitOpen}
            onClose={() => setResubmitOpen(false)}
          />
        )}
        <span className='isolate inline-flex rounded-md shadow-sm'>
          {canCancel && (
            <SimpleTooltip message={`Cancel`} className='right-0 top-9'>
              <button
                onClick={() => setCancelDialogOpen(true)}
                type='button'
                className={`${ACTION_BUTTON_CLASSES} rounded-l-md`}
              >
                <span className='sr-only'>Cancel</span>
                <XMarkIcon aria-hidden='true' className='h-5 w-5' />
              </button>
            </SimpleTooltip>
          )}
          {canResubmit && (
            <SimpleTooltip message={`Resubmit`} className='right-0 top-9'>
              <button
                onClick={() => setResubmitOpen(true)}
                type='button'
                className={`${ACTION_BUTTON_CLASSES} ${canCancel ? '' : 'rounded-l-md'}`}
              >
                <span className='sr-only'>Resubmit</span>
                <ArrowPathRoundedSquareIcon aria-hidden='true' className='h-5 w-5' />
              </button>
            </SimpleTooltip>
          )}
          <CopyToClipboardButton
            value={() => new URL(detailsHref, window.location.origin).href}
            label='Copy job details link'
            icon={LinkIcon}
            buttonClassName={`${ACTION_BUTTON_CLASSES} ${canCancel || canResubmit ? '' : 'rounded-l-md'}`}
            iconClassName='h-5 w-5'
            tooltipClassName='right-0 top-9'
          />
          <SimpleTooltip message={`Go to details`} className='right-0 top-9'>
            <Link to={detailsUrl} className={`${ACTION_BUTTON_CLASSES} rounded-r-md`}>
              <span className='sr-only'>Go to details</span>
              <CommandLineIcon aria-hidden='true' className='h-5 w-5' />
            </Link>
          </SimpleTooltip>
        </span>
      </td>
    </tr>
  )
}

interface JobsTableProps {
  jobs: Job[]
  systemName: string
  emptyMessage?: string
}

const JobsTable: React.FC<JobsTableProps> = ({ jobs, systemName, emptyMessage }) => {
  if (jobs.length <= 0) {
    return <AlertInfo message={emptyMessage ?? 'Job/s not found'} />
  }
  return (
    <div className='overflow-x-auto'>
      <table className='w-full table-fixed whitespace-nowrap text-left text-sm leading-6'>
        <colgroup>
          {/* Below lg only the content and actions columns render - give them the full width
              between them so the actions column can't get pushed past the viewport edge. Cuts in
              at lg, not md, because the persistent sidebar also appears at md and eats ~256px -
              revealing more columns at the same breakpoint the sidebar shows up left too little
              room. At lg+, all 5 columns render - these widths fit in 100%, unlike the original
              lg:w-3/12 on every column (5 x 25% = 125%), which only "worked" because table-auto
              ignored col widths that didn't fit - table-fixed enforces them for real. The actions
              column has a fixed width that fits its widest content (Cancel, Resubmit, Copy link
              and Go to details: 4 x 36px = 9rem), and the Job column takes what is left. */}
          <col className='w-[calc(100%-9rem)] lg:w-3/12' />
          <col className='hidden lg:table-column lg:w-auto' />
          <col className='hidden lg:table-column lg:w-2/12' />
          <col className='hidden lg:table-column lg:w-2/12' />
          <col className='w-36' />
        </colgroup>
        <thead className='border-b border-gray-200 text-gray-900'>
          <tr>
            <th scope='col' className='px-0 py-3 font-semibold'>
              Status
            </th>
            <th scope='col' className='hidden lg:table-cell px-0 py-3 font-semibold'>
              Job
            </th>
            <th scope='col' className='hidden lg:table-cell px-0 py-3 font-semibold'>
              User
            </th>
            <th scope='col' className='hidden lg:table-cell px-0 py-3 font-semibold'>
              Info
            </th>
            <th scope='col' className='px-0 py-3 font-semibold'></th>
          </tr>
        </thead>
        <tbody>
          {jobs.map((job: Job) => (
            <JobTableRow system={systemName} key={`${job.jobId}`} job={job} account={job.account} />
          ))}
        </tbody>
      </table>
    </div>
  )
}

const JOBS_POLL_INTERVAL_MS = 2000

const isJobsResponse = (value: unknown): value is GetSystemJobsResponse =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as GetSystemJobsResponse).system === 'string' &&
  Array.isArray((value as GetSystemJobsResponse).jobs)
// The search filters the list on every keystroke, but the URL is only updated once typing
// pauses: browsers rate-limit history.replaceState (Safari throws after ~100 calls in 10s).
const SEARCH_URL_DEBOUNCE_MS = 400

// Shared look of the segmented buttons (status, time range).
const segmentedButtonClasses = (selected: boolean) =>
  `relative -ml-px first:ml-0 first:rounded-l-md last:rounded-r-md px-2 py-2 sm:px-3 text-sm font-medium ring-1 ring-inset focus:z-20 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-300 ${
    selected
      ? 'z-10 bg-blue-600 text-white ring-blue-600'
      : 'bg-white text-gray-700 ring-gray-300 hover:bg-gray-50'
  }`

interface SystemJobListProps {
  // Resolved by the page loader: the URL's allUsers param if present, else the remembered cookie.
  initialAllUsers: boolean
  // From the URL's q and status params, so a filtered list can be bookmarked/shared.
  initialSearch: string
  initialStatus: JobStatusFilter | null
  // From the URL's timeWindow param (the default when missing or invalid).
  initialTimeWindow: JobTimeWindow
}

// Updates one query param for bookmarkability without a React Router navigation - setSearchParams
// would re-run the page loader on every change.
const replaceUrlSearchParam = (key: string, value: string | null) => {
  const url = new URL(window.location.href)
  if (value === null) {
    url.searchParams.delete(key)
  } else {
    url.searchParams.set(key, value)
  }
  // Keep the existing history state: React Router stores its own entry key/index there.
  window.history.replaceState(window.history.state, '', url.toString())
}

const SystemJobList: React.FC<SystemJobListProps> = ({
  initialAllUsers,
  initialSearch,
  initialStatus,
  initialTimeWindow,
}) => {
  const [allUsers, setAllUsers] = useState<boolean>(initialAllUsers)
  // Search text and status are applied in the browser to the jobs already loaded, so changing
  // them never triggers a request; only allUsers and timeWindow are sent to the backend.
  const [searchInput, setSearchInput] = useState<string>(initialSearch)
  const [status, setStatus] = useState<JobStatusFilter | null>(initialStatus)
  const [timeWindow, setTimeWindow] = useState<JobTimeWindow>(initialTimeWindow)
  const search = normalizeJobSearch(searchInput)
  // Open on first render when the URL already carries a filter, so it's never applied unseen.
  const [filtersOpen, setFiltersOpen] = useState<boolean>(
    initialSearch !== '' || initialStatus !== null || initialTimeWindow !== DEFAULT_JOB_TIME_WINDOW,
  )
  // Taken from the route, not the System/Group contexts: on the first render those fall back to
  // the first system/group until an effect applies the URL's, which made the list fetch (and
  // sometimes display) jobs from the wrong system right after a page load.
  const { systemName, accountName } = useParams()
  const { setRefreshing } = useRefreshing()
  const { setMaintenance } = useMaintenance()
  // Last response received, plus whether a request is in flight and the last poll's failure.
  // A plain fetch (not useFetcher) on purpose: a failed fetcher load is handed to the route's
  // ErrorBoundary, which replaced the whole page with "Failed to fetch" after a single network
  // blip (laptop sleep, VPN/network change, pod restart) and stopped polling for good. Here a
  // failure keeps the last list on screen, shows an inline error and the next poll retries.
  const [jobsData, setJobsData] = useState<GetSystemJobsResponse | MaintenancePayload | null>(null)
  const [loading, setLoading] = useState<boolean>(false)
  const [pollError, setPollError] = useState<string | null>(null)

  // Takes the system/group names as required parameters (not read from closure) so a caller
  // can't accidentally build a URL with a missing path segment - TypeScript enforces that both
  // are already-validated strings, rather than trusting every call site to check first.
  const buildUrl = (
    systemNameValue: string,
    groupNameValue: string,
    allUsersValue: boolean,
    timeWindowValue: JobTimeWindow,
  ) => {
    const query = new URLSearchParams({
      allUsers: String(allUsersValue),
      timeWindow: timeWindowValue,
    })
    return `/api/compute/systems/${systemNameValue}/accounts/${groupNameValue}/jobs?${query.toString()}`
  }

  const onChangeHandler = (event: React.ChangeEvent<HTMLInputElement>) => {
    const checked = event.currentTarget.checked
    setAllUsers(checked)
    replaceUrlSearchParam('allUsers', String(checked))
    // The effect below re-fetches on the `allUsers` change - no need to trigger it here too.
  }

  // Keep the URL in line with what the list shows, so a copied/shared link opens the same list
  // instead of depending on the recipient's own remembered cookie. Needed on first load (the
  // toggle may come from the cookie, not the URL) and after switching system/account, which
  // navigates to a bare path without remounting this component.
  const { pathname } = useLocation()
  useEffect(() => {
    replaceUrlSearchParam('allUsers', String(allUsers))
    replaceUrlSearchParam('q', search || null)
    replaceUrlSearchParam('status', status)
    replaceUrlSearchParam('timeWindow', timeWindow)
    // Old exact-name filter param: the page loader already turned it into search text.
    replaceUrlSearchParam('name', null)
  }, [pathname])

  // Mirror the search text into the URL once typing pauses.
  useEffect(() => {
    const timeoutId = setTimeout(() => {
      replaceUrlSearchParam('q', search || null)
    }, SEARCH_URL_DEBOUNCE_MS)
    return () => clearTimeout(timeoutId)
  }, [search])

  const clearSearch = () => {
    setSearchInput('')
    // The debounced effect above would do it too, but clearing is explicit: update the URL now.
    replaceUrlSearchParam('q', null)
  }

  const changeStatus = (value: JobStatusFilter | null) => {
    setStatus(value)
    replaceUrlSearchParam('status', value)
  }

  const changeTimeWindow = (value: JobTimeWindow) => {
    setTimeWindow(value)
    // Always in the URL (not only when it differs from the default), like allUsers, so a shared
    // link keeps showing the same range.
    replaceUrlSearchParam('timeWindow', value)
    // The polling effect below re-fetches on the `timeWindow` change.
  }

  // Initial load, plus a self-pacing poll: skips a tick while the previous request is still in
  // flight instead of firing every JOBS_POLL_INTERVAL_MS regardless, so a slow backend gets to
  // finish a request rather than having it superseded every time the interval fires. When the
  // query changes (or the list unmounts) the in-flight request is aborted and its result ignored,
  // so an old response can never land after, and clobber, a newer one.
  useEffect(() => {
    if (!systemName || !accountName) return
    const url = buildUrl(systemName, accountName, allUsers, timeWindow)
    let controller: AbortController | null = null
    let cancelled = false

    const load = async () => {
      if (controller) return
      const currentController = new AbortController()
      controller = currentController
      setLoading(true)
      try {
        const response = await fetch(url, {
          signal: currentController.signal,
          headers: { Accept: 'application/json' },
          // The session cookie is what authenticates this request.
          credentials: 'same-origin',
          // Don't follow redirects (e.g. to the IdP when the session can't be refreshed): a
          // cross-origin redirect can't be read here anyway.
          redirect: 'manual',
        })
        if (cancelled) return
        if (response.type === 'opaqueredirect' || response.status === StatusCodes.UNAUTHORIZED) {
          // Session expired: reload so the page loader runs the normal login flow.
          window.location.reload()
          return
        }
        if (!response.ok) {
          throw new Error(`the server responded with ${response.status}`)
        }
        const result: unknown = await response.json()
        // Cheap shape check, so an unexpected body shows the inline error instead of breaking
        // the render further down.
        if (!isMaintenancePayload(result) && !isJobsResponse(result)) {
          throw new Error('unexpected response from the server')
        }
        if (cancelled) return
        setJobsData(result)
        setPollError(null)
      } catch (error) {
        if (cancelled) return
        setPollError(
          `Unable to refresh the job list (${
            error instanceof Error ? error.message : 'unknown error'
          }). Retrying automatically...`,
        )
      } finally {
        controller = null
        if (!cancelled) setLoading(false)
      }
    }

    load()
    const intervalId = setInterval(load, JOBS_POLL_INTERVAL_MS)
    return () => {
      cancelled = true
      clearInterval(intervalId)
      controller?.abort()
    }
  }, [systemName, accountName, allUsers, timeWindow])

  useEffect(() => {
    setRefreshing(loading, 'Refreshing jobs...')
  }, [loading])

  // Don't leave the footer stuck on "Refreshing jobs..." if the list goes away mid-request.
  useEffect(() => () => setRefreshing(false), [])

  useEffect(() => {
    if (isMaintenancePayload(jobsData)) {
      setMaintenance(true, getMaintenancePayloadMessage(jobsData))
    }
  }, [jobsData])

  if (!jobsData) {
    return pollError ? (
      <AlertError error={{ message: pollError }} />
    ) : (
      <LoadingSpinner title='Loading jobs...' className='py-10' />
    )
  }

  if (isMaintenancePayload(jobsData)) {
    // AppLayout swaps to the maintenance page on the next render once setMaintenance() above
    // takes effect - nothing meaningful to render here in the meantime.
    return null
  }

  // Never show a response for a different query than the one currently selected (e.g. one that
  // was still in flight when the system, account, toggle or time range changed) - wait for the
  // matching one instead of briefly, or permanently, showing the wrong list. The controls stay
  // rendered meanwhile.
  const isCurrentQuery =
    jobsData.system === systemName &&
    jobsData.account === accountName &&
    (jobsData.allUsers ?? false) === allUsers &&
    normalizeJobTimeWindow(jobsData.timeWindow) === timeWindow
  const loadedJobs = jobsData.jobs ?? []
  const currentJobs = sortJobs(filterJobs(loadedJobs, search, status))
  const isFiltered = search !== '' || status !== null
  const localError = jobsData.error ?? null
  const shownTimeWindowLabel =
    JOB_TIME_WINDOW_LABELS[normalizeJobTimeWindow(jobsData.timeWindow)].toLowerCase()
  const emptyMessage =
    loadedJobs.length > 0 && isFiltered
      ? `None of the ${loadedJobs.length} jobs loaded for the ${shownTimeWindowLabel} match the search or status filter.`
      : `No jobs found in the ${shownTimeWindowLabel}.`
  // Counts applied filters, shown on the toggle when collapsed. The default time range doesn't
  // count: it's what the list shows without any filter.
  const activeFilterCount =
    (search ? 1 : 0) + (status ? 1 : 0) + (timeWindow !== DEFAULT_JOB_TIME_WINDOW ? 1 : 0)

  return (
    <>
      {pollError && <AlertError error={{ message: pollError }} />}
      {isCurrentQuery && !pollError && <AlertError error={localError} />}
      <div className='pt-2 pb-4 flex flex-row items-center justify-between gap-4'>
        <button
          type='button'
          onClick={() => setFiltersOpen((open) => !open)}
          aria-expanded={filtersOpen}
          aria-controls='job-filters'
          className='inline-flex items-center gap-2 rounded-md text-sm font-medium text-gray-700 hover:text-gray-900'
        >
          <FunnelIcon aria-hidden='true' className='h-5 w-5 text-gray-400' />
          Advanced search
          {activeFilterCount > 0 && (
            <span className='rounded-full bg-blue-100 px-2 text-xs font-medium text-blue-700'>
              {activeFilterCount}
            </span>
          )}
          <ChevronDownIcon
            aria-hidden='true'
            className={`h-4 w-4 text-gray-400 transition-transform ${filtersOpen ? 'rotate-180' : ''}`}
          />
        </button>
        <div className='inline-flex items-center gap-1'>
          {/* Outside the label, so clicking the icon doesn't flip the toggle. */}
          <SimpleTooltip
            id='all-users-remembered-hint'
            message='When on, shows the jobs submitted by all users within the selected project, not only yours. Your choice is remembered in this browser and used the next time you open the job list.'
            className='right-0 top-7 w-64 whitespace-normal'
          >
            <button
              type='button'
              aria-describedby='all-users-remembered-hint'
              className='rounded-full p-0.5 text-gray-400 hover:text-gray-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-300'
            >
              <span className='sr-only'>About the All users setting</span>
              <InformationCircleIcon aria-hidden='true' className='h-5 w-5' />
            </button>
          </SimpleTooltip>
          <label className='inline-flex items-center cursor-pointer'>
            <input
              type='checkbox'
              checked={allUsers}
              value=''
              className='sr-only peer'
              onChange={onChangeHandler}
            />
            <div className="relative w-11 h-6 bg-gray-200 peer-focus:outline-none peer-focus:ring-4 peer-focus:ring-blue-300 dark:peer-focus:ring-blue-800 rounded-full peer dark:bg-gray-700 peer-checked:after:translate-x-full rtl:peer-checked:after:-translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:start-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all dark:border-gray-600 peer-checked:bg-blue-600 dark:peer-checked:bg-blue-600"></div>
            <span className='ms-3 text-sm font-medium text-gray-900 dark:text-gray-300'>
              All users
            </span>
          </label>
        </div>
      </div>
      {filtersOpen && (
        <div id='job-filters' className='mb-4 rounded-md border border-gray-200 bg-gray-50 p-4'>
          {/* One label + field row per filter (like the job details view), with a fixed-width
              label column so the fields line up. Search and status filter the jobs already
              loaded, in the browser; the time range (and All users) reload the list from the
              scheduler. */}
          <div className='divide-y divide-gray-200'>
            <div className='py-2 sm:grid sm:grid-cols-[8rem_minmax(0,28rem)] sm:items-start sm:gap-4'>
              <label
                htmlFor='job-search'
                className='block text-sm font-medium text-gray-900 sm:pt-2'
              >
                Search
              </label>
              <div className='mt-1 sm:mt-0'>
                <div className='relative w-full'>
                  <MagnifyingGlassIcon
                    aria-hidden='true'
                    className='pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-gray-400'
                  />
                  <input
                    id='job-search'
                    type='search'
                    value={searchInput}
                    maxLength={JOB_SEARCH_MAX_LENGTH}
                    placeholder='Job name or ID'
                    aria-describedby='job-search-hint'
                    onChange={(event) => setSearchInput(event.currentTarget.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Escape') clearSearch()
                    }}
                    className='block w-full rounded-md border bg-white py-2 pl-10 pr-9 shadow-sm sm:text-sm focus:outline-none border-gray-300 focus:border-blue-300 focus:ring-blue-300 [&::-webkit-search-cancel-button]:hidden'
                  />
                  {searchInput !== '' && (
                    <button
                      type='button'
                      onClick={clearSearch}
                      className='absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-gray-400 hover:text-gray-600'
                    >
                      <span className='sr-only'>Clear search</span>
                      <XMarkIcon aria-hidden='true' className='h-4 w-4' />
                    </button>
                  )}
                </div>
                <p id='job-search-hint' className='mt-2 text-xs text-gray-500'>
                  Matches part of the job name or ID, ignoring case. Separate words must all match.
                </p>
              </div>
            </div>
            <div className='py-2 sm:grid sm:grid-cols-[8rem_minmax(0,28rem)] sm:items-start sm:gap-4'>
              <span
                id='job-status-label'
                className='block text-sm font-medium text-gray-900 sm:pt-2'
              >
                Status
              </span>
              <div className='mt-1 sm:mt-0'>
                <div
                  role='group'
                  aria-labelledby='job-status-label'
                  aria-describedby='job-status-hint'
                  className='isolate inline-flex rounded-md shadow-sm'
                >
                  {[null, ...JOB_STATUS_FILTERS].map((value) => (
                    <button
                      key={value ?? 'all'}
                      type='button'
                      aria-pressed={value === status}
                      onClick={() => changeStatus(value)}
                      className={segmentedButtonClasses(value === status)}
                    >
                      {value ? JOB_STATUS_FILTER_LABELS[value] : 'All'}
                    </button>
                  ))}
                </div>
                <p id='job-status-hint' className='mt-2 text-xs text-gray-500'>
                  Failed: ended with an error (including out of memory and node failure). Finished:
                  every other end state, such as completed, cancelled or timed out.
                </p>
              </div>
            </div>
            <div className='py-2 sm:grid sm:grid-cols-[8rem_minmax(0,28rem)] sm:items-start sm:gap-4'>
              <span
                id='job-time-window-label'
                className='block text-sm font-medium text-gray-900 sm:pt-2'
              >
                Time range
              </span>
              <div className='mt-1 sm:mt-0'>
                <div
                  role='group'
                  aria-labelledby='job-time-window-label'
                  aria-describedby='job-time-window-hint'
                  className='isolate inline-flex rounded-md shadow-sm'
                >
                  {JOB_TIME_WINDOWS.map((value) => {
                    const selected = value === timeWindow
                    return (
                      <button
                        key={value}
                        type='button'
                        aria-pressed={selected}
                        title={JOB_TIME_WINDOW_LABELS[value]}
                        onClick={() => changeTimeWindow(value)}
                        className={segmentedButtonClasses(selected)}
                      >
                        <span className='sr-only'>{JOB_TIME_WINDOW_LABELS[value]}</span>
                        <span aria-hidden='true'>{value}</span>
                      </button>
                    )
                  })}
                </div>
                {/* Recomputed on every render, and the list re-renders on every poll, so the
                    start time moves forward along with the backend's own window. */}
                <p id='job-time-window-hint' className='mt-2 text-xs text-gray-500'>
                  Finished jobs since{' '}
                  {formatDateTimeFromTimestamp({
                    timestamp: getJobTimeWindowStart(timeWindow),
                    format: 'DD-MM-YYYY HH:mm',
                  })}{' '}
                  ({JOB_TIME_WINDOW_LABELS[timeWindow].toLowerCase()}). Pending and running jobs are
                  always shown.
                </p>
              </div>
            </div>
          </div>
        </div>
      )}
      {isCurrentQuery ? (
        <>
          {isFiltered && currentJobs.length > 0 && (
            <p className='mb-2 text-xs text-gray-500' aria-live='polite'>
              Showing {currentJobs.length} of {loadedJobs.length} jobs loaded.
            </p>
          )}
          <JobsTable jobs={currentJobs} systemName={systemName ?? ''} emptyMessage={emptyMessage} />
        </>
      ) : (
        <LoadingSpinner title='Loading jobs...' className='py-10' />
      )}
    </>
  )
}

export default SystemJobList
