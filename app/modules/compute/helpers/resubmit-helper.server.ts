/*************************************************************************
 Copyright (c) 2025, ETH Zurich. All rights reserved.

  Please, refer to the LICENSE file in the root directory.
  SPDX-License-Identifier: BSD-3-Clause
*************************************************************************/

// types
import type { PostJobPayload } from '~/types/api-compute'
// helpers
import {
  checkResubmit,
  getResubmitPrefill,
  type ResubmitPrefill,
} from '~/modules/compute/helpers/resubmit-helper'
// apis
import { getJob, getJobMetadata } from '~/apis/compute-api'

// Either `resubmit` (with the account to submit to) or `error` (why it is not possible).
export type LoadResubmitResult =
  | { resubmit: ResubmitPrefill; account: string; error: null }
  | { resubmit: null; account: null; error: string }

// Reads the job and its metadata again from the scheduler, and checks they still allow a
// resubmit. Used both to pre-fill and to submit, so a submit never relies on a script sent back
// by the browser.
export const loadResubmit = async (
  accessToken: string,
  systemName: string,
  jobId: string,
  username: string | undefined,
  request: Request,
): Promise<LoadResubmitResult> => {
  const [jobResponse, metadataResponse] = await Promise.all([
    getJob(accessToken, systemName, jobId, request),
    getJobMetadata(accessToken, systemName, jobId, request),
  ])
  const job = jobResponse.jobs?.[0]
  const metadata = metadataResponse.jobs?.[0]
  if (!job) {
    return { resubmit: null, account: null, error: `Job ${jobId} was not found on ${systemName}.` }
  }
  const check = checkResubmit(job, metadata, username)
  if (!check.ok || !metadata) {
    const reason = check.ok ? '' : check.reason
    return {
      resubmit: null,
      account: null,
      error: `Job ${jobId} cannot be resubmitted. ${reason}`.trim(),
    }
  }
  return { resubmit: getResubmitPrefill(job, metadata), account: job.account, error: null }
}

// The submission for a resubmit without changes, as the pre-filled form would send it.
export const buildResubmitPayload = (
  resubmit: ResubmitPrefill,
  account: string,
): PostJobPayload => ({
  job: {
    script: resubmit.script,
    working_directory: resubmit.workingDirectory,
    account,
    name: resubmit.name || undefined,
    standard_input: resubmit.standardInput || undefined,
    partition: resubmit.partition || undefined,
  },
})
