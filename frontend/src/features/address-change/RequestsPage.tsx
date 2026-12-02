import type { FC, ReactNode } from 'react'
import { useEffect, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { AlertBanner, Button, InlineAlert } from '@bcgov/design-system-react-components'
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
  Math.max(
    0,
    DRAFT_RETENTION_DAYS - Math.floor((now - new Date(updatedAt).getTime()) / MS_PER_DAY),
  )

const lastCompletedStep = (draftStep: number | null) =>
  draftStep && draftStep > 0 ? STEP_LABELS[Math.min(draftStep, STEP_LABELS.length) - 1] : 'None yet'

const Section: FC<{ title: string; children: ReactNode }> = ({ title, children }) => (
  <div className="request-summary-section">
    <h3>{title}</h3>
    <p>{children}</p>
  </div>
)

const RequestSummary: FC<{ request: AddressChangeSummary }> = ({ request }) => {
  const isDraft = request.status === 'DRAFT'
  const isCompleted = TERMINAL_STATUSES.includes(request.status)
  const tag = isDraft
    ? { className: 'request-tag--draft', label: 'Draft' }
    : isCompleted
      ? { className: 'request-tag--completed', label: 'Completed' }
      : { className: 'request-tag--progress', label: 'In progress' }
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
            <Section title="Old address">{request.oldAddress ?? '—'}</Section>
            <Section title="New address">{request.newAddress ?? '—'}</Section>
          </>
        )}
      </div>
    </div>
  )
}

const RequestsPage: FC = () => {
  const navigate = useNavigate()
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
    <section aria-labelledby="requests-heading" className="app-card requests-page">
      <h1 id="requests-heading">My address change request</h1>
      <p className="requests-page-intro">
        Check the status of your request or start a new address change.
      </p>
      {isLoading && <p role="status">Loading your request…</p>}
      {loadError && (
        <AlertBanner variant="danger">We could not load your address change request.</AlertBanner>
      )}
      {ready && !active && (
        <div className="start-box">
          <h2>Start a new address change</h2>
          <p>This will only take a few minutes.</p>
          <Button onPress={startNew}>Start address change</Button>
        </div>
      )}
      {ready && active && (
        <>
          <div className="request-alert">
            {isDraft ? (
              <InlineAlert
                description="You can continue your address change from the last completed step."
                title={`Your draft is saved for the next ${draftDaysRemaining(active.updatedAt)} days.`}
                variant="info"
              />
            ) : (
              <InlineAlert
                description="Your address change is in progress. Check back in a few days."
                title="What's happening now?"
                variant="info"
              />
            )}
          </div>
          <RequestSummary request={active} />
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
              <InlineAlert
                description="Your new address has been sent to the services you selected."
                title="Your address change is complete."
                variant="success"
              />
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
  )
}

export default RequestsPage
