import { describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ impl: async (): Promise<unknown> => null }))

vi.mock('oidc-client-ts', () => ({
  UserManager: class {
    signinSilent = () => state.impl()
  },
  WebStorageStateStore: class {},
}))

import { getFreshUser } from '../auth-service'

describe('getFreshUser', () => {
  it('returns the refreshed user', async () => {
    const user = { access_token: 'fresh', expired: false }
    state.impl = async () => user
    await expect(getFreshUser()).resolves.toBe(user)
  })

  it('returns null when the refresh fails', async () => {
    state.impl = async () => {
      throw new Error('invalid_grant')
    }
    await expect(getFreshUser()).resolves.toBeNull()
  })

  it('returns null when the refreshed user is already expired', async () => {
    state.impl = async () => ({ access_token: 'old', expired: true })
    await expect(getFreshUser()).resolves.toBeNull()
  })
})
