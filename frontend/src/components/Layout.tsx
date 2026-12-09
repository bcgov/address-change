import type { FC } from 'react'
import { Dropdown } from 'react-bootstrap'
import { Footer, Header } from '@bcgov/design-system-react-components'
import { useAuth } from '@/auth/auth-context'

type Props = {
  children: React.ReactNode
}

const svgProps = {
  width: 20,
  height: 20,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
  focusable: false,
} as const

const BackArrowIcon = () => (
  <svg {...svgProps} width={18} height={18} stroke="var(--typography-color-link)">
    <title>Back</title>
    <path d="M19 12H5M11 6l-6 6 6 6" />
  </svg>
)

const ProfileIcon = () => (
  <svg {...svgProps} width={20} height={20} fill="currentColor" strokeWidth={0}>
    <title>Profile</title>
    <path
      fillRule="evenodd"
      d="M12 1.5a10.5 10.5 0 1 0 0 21 10.5 10.5 0 0 0 0-21zM12 5.5a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7zM5.9 18.2C7.1 15.9 9.3 14.5 12 14.5s4.9 1.4 6.1 3.7A8.5 8.5 0 0 1 12 20.5a8.5 8.5 0 0 1-6.100-2.300z"
    />
  </svg>
)

const GearIcon = () => (
  <svg {...svgProps}>
    <title>Settings</title>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
  </svg>
)

const LogOutIcon = () => (
  <svg {...svgProps}>
    <title>Log out</title>
    <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" />
  </svg>
)

const ChevronIcon = () => (
  <svg {...svgProps} width={16} height={16} className="app-chevron">
    <title>Menu</title>
    <path d="M5 9l7 7 7-7" />
  </svg>
)

const LogInIcon = () => (
  <svg {...svgProps} width={18} height={18}>
    <title>Log in</title>
    <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M15 12H3" />
  </svg>
)

const Layout: FC<Props> = ({ children }) => {
  const { isAuthenticated, user, signIn, signOut } = useAuth()
  const firstName = user?.firstName || user?.displayName.split(/\s+/)[0] || 'Account'

  return (
    <div className="d-flex flex-column min-vh-100">
      <div className="app-topbar">
        <div className="app-topbar-inner">
          {/* No destination yet */}
          <span className="app-back-link">
            <BackArrowIcon />
            Back to Single Digital Gateway
          </span>
          {isAuthenticated ? (
            <Dropdown align="end">
              <Dropdown.Toggle variant="link" className="app-user-toggle" id="user-menu">
                <ProfileIcon />
                <span className="app-user-name">{firstName}</span>
                <ChevronIcon />
              </Dropdown.Toggle>
              <Dropdown.Menu>
                <Dropdown.Item as="button" type="button" className="app-menu-item">
                  <GearIcon />
                  Settings
                </Dropdown.Item>
                <Dropdown.Item
                  as="button"
                  type="button"
                  className="app-menu-item"
                  onClick={() => void signOut()}
                >
                  <LogOutIcon />
                  Log out
                </Dropdown.Item>
              </Dropdown.Menu>
            </Dropdown>
          ) : (
            <button type="button" className="app-login-button" onClick={() => void signIn()}>
              <LogInIcon />
              Log in
            </button>
          )}
        </div>
      </div>
      <Header
        skipLinks={[
          <a href="#main-content" key="skip-main">
            Skip to main content
          </a>,
        ]}
      >
        <div className="bcds-header--line" />
        <h1 className="app-header-title">
          <span className="app-header-title-main">Single Digital Gateway</span>{' '}
          <span className="app-header-title-divider" aria-hidden="true" />{' '}
          <span className="app-header-title-sub">Address Change</span>
        </h1>
      </Header>
      <main className="app-main" id="main-content">
        {children}
      </main>
      <Footer />
    </div>
  )
}

export default Layout
