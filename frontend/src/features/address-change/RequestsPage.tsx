import type { FC, ReactNode } from 'react'
import { useEffect, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { AlertBanner, Button, InlineAlert } from '@bcgov/design-system-react-components'
import homepageArt from '@/assets/Homepage_Transparent.png'
import { useAuth } from '@/auth/auth-context'
import { isDataResetEnabled } from '@/auth/auth-service'
import { STEP_LABELS } from './AddressChangeForm'
import DeleteDataModal from './DeleteDataModal'
import DeleteDraftModal from './DeleteDraftModal'
import { listAddressChangeRequests, type AddressChangeSummary } from './api'
import { formatDateTime } from './format'

const TERMINAL_STATUSES = ['COMPLETED', 'CLOSED']
const DRAFT_RETENTION_DAYS = 30
const MS_PER_DAY = 24 * 60 * 60 * 1000

const draftDaysRemaining = (updatedAt: string, now = Date.now()) =>
  Math.max(0, DRAFT_RETENTION_DAYS - Math.floor((now - new Date(updatedAt).getTime()) / MS_PER_DAY))

const lastCompletedStep = (draftStep: number | null) =>
  draftStep && draftStep > 0 ? STEP_LABELS[Math.min(draftStep, STEP_LABELS.length) - 1] : 'None yet'

const START_ART_ALT =
  'A person updating their address on a laptop, with arrows pointing to vehicle, health and identity services.'
const PARTNER_LABELS: Record<string, string> = { ICBC: 'ICBC', HEALTH: 'MSP' }
const OPERATION_DOT: Record<string, { className: string; label: string }> = {
  SUCCEEDED: { className: 'request-service-dot--success', label: 'Completed' },
  FAILED: { className: 'request-service-dot--failed', label: 'Failed' },
}

const isRejected = (request: AddressChangeSummary) =>
  request.status !== 'DRAFT' && Boolean(request.operations?.some((op) => op.status === 'FAILED'))

const Section: FC<{ title: string; children: ReactNode }> = ({ title, children }) => (
  <div className="request-summary-section">
    <h3>{title}</h3>
    <p>{children}</p>
  </div>
)

const RequestSummary: FC<{ request: AddressChangeSummary }> = ({ request }) => {
  const isDraft = request.status === 'DRAFT'
  const isCompleted = TERMINAL_STATUSES.includes(request.status)
  let tag = { className: 'request-tag--progress', label: 'In progress' }
  if (isDraft) tag = { className: 'request-tag--draft', label: 'Draft' }
  else if (isRejected(request)) tag = { className: 'request-tag--rejected', label: 'Rejected' }
  else if (isCompleted) tag = { className: 'request-tag--completed', label: 'Submitted' }
  return (
    <div className="request-summary">
      <div className="request-summary-header">
        <div>
          <h2>Address change request</h2>
          {!isDraft && <p>Request number: {request.requestId}</p>}
        </div>
        <span className={`request-tag ${tag.className}`}>{tag.label}</span>
      </div>
      <hr />
      <div className="request-summary-sections">
        {isDraft ? (
          <>
            <Section title="Started">{formatDateTime(request.createdAt)}</Section>
            <Section title="Last changed">{formatDateTime(request.updatedAt)}</Section>
            <Section title="Last completed step">{lastCompletedStep(request.draftStep)}</Section>
          </>
        ) : (
          <>
            <Section title="Submitted">
              {formatDateTime(request.submittedAt ?? request.createdAt)}
            </Section>
            <Section title="Residential address">{request.newAddress ?? '—'}</Section>
            <div className="request-summary-section">
              <h3>Service selected</h3>
              {(request.operations ?? []).length === 0 ? (
                <p>—</p>
              ) : (
                (request.operations ?? []).map((op) => (
                  <p key={op.partnerCode} className="request-summary-service">
                    {PARTNER_LABELS[op.partnerCode] ?? op.partnerCode}
                    {OPERATION_DOT[op.status] && (
                      <>
                        <span
                          aria-hidden="true"
                          className={`request-service-dot ${OPERATION_DOT[op.status].className}`}
                        />
                        <span className="visually-hidden">{OPERATION_DOT[op.status].label}</span>
                      </>
                    )}
                  </p>
                ))
              )}
            </div>
          </>
        )}
      </div>
    </div>
  )
}

const renderActiveAlert = (active: AddressChangeSummary) => {
  if (active.status === 'DRAFT') {
    return (
      <InlineAlert
        description="You can continue your address change from the last completed step."
        title={`Your draft is saved for the next ${draftDaysRemaining(active.updatedAt)} days.`}
        variant="info"
      />
    )
  }
  if (isRejected(active)) {
    return (
      <InlineAlert
        description="One or more services could not accept your new address. Check the services below."
        title="Your address change was rejected."
        variant="danger"
      />
    )
  }
  return (
    <InlineAlert
      description="Your address change is in progress. Check back in a few days."
      title="What's happening now?"
      variant="info"
    />
  )
}

const RequestsPage: FC = () => {
  const navigate = useNavigate()
  const { user } = useAuth()
  const [requests, setRequests] = useState<AddressChangeSummary[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [isDeleteOpen, setIsDeleteOpen] = useState(false)
  const [draftToDelete, setDraftToDelete] = useState<string | null>(null)

  useEffect(() => {
    void listAddressChangeRequests()
      .then(setRequests)
      .catch(() => setLoadError(true))
      .finally(() => setIsLoading(false))
  }, [])

  const startNew = () => void navigate({ to: '/address-change/new' })
  const resume = (draft: string) => void navigate({ to: '/address-change/new', search: { draft } })
  const active = requests.find((request) => !TERMINAL_STATUSES.includes(request.status))
  const completed = requests.filter((request) => TERMINAL_STATUSES.includes(request.status))
  const isDraft = active?.status === 'DRAFT'
  const ready = !isLoading && !loadError
  const showDeleteRequest = isDataResetEnabled() && requests.some((r) => r.status !== 'DRAFT')

  return (
    <>
      <section aria-labelledby="requests-heading" className="app-card requests-page">
        <h1 id="requests-heading">{user?.firstName ? `Hello, ${user.firstName}` : 'Hello'}</h1>
        <p className="requests-page-intro">
          Check the status of your request or start a new address change.
        </p>
        {isLoading && <p role="status">Loading your request…</p>}
        {loadError && (
          <AlertBanner variant="danger">We could not load your address change request.</AlertBanner>
        )}
        {ready && !active && completed.length === 0 && (
          <div className="start-box">
            <img alt={START_ART_ALT} className="start-box-art" src={homepageArt} />
            <div className="start-box-content">
              <h2>Start an address change</h2>
              <p>
                Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor
                incididunt ut labore.
              </p>
              <Button onPress={startNew}>Start address change</Button>
            </div>
          </div>
        )}
        {ready && active && (
          <>
            <div className="request-alert">{renderActiveAlert(active)}</div>
            <RequestSummary request={active} />
            {!isDraft && (
              <div className="request-info-cards">
                <div className="request-info-card">
                  <span
                    className="request-info-icon request-info-icon--square"
                    aria-hidden="true"
                  />
                  <div>
                    <h3>Processing time</h3>
                    <p>Lorem ipsum dolor sit amet</p>
                  </div>
                </div>
                <div className="request-info-card">
                  <span
                    className="request-info-icon request-info-icon--circle"
                    aria-hidden="true"
                  />
                  <div>
                    <h3>How updates work</h3>
                    <span className="request-info-link">View what happens next</span>
                  </div>
                </div>
                <div className="request-info-card">
                  <span
                    className="request-info-icon request-info-icon--triangle"
                    aria-hidden="true"
                  />
                  <div>
                    <h3>Need help?</h3>
                    <span className="request-info-link">Contact us</span>
                  </div>
                </div>
              </div>
            )}
            {isDraft && (
              <div className="request-actions">
                <Button
                  className="request-delete-link"
                  danger
                  onPress={() => setDraftToDelete(active.requestId)}
                  variant="tertiary"
                >
                  Delete draft
                </Button>
                <Button onPress={() => resume(active.requestId)}>Continue draft</Button>
              </div>
            )}
          </>
        )}
        {ready && completed.length > 0 && (
          <div className="completed-requests">
            {!active && (
              <div className="request-alert">
                {isRejected(completed[0]) ? (
                  <InlineAlert
                    description="One or more services could not accept your new address. Check the services below."
                    title="Your address change was rejected."
                    variant="danger"
                  />
                ) : (
                  <InlineAlert
                    description="Your new address has been sent to the services you selected."
                    title="Your address change has been submitted."
                    variant="success"
                  />
                )}
              </div>
            )}
            {completed.map((request) => (
              <RequestSummary key={request.requestId} request={request} />
            ))}
          </div>
        )}
        {ready && showDeleteRequest && (
          <div className="request-actions">
            <Button
              className="request-delete-link"
              danger
              onPress={() => setIsDeleteOpen(true)}
              variant="tertiary"
            >
              Delete request
            </Button>
          </div>
        )}
        <DeleteDraftModal
          onClose={() => setDraftToDelete(null)}
          onDeleted={(requestId) => {
            setRequests((current) => current.filter((request) => request.requestId !== requestId))
            setDraftToDelete(null)
          }}
          requestId={draftToDelete}
        />
        {isDataResetEnabled() && (
          <DeleteDataModal
            isOpen={isDeleteOpen}
            onClose={() => setIsDeleteOpen(false)}
            onDeleted={() => {
              setRequests([])
              setIsDeleteOpen(false)
            }}
          />
        )}
      </section>
      {ready && !active && completed.length > 0 && (
        <div className="start-another">
          <img alt={START_ART_ALT} className="start-another-art" src={homepageArt} />
          <p>Lorem ipsum dolor sit amet, consectetur adipiscing elit.</p>
          <Button onPress={startNew}>Start a new address change</Button>
        </div>
      )}
    </>
  )
}

export default RequestsPage
