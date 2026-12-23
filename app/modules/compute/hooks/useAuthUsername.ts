/*************************************************************************
 Copyright (c) 2025, ETH Zurich. All rights reserved.

  Please, refer to the LICENSE file in the root directory.
  SPDX-License-Identifier: BSD-3-Clause
*************************************************************************/

import { useRouteLoaderData } from 'react-router'
// types
import type { AuthUser } from '~/types/auth'

// Username of the signed-in user, from the `_app` layout loader that every compute page sits
// under. Undefined outside that layout.
export const useAuthUsername = (): string | undefined => {
  const data = useRouteLoaderData('routes/_app') as { authUser?: AuthUser } | undefined
  return data?.authUser?.username
}
