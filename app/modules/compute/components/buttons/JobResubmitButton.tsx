/*************************************************************************
 Copyright (c) 2025, ETH Zurich. All rights reserved.

  Please, refer to the LICENSE file in the root directory.
  SPDX-License-Identifier: BSD-3-Clause
*************************************************************************/

import React, { useState } from 'react'
import { ArrowPathRoundedSquareIcon } from '@heroicons/react/24/outline'
// types
import type { Job, JobMetadata } from '~/types/api-job'
// helpers
import { checkResubmit } from '~/modules/compute/helpers/resubmit-helper'
// hooks
import { useAuthUsername } from '~/modules/compute/hooks/useAuthUsername'
// dialogs
import JobResubmitSlideOver from '~/modules/compute/components/dialogs/JobResubmitSlideOver'

interface JobResubmitButtonProps {
  job: Job | null | undefined
  jobMetadata: JobMetadata | null | undefined
  systemName: string | undefined
  className?: string
  iconClassName?: string
}

// Job details button opening the resubmit panel for this job. The page already has the job's
// metadata, so the full check applies: hidden whenever a resubmit is known not to be possible
// (someone else's job, script no longer available, ...).
const JobResubmitButton: React.FC<JobResubmitButtonProps> = ({
  job,
  jobMetadata,
  systemName,
  className = '',
  iconClassName = '',
}) => {
  const username = useAuthUsername()
  const [open, setOpen] = useState(false)
  if (!job || !systemName || !checkResubmit(job, jobMetadata, username).ok) {
    return null
  }
  return (
    <>
      <button type='button' onClick={() => setOpen(true)} className={className}>
        <ArrowPathRoundedSquareIcon className={iconClassName} aria-hidden='true' />
        Resubmit
      </button>
      <JobResubmitSlideOver
        job={job}
        systemName={systemName}
        open={open}
        onClose={() => setOpen(false)}
      />
    </>
  )
}

export default JobResubmitButton
