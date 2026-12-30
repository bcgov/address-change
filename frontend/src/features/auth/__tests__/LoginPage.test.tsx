import { render, screen } from '@testing-library/react'
import { AuthContext, type AuthContextValue } from '@/auth/auth-context'
import LoginPage from '../LoginPage'

const auth: AuthContextValue = {
  isLoading: false,
  isAuthenticated: false,
  user: null,
  signIn: async () => undefined,
  signOut: async () => undefined,
  getAccessToken: async () => null,
}

describe('LoginPage', () => {
  test('moves focus to the page heading so screen readers announce it', () => {
    render(
      <AuthContext value={auth}>
        <LoginPage />
      </AuthContext>,
    )
    expect(
      screen.getByRole('heading', { name: 'Sign in with your B.C Service Card' }),
    ).toHaveFocus()
  })
})
