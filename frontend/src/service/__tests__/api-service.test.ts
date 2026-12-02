import { afterEach, describe, expect, test, vi } from 'vitest'
import type { AxiosAdapter, AxiosError } from 'axios'
import { submitAddressChange, type AddressChangeRequestBody } from '@/features/address-change/api'
import apiService from '@/service/api-service'
import * as serviceStatus from '@/service/service-status'

vi.mock('@/auth/auth-service', () => ({ getValidUser: async () => null }))

const client = apiService.getAxiosInstance()
const originalAdapter = client.defaults.adapter

const failWith = (status?: number): AxiosAdapter => {
  return (config) =>
    Promise.reject({
      isAxiosError: true,
      config,
      request: {},
      response: status ? { status, data: {}, config } : undefined,
    } as unknown as AxiosError)
}

describe('submitAddressChange through the api interceptor', () => {
  afterEach(() => {
    client.defaults.adapter = originalAdapter
    vi.restoreAllMocks()
  })

  test.each([
    ['a 503 response', 503],
    ['no response', undefined],
  ])('does not replace the app on %s so the form can show its retry screen', async (_, status) => {
    const spy = vi.spyOn(serviceStatus, 'markServiceUnavailable')
    client.defaults.adapter = failWith(status)
    await expect(submitAddressChange({} as AddressChangeRequestBody)).rejects.toBeDefined()
    expect(spy).not.toHaveBeenCalled()
  })

  test('other requests still mark the service unavailable', async () => {
    const spy = vi.spyOn(serviceStatus, 'markServiceUnavailable').mockImplementation(() => {})
    client.defaults.adapter = failWith(503)
    await expect(client.get('/v1/address-change')).rejects.toBeDefined()
    expect(spy).toHaveBeenCalled()
  })
})
