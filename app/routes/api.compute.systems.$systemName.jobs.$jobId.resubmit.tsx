/*************************************************************************
 Copyright (c) 2025, ETH Zurich. All rights reserved.

  Please, refer to the LICENSE file in the root directory.
  SPDX-License-Identifier: BSD-3-Clause
*************************************************************************/

import type { ActionFunctionArgs, LoaderFunctionArgs } from 'react-router'
import { redirect } from 'react-router'
import { StatusCodes } from 'http-status-codes'
// helpers
import { logInfoHttp } from '~/helpers/log-helper'
import { LogAction } from '~/helpers/log-labels'
import { handleApiErrorResponse, handleSuccessResponse } from '~/helpers/response-helper'
import { notifySuccessMessage } from '~/helpers/notification-helper'
import {
  buildResubmitPayload,
  loadResubmit,
} from '~/modules/compute/helpers/resubmit-helper.server'
// utils
import { getAuthAccessToken, getAuthUser } from '~/utils/auth.server'
// apis
import { postJob } from '~/apis/compute-api'

// Shown in the panel rather than thrown: a thrown error would replace the whole page behind it.
const panelError = async (error: unknown, fallback: string) => {
  try {
    return await handleApiErrorResponse(error)
  } catch {
    const detail = error instanceof Error ? ` ${error.message}` : ''
    return Response.json(
      { error: { message: `${fallback}${detail}` } },
      { status: StatusCodes.INTERNAL_SERVER_ERROR },
    )
  }
}

// Resubmit from the slide-over panel: GET returns what would be submitted, POST submits it.
// Both read the job again from the scheduler; the browser only sends the job id.

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const headers = new Headers()
  const accessToken = await getAuthAccessToken(request, headers)
  try {
    const authUser = await getAuthUser(request)
    const result = await loadResubmit(
      accessToken,
      params.systemName || '',
      params.jobId || '',
      authUser?.username,
      request,
    )
    return handleSuccessResponse(result, StatusCodes.OK, headers)
  } catch (error) {
    return panelError(error, 'Unable to load the job.')
  }
}

export const action = async ({ request, params }: ActionFunctionArgs) => {
  const headers = new Headers()
  const accessToken = await getAuthAccessToken(request, headers)
  const systemName = params.systemName || ''
  const sourceJobId = params.jobId || ''
  try {
    const authUser = await getAuthUser(request)
    const { resubmit, account, error } = await loadResubmit(
      accessToken,
      systemName,
      sourceJobId,
      authUser?.username,
      request,
    )
    if (!resubmit) {
      return handleSuccessResponse({ error: { message: error } }, StatusCodes.CONFLICT, headers)
    }
    const requestId = crypto.randomUUID()
    const { jobId } = await postJob(
      accessToken,
      systemName,
      buildResubmitPayload(resubmit, account),
      request,
      requestId,
    )
    logInfoHttp({
      eventAction: LogAction.COMPUTE_JOB_SUBMIT_RESUBMIT,
      request,
      requestId,
      extraInfo: {
        username: authUser?.username,
        system: systemName,
        account,
        jobId,
        'firecrest.resubmittedFromJobId': sourceJobId,
      },
    })
    await notifySuccessMessage(
      {
        title: 'Job resubmission',
        text: `Job ${sourceJobId} resubmitted successfully with id <${jobId}>`,
      },
      request,
      headers,
    )
    return redirect(`/compute/systems/${systemName}/accounts/${encodeURIComponent(account)}`, {
      headers,
    })
  } catch (error) {
    return panelError(error, 'Unable to resubmit the job.')
  }
}
