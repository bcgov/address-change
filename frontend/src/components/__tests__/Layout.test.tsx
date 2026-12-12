import { render, screen, userEvent, within } from '@/test-utils'
import { AuthContext } from '@/auth/auth-context'
import type { UserSummary } from '@/auth/claims'
import Layout from '@/components/Layout'

describe('Layout', () => {
  test('exposes one main landmark and a level-one heading, with no home button', () => {
    render(
      <Layout>
        <p>Page content</p>
      </Layout>,
    )

    expect(screen.getAllByRole('main')).toHaveLength(1)
    expect(screen.getByRole('main')).toContainElement(screen.getByText('Page content'))
    expect(
      screen.getByRole('heading', { level: 1, name: 'Single Digital Gateway Address Change' }),
    ).toBeInTheDocument()
    expect(screen.getByText('Back to Single Digital Gateway')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Log in' })).toBeInTheDocument()

    const header = screen.getByRole('banner')
    expect(within(header).queryByRole('link', { name: 'Requests' })).not.toBeInTheDocument()
    expect(within(header).queryByRole('button')).not.toBeInTheDocument()
    expect(
      within(header).getByRole('link', { name: 'Government of British Columbia' }),
    ).toBeInTheDocument()
  })

  test('shows a user menu with settings and log out when signed in', async () => {
    const signOut = vi.fn(async () => undefined)
    render(
      <AuthContext.Provider
        value={{
          isLoading: false,
          isAuthenticated: true,
          user: { firstName: 'Brady', displayName: 'Brady Mitchell' } as UserSummary,
          signIn: async () => undefined,
          signOut,
          getAccessToken: async () => null,
        }}
      >
        <Layout>
          <p>Page content</p>
        </Layout>
      </AuthContext.Provider>,
    )

    expect(screen.queryByRole('button', { name: 'Log in' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Brady/ }))
    expect(screen.getByRole('button', { name: 'Settings' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Log out' }))
    expect(signOut).toHaveBeenCalledTimes(1)
  })
})
