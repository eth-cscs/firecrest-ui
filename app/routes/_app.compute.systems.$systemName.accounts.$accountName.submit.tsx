/*************************************************************************
 Copyright (c) 2025, ETH Zurich. All rights reserved.

  Please, refer to the LICENSE file in the root directory.
  SPDX-License-Identifier: BSD-3-Clause
*************************************************************************/

import type { ActionFunctionArgs, LoaderFunctionArgs } from 'react-router'
import { redirect, useLoaderData, useActionData, useRouteError } from 'react-router'
import { parseFormData } from '@mjackson/form-data-parser'
import { MaxFileSizeExceededError } from '@mjackson/multipart-parser'
// types
import { convertPostJobFormToApiPayload, type PostJobFormPayload } from '~/types/api-compute'
// utils
import { getAuthAccessToken, getAuthUser, requireAuth } from '~/utils/auth.server'
// helpers
import { logInfoHttp } from '~/helpers/log-helper'
import { LogAction, LogPage } from '~/helpers/log-labels'
import { getErrorFromData } from '~/helpers/error-helper'
import { handleFormErrorResponse, MaxPartSizeExceededError } from '~/helpers/response-helper'
import { notifySuccessMessage } from '~/helpers/notification-helper'
import { RESUBMIT_QUERY_PARAM } from '~/modules/compute/helpers/resubmit-helper'
import { loadResubmit } from '~/modules/compute/helpers/resubmit-helper.server'
// apis
import { postJob } from '~/apis/compute-api'
import { getSystems } from '~/apis/status-api'
// validations
import { validateJob } from '~/validations/computeValidation'
// views
import ErrorView from '~/components/views/ErrorView'
import JobSubmitView from '~/modules/compute/components/views/JobSubmitView'

// A submitted job script is a SLURM batch script, not an arbitrary user file - unrelated to
// the per-system max_ops_file_size used by the file manager's uploads (api.filesystems.$system
// .ops.upload.tsx). 1MB is a generous ceiling for a shell script.
const MAX_JOB_SCRIPT_SIZE_BYTES = 1_000_000

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  // Check authentication
  const { auth } = await requireAuth(request)
  logInfoHttp({
    eventAction: LogPage.COMPUTE_SUBMIT,
    request: request,
    extraInfo: {
      username: auth.user.username,
      system: params.systemName,
      account: params.accountName,
    },
  })
  // Get auth access token
  const accessToken = await getAuthAccessToken(request)
  // Get params
  const systemName = params.systemName!
  const accountName = params.accountName!
  const resubmitJobId = new URL(request.url).searchParams.get(RESUBMIT_QUERY_PARAM)?.trim()
  // Call api/s and fetch data
  // `?fromJob=<id>`: pre-fill the form from that job (resubmit)
  const [{ systems }, { resubmit, error: resubmitError }] = await Promise.all([
    getSystems(accessToken, request),
    resubmitJobId
      ? loadResubmit(accessToken, systemName, resubmitJobId, auth.user.username, request)
      : Promise.resolve({ resubmit: null, error: null }),
  ])
  // Return response (deferred response)
  return {
    formData: {
      systems: systems,
      username: auth.user.username,
      systemName: systemName,
      accountName: accountName,
      resubmit,
    },
    resubmitError,
  }
}

export const action = async ({ request, params }: ActionFunctionArgs) => {
  // Create a headers object
  const headers = new Headers()
  // Authenticate the request and get the accessToken back, this will be the
  // already saved token or the refreshed one, in that case the headers above
  // will have the Set-Cookie header appended
  const accessToken = await getAuthAccessToken(request, headers)
  const authUser = await getAuthUser(request)
  // Get params
  const systemName = params.systemName!
  const accountName = params.accountName!
  try {
    // Get form data
    const formData = await parseFormData(request, { maxFileSize: MAX_JOB_SCRIPT_SIZE_BYTES })
    // Validate
    const formPayload: PostJobFormPayload = await validateJob(formData)
    // Payload
    const payload = await convertPostJobFormToApiPayload(formPayload)
    // Post data
    const requestId = crypto.randomUUID()
    const responseJob = await postJob(accessToken, formPayload.system, payload, request, requestId)
    const jobId = responseJob.jobId
    logInfoHttp({
      eventAction: {
        local: LogAction.COMPUTE_JOB_SUBMIT_LOCAL,
        remote: LogAction.COMPUTE_JOB_SUBMIT_REMOTE,
        previous: LogAction.COMPUTE_JOB_SUBMIT_RESUBMIT,
      }[formPayload.scriptMode],
      request,
      requestId,
      extraInfo: {
        username: authUser?.username,
        system: systemName,
        account: accountName,
        jobId,
        ...(formPayload.scriptMode === 'previous' && {
          'firecrest.resubmittedFromJobId': formPayload.resubmittedFrom,
        }),
      },
    })
    // Notify success message
    await notifySuccessMessage(
      {
        title: 'Job submission',
        text: `Job created successfully with id <${jobId}>`,
      },
      request,
      headers,
    )
    // Redirect with headers
    return redirect(`/compute/systems/${systemName}/accounts/${accountName}`, {
      headers: headers,
    })
  } catch (error) {
    if (error instanceof MaxFileSizeExceededError) {
      return handleFormErrorResponse(new MaxPartSizeExceededError(MAX_JOB_SCRIPT_SIZE_BYTES))
    }
    return handleFormErrorResponse(error)
  }
}

export default function AppComputeJobsNewUploadRoute() {
  const data = useActionData()
  const { formData, resubmitError }: any = useLoaderData()
  return (
    <JobSubmitView
      formData={formData}
      error={getErrorFromData(data)}
      resubmitError={resubmitError}
    />
  )
}

export function ErrorBoundary() {
  const error = useRouteError()
  return <ErrorView error={error} />
}
