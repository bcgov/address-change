import { fireEvent, render, screen } from '@testing-library/react'
import { describeFailure } from '../AddressChangeForm'
import { SubmissionResultPanel } from '../steps'

const httpError = (status: number, message?: string) => ({
  response: { status, data: message ? { message } : {} },
})

describe('describeFailure', () => {
  test('network errors are retryable', () => {
    expect(describeFailure(new Error('Network Error'))).toMatchObject({ canRetry: true })
  })

  test('auth errors are not retryable', () => {
    expect(describeFailure(httpError(401))).toMatchObject({ canRetry: false })
    expect(describeFailure(httpError(403))).toMatchObject({ canRetry: false })
  })

  test('validation errors allow editing and use the server message', () => {
    expect(describeFailure(httpError(400, 'Postal code invalid'))).toEqual({
      reason: 'Postal code invalid',
      canRetry: false,
      canEdit: true,
    })
  })

  test('reads RFC 9457 problem details from the backend', () => {
    const error = {
      response: {
        status: 400,
        data: {
          detail: 'Invalid request body',
          errors: [{ message: 'Invalid value at /newAddress/postalCode' }],
        },
      },
    }
    expect(describeFailure(error)).toMatchObject({
      reason: 'Invalid request body (Invalid value at /newAddress/postalCode)',
      canEdit: true,
    })
  })

  test('408, 429 and 5xx errors are retryable', () => {
    for (const status of [408, 429, 500, 503]) {
      expect(describeFailure(httpError(status))).toMatchObject({ canRetry: true })
    }
  })
})

describe('SubmissionResultPanel', () => {
  const at = new Date(2026, 11, 2, 14, 5)

  test('success shows reference, timestamp and next steps', () => {
    const onReturnHome = vi.fn()
    render(
      <SubmissionResultPanel
        onReturnHome={onReturnHome}
        referenceNumber="req-1"
        status="success"
        submittedAt={at}
      />,
    )
    expect(screen.getByText('Your request has been received')).toBeInTheDocument()
    expect(screen.getByText('Reference number: req-1')).toBeInTheDocument()
    expect(
      screen.getByText((_, el) =>
        /^Submitted on December 02, 2026 at 02:05\sPM$/.test(el?.textContent ?? ''),
      ),
    ).toBeInTheDocument()
    expect(screen.getByText('Timing may vary by service partner.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Return home' }))
    expect(onReturnHome).toHaveBeenCalled()
  })

  test('moves focus to the result heading so screen readers announce it', () => {
    render(
      <SubmissionResultPanel
        onReturnHome={vi.fn()}
        referenceNumber="req-1"
        status="success"
        submittedAt={at}
      />,
    )
    expect(screen.getByRole('heading', { name: 'Your request has been received' })).toHaveFocus()
  })

  test('failure shows reason and wires retry and edit', () => {
    const onRetry = vi.fn()
    const onEdit = vi.fn()
    render(
      <SubmissionResultPanel
        canRetry
        failedAt={at}
        onEdit={onEdit}
        onRetry={onRetry}
        onReturnHome={vi.fn()}
        reason="Our service is temporarily unavailable."
        referenceNumber="req-1"
        status="failed"
      />,
    )
    expect(screen.getByText('Your request failed unexpectedly')).toBeInTheDocument()
    expect(screen.getByText('Reason: Our service is temporarily unavailable.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Retry submission' }))
    fireEvent.click(screen.getByRole('button', { name: 'Edit details' }))
    expect(onRetry).toHaveBeenCalled()
    expect(onEdit).toHaveBeenCalled()
  })

  test('failure hides retry when not retryable and omits missing reference', () => {
    render(
      <SubmissionResultPanel
        canRetry={false}
        failedAt={at}
        onRetry={vi.fn()}
        onReturnHome={vi.fn()}
        status="failed"
      />,
    )
    expect(screen.queryByRole('button', { name: 'Retry submission' })).not.toBeInTheDocument()
    expect(screen.queryByText(/Reference number/)).not.toBeInTheDocument()
  })
})
