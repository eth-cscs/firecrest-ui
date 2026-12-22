/*************************************************************************
 Copyright (c) 2025, ETH Zurich. All rights reserved.

  Please, refer to the LICENSE file in the root directory.
  SPDX-License-Identifier: BSD-3-Clause
*************************************************************************/

import React, { useEffect, useRef } from 'react'
import { Link, useFetcher } from 'react-router'
// types
import type { Job } from '~/types/api-job'
import type { ResubmitPrefill } from '~/modules/compute/helpers/resubmit-helper'
// helpers
import { classNames } from '~/helpers/class-helper'
import { getResubmitUrl } from '~/modules/compute/helpers/resubmit-helper'
// overlays
import BaseSlideOver from '~/components/overlays/BaseSliderOver'
// alerts
import AlertError from '~/components/alerts/AlertError'
import AlertWarning from '~/components/alerts/AlertWarning'
// lists
import { AttributesList, AttributesListItem } from '~/components/lists/AttributesList'
// buttons
import LoadingButton from '~/components/buttons/LoadingButton'
// spinners
import LoadingSpinner from '~/components/spinners/LoadingSpinner'

// Loader result of api.compute.systems.$systemName.jobs.$jobId.resubmit: the resubmit, the
// reason it is not possible (string), or a failed request ({ message })
type ResubmitLoaderData = {
  resubmit?: ResubmitPrefill | null
  account?: string | null
  error?: string | { message: string } | null
}

interface JobResubmitSlideOverProps {
  job: Job
  systemName: string
  open: boolean
  onClose: () => void
}

// Confirms and submits a resubmit of `job` without leaving the page. The job and its script are
// fetched when the panel opens, and fetched again by the server on submit.
const JobResubmitSlideOver: React.FC<JobResubmitSlideOverProps> = ({
  job,
  systemName,
  open,
  onClose,
}) => {
  const loadFetcher = useFetcher<ResubmitLoaderData>()
  const submitFetcher = useFetcher<{ error?: { message: string } }>()
  const submitted = useRef(false)
  const resubmitApiUrl = `/api/compute/systems/${encodeURIComponent(
    systemName,
  )}/jobs/${encodeURIComponent(String(job.jobId))}/resubmit`

  useEffect(() => {
    if (open) {
      submitted.current = false
      loadFetcher.load(resubmitApiUrl)
    }
  }, [open, resubmitApiUrl])

  // A successful submit redirects to the job list (with the notification); close the panel then.
  // On failure the action returns an error and the panel stays open to show it.
  useEffect(() => {
    if (submitted.current && submitFetcher.state === 'idle') {
      submitted.current = false
      if (!submitFetcher.data?.error) {
        onClose()
      }
    }
  }, [submitFetcher.state, submitFetcher.data, onClose])

  const handleResubmit = () => {
    submitted.current = true
    submitFetcher.submit({}, { method: 'post', action: resubmitApiUrl })
  }

  const data = loadFetcher.data
  const isLoading = loadFetcher.state !== 'idle' || data === undefined
  const isSubmitting = submitFetcher.state !== 'idle'
  const resubmit = data?.resubmit
  const reason = typeof data?.error === 'string' ? data.error : null
  const loadError = data?.error && typeof data.error !== 'string' ? data.error : null
  const newJobUrl = `/compute/systems/${encodeURIComponent(systemName)}/accounts/${encodeURIComponent(
    job.account,
  )}/submit`

  return (
    <BaseSlideOver
      isOpen={open}
      setIsOpen={(value: boolean) => !value && !isSubmitting && onClose()}
      title={`Resubmit job ${job.jobId}`}
      subtitle={
        <span className='text-sm text-gray-500'>
          Submit a new job from the batch script of this job, as the scheduler kept it.
        </span>
      }
    >
      {isLoading ? (
        <LoadingSpinner title='Loading job…' className='py-12' />
      ) : loadError ? (
        <AlertError error={loadError} />
      ) : !resubmit ? (
        <AlertWarning title='Resubmit not possible'>
          <p>{reason}</p>
          <p className='mt-2'>
            <Link to={newJobUrl} className='font-medium underline'>
              Submit a new job
            </Link>
          </p>
        </AlertWarning>
      ) : (
        <div className='flex flex-col gap-4'>
          <AlertError error={submitFetcher.data?.error} />
          <AttributesList>
            <AttributesListItem label='Job name'>
              {resubmit.name || <span className='text-gray-500'>From the script</span>}
            </AttributesListItem>
            <AttributesListItem label='Account'>{data?.account}</AttributesListItem>
            <AttributesListItem label='Working directory'>
              <span className='break-all'>{resubmit.workingDirectory}</span>
            </AttributesListItem>
            <AttributesListItem label='Partition'>
              {resubmit.partition || <span className='text-gray-500'>Default</span>}
            </AttributesListItem>
            <AttributesListItem label='Standard input'>
              {resubmit.standardInput ? (
                <span className='break-all'>{resubmit.standardInput}</span>
              ) : (
                <span className='text-gray-500'>None</span>
              )}
            </AttributesListItem>
          </AttributesList>
          <div>
            <h4 className='mb-2 text-sm font-medium text-gray-900'>Batch script</h4>
            <pre className='max-h-80 overflow-auto rounded-md bg-gray-50 p-3 font-mono text-xs text-gray-800 ring-1 ring-inset ring-gray-200'>
              {resubmit.script}
            </pre>
          </div>
          <p className='text-sm text-gray-600'>
            Environment variables, reservation and output/error file paths set at submission are not
            carried over; <code>#SBATCH</code> directives in the script still apply. To change
            anything, edit before submitting.
          </p>
          <div className='flex items-center justify-end gap-2 bg-gray-50 px-4 py-3'>
            <Link
              to={getResubmitUrl(systemName, job)}
              className={classNames(
                isSubmitting ? 'pointer-events-none opacity-50' : '',
                'inline-flex justify-center rounded-md border border-gray-300 bg-white py-2 px-4 text-sm font-medium text-gray-700 shadow-sm hover:bg-gray-50',
              )}
            >
              Edit before submitting
            </Link>
            <LoadingButton isLoading={isSubmitting} className='sm:w-auto sm:text-sm'>
              <button
                type='button'
                onClick={handleResubmit}
                className='inline-flex justify-center rounded-md border border-transparent bg-emerald-500 py-2 px-4 text-sm font-medium text-white shadow-sm hover:bg-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:ring-offset-2'
              >
                Resubmit
              </button>
            </LoadingButton>
          </div>
        </div>
      )}
    </BaseSlideOver>
  )
}

export default JobResubmitSlideOver
