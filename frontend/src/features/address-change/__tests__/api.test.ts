import { beforeEach, describe, expect, it, vi } from 'vitest'
import { submitAddressChange, type AddressChangeRequestBody } from '../api'
import { describeFailure } from '../AddressChangeForm'

const { post, getFreshUser } = vi.hoisted(() => ({ post: vi.fn(), getFreshUser: vi.fn() }))

vi.mock('@/service/api-service', () => ({
  default: { getAxiosInstance: () => ({ post }) },
}))
vi.mock('@/auth/auth-service', () => ({ getFreshUser }))

const body = {} as AddressChangeRequestBody

describe('submitAddressChange', () => {
  beforeEach(() => {
    post.mockReset()
    getFreshUser.mockReset()
  })

  it('refreshes the token before posting', async () => {
    const order: string[] = []
    getFreshUser.mockImplementation(async () => {
      order.push('refresh')
      return { access_token: 'fresh' }
    })
    post.mockImplementation(async () => {
      order.push('post')
      return { data: { requestId: 'r1' } }
    })

    await expect(submitAddressChange(body)).resolves.toEqual({ requestId: 'r1' })
    expect(order).toEqual(['refresh', 'post'])
  })

  it('fails with a relogin reason and does not post when no fresh token is available', async () => {
    getFreshUser.mockResolvedValue(null)

    const error = await submitAddressChange(body).catch((err: unknown) => err)

    expect(post).not.toHaveBeenCalled()
    expect(describeFailure(error)).toEqual({
      reason: 'Your session has expired. Sign in again to continue.',
      canRetry: false,
    })
  })
})
