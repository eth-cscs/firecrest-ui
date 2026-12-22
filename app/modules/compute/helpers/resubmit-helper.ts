/*************************************************************************
 Copyright (c) 2025, ETH Zurich. All rights reserved.

  Please, refer to the LICENSE file in the root directory.
  SPDX-License-Identifier: BSD-3-Clause
*************************************************************************/

// types
import type { Job, JobMetadata } from '~/types/api-job'

// Resubmitting a job = submitting a new one from the batch script the scheduler kept for it.
// The scheduler keeps a copy of the script's content for every batch job, both for uploaded
// scripts and for scripts submitted by path, so the two submit modes are resubmitted the same
// way. Only the job and its metadata are read here, never scheduler-specific fields.
//
// There are two checks, because the job list does not have the script:
//  - canOfferResubmit: from the job alone, as the job list has it. It makes no extra call, so
//    the button may still lead to "script no longer available" on the submit form.
//  - checkResubmit: also requires the script, from the job metadata. Used where the metadata is
//    already loaded (job details, the pre-filled submit form).

export type ResubmitCheck = { ok: true } | { ok: false; reason: string }

// Slurm's job name for a script piped to sbatch without --job-name or #SBATCH --job-name.
const DEFAULT_STDIN_JOB_NAME = 'sbatch'

const hasText = (value: string | null | undefined): value is string =>
  typeof value === 'string' && value.trim() !== ''

const checkJob = (job: Job | null | undefined, username: string | undefined): ResubmitCheck => {
  if (!job) {
    return { ok: false, reason: 'The job details are not available.' }
  }
  if (!hasText(username) || job.user !== username) {
    return { ok: false, reason: 'Only the user who submitted the job can resubmit it.' }
  }
  if (!hasText(job.workingDirectory)) {
    return { ok: false, reason: 'The scheduler no longer reports the working directory.' }
  }
  if (!hasText(job.account)) {
    return { ok: false, reason: 'The scheduler no longer reports the account.' }
  }
  return { ok: true }
}

export const canOfferResubmit = (job: Job | null | undefined, username?: string): boolean =>
  checkJob(job, username).ok

export const checkResubmit = (
  job: Job | null | undefined,
  metadata: JobMetadata | null | undefined,
  username?: string,
): ResubmitCheck => {
  const jobCheck = checkJob(job, username)
  if (!jobCheck.ok) {
    return jobCheck
  }
  if (!hasText(metadata?.script)) {
    return {
      ok: false,
      // Either the script expired from the scheduler, or this system does not provide scripts
      reason: 'The batch script of this job is not available from the scheduler.',
    }
  }
  return { ok: true }
}

export const RESUBMIT_QUERY_PARAM = 'fromJob'

export const getResubmitUrl = (systemName: string, job: Job): string =>
  `/compute/systems/${encodeURIComponent(systemName)}/accounts/${encodeURIComponent(
    job.account,
  )}/submit?${new URLSearchParams({ [RESUBMIT_QUERY_PARAM]: String(job.jobId) }).toString()}`

// Name to pre-fill: the job's own name, unless it is Slurm's default for a piped script. Sending
// the name keeps it for jobs submitted by path, whose name came from the file name and would
// otherwise become "sbatch" once the script is sent as content.
export const getResubmitJobName = (job: Job): string =>
  hasText(job.name) && job.name !== DEFAULT_STDIN_JOB_NAME ? job.name : ''

// What the submit form is pre-filled with. Output/error paths are left out on purpose: the
// scheduler reports them already expanded (e.g. slurm-1234.out), so reusing them would write
// into the old job's files. #SBATCH directives inside the script still apply.
export interface ResubmitPrefill {
  jobId: string
  script: string
  name: string
  workingDirectory: string
  partition: string
  standardInput: string
}

export const getResubmitPrefill = (job: Job, metadata: JobMetadata): ResubmitPrefill => ({
  jobId: String(job.jobId),
  script: metadata.script ?? '',
  name: getResubmitJobName(job),
  workingDirectory: job.workingDirectory,
  partition: job.partition ?? '',
  // /dev/null is the scheduler's default, not something the user chose
  standardInput:
    hasText(metadata.standardInput) && metadata.standardInput !== '/dev/null'
      ? metadata.standardInput
      : '',
})
