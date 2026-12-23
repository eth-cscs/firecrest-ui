/*************************************************************************
 Copyright (c) 2025, ETH Zurich. All rights reserved.

  Please, refer to the LICENSE file in the root directory.
  SPDX-License-Identifier: BSD-3-Clause
*************************************************************************/

export type JobDescription = {
  script?: string
  script_path?: string
  account?: string
  name?: string
  working_directory: string
  standard_input?: string
  standard_output?: string
  standard_error?: string
  environment?: Record<string, string>
  reservation?: string
  partition?: string
}

export type PostJobPayload = {
  job: JobDescription
}

export type PostJobResponse = {
  jobId: number
}

// Form
// local: uploaded file; remote: script path on the cluster; previous: script of an earlier job,
// as the scheduler kept it (resubmit), sent as content like an uploaded file.
export type JobScriptMode = 'local' | 'remote' | 'previous'

export type PostJobFormPayload = {
  system: string
  scriptMode: JobScriptMode
  file?: any
  remoteScript?: string
  script?: string
  resubmittedFrom?: string
  account?: string
  name?: string
  workingDirectory: string
  standardInput?: string
  standardOutput?: string
  standardError?: string
  environment?: string
  reservation?: string
  partition?: string
}

export const convertPostJobFormToApiPayload = async (
  payload: PostJobFormPayload,
): Promise<PostJobPayload> => {
  const isRemote = payload.scriptMode === 'remote'
  const script = isRemote
    ? undefined
    : payload.scriptMode === 'previous'
      ? // Browsers submit textarea line breaks as CRLF, which a shell script does not survive
        payload.script?.replace(/\r\n?/g, '\n')
      : await payload.file.text()
  return {
    job: {
      script: script,
      script_path: isRemote ? payload.remoteScript : undefined,
      working_directory: payload.workingDirectory,
      account: payload.account,
      // Only send a name when the user typed one. Any name sent here becomes `sbatch --job-name`,
      // which overrides the script's own `#SBATCH --job-name` - so no fallback to the script file
      // name. Without a name, Slurm uses the script's directive, else the file name (remote
      // scripts) or "sbatch" (uploaded scripts).
      name: payload.name?.trim() || undefined,
      standard_input: payload.standardInput,
      standard_output: payload.standardOutput,
      standard_error: payload.standardError,
      environment: payload.environment ? JSON.parse(payload.environment) : undefined,
      reservation: payload.reservation || undefined,
      partition: payload.partition || undefined,
    },
  }
}
