/*************************************************************************
 Copyright (c) 2025, ETH Zurich. All rights reserved.

  Please, refer to the LICENSE file in the root directory.
  SPDX-License-Identifier: BSD-3-Clause
*************************************************************************/

import type { Job, JobMetadata } from '~/types/api-job'
import {
  canOfferResubmit,
  checkResubmit,
  getResubmitJobName,
  getResubmitPrefill,
  getResubmitUrl,
} from './resubmit-helper'

const makeJob = (overrides: Partial<Job> = {}): Job =>
  ({
    jobId: '1234',
    name: 'my-job',
    user: 'alice',
    account: 'proj01',
    partition: 'normal',
    workingDirectory: '/home/alice/run',
    status: { state: 'COMPLETED', stateReason: '', exitCode: 0, interruptSignal: 0 },
    ...overrides,
  }) as Job

const makeMetadata = (overrides: Partial<JobMetadata> = {}): JobMetadata => ({
  jobId: '1234',
  script: '#!/bin/bash\necho hi\n',
  standardInput: '/dev/null',
  standardOutput: '/home/alice/run/slurm-1234.out',
  standardError: '/home/alice/run/slurm-1234.out',
  ...overrides,
})

describe('canOfferResubmit', () => {
  it('offers it for the own job', () => {
    expect(canOfferResubmit(makeJob(), 'alice')).toBe(true)
  })

  it.each([
    ['another user', makeJob(), 'bob'],
    ['no user known', makeJob(), undefined],
    ['no job', null, 'alice'],
    ['no working directory', makeJob({ workingDirectory: ' ' }), 'alice'],
    ['no account', makeJob({ account: '' }), 'alice'],
  ])('does not offer it with %s', (_label, job, username) => {
    expect(canOfferResubmit(job as Job | null, username)).toBe(false)
  })
})

describe('checkResubmit', () => {
  it('passes when the job and its script are available', () => {
    expect(checkResubmit(makeJob(), makeMetadata(), 'alice')).toEqual({ ok: true })
  })

  it.each([
    ['null', null],
    ['empty', ''],
    ['blank', '  \n'],
  ])('fails with a reason when the script is %s', (_label, script) => {
    const result = checkResubmit(makeJob(), makeMetadata({ script }), 'alice')
    expect(result.ok).toBe(false)
    expect(!result.ok && result.reason).toMatch(/batch script/)
  })

  it('fails without metadata', () => {
    expect(checkResubmit(makeJob(), null, 'alice').ok).toBe(false)
  })

  it('reports the job check first', () => {
    const result = checkResubmit(makeJob(), makeMetadata(), 'bob')
    expect(!result.ok && result.reason).toMatch(/Only the user/)
  })
})

describe('getResubmitJobName', () => {
  it('keeps a real name', () => {
    expect(getResubmitJobName(makeJob({ name: 'job.sh' }))).toBe('job.sh')
  })

  it("drops Slurm's default name for piped scripts", () => {
    expect(getResubmitJobName(makeJob({ name: 'sbatch' }))).toBe('')
  })
})

describe('getResubmitPrefill', () => {
  it('maps the job and metadata, leaving out output paths and /dev/null input', () => {
    expect(getResubmitPrefill(makeJob(), makeMetadata())).toEqual({
      jobId: '1234',
      script: '#!/bin/bash\necho hi\n',
      name: 'my-job',
      workingDirectory: '/home/alice/run',
      partition: 'normal',
      standardInput: '',
    })
  })

  it('keeps a real input file', () => {
    const prefill = getResubmitPrefill(makeJob(), makeMetadata({ standardInput: '/home/a/in' }))
    expect(prefill.standardInput).toBe('/home/a/in')
  })
})

describe('getResubmitUrl', () => {
  it("points to the submit page of the job's account", () => {
    expect(getResubmitUrl('daint', makeJob())).toBe(
      '/compute/systems/daint/accounts/proj01/submit?fromJob=1234',
    )
  })
})
