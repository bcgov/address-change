import type { FC } from 'react'
import { Button } from 'react-bootstrap'
import { useNavigate } from '@tanstack/react-router'

const NotFound: FC = () => {
  const navigate = useNavigate()
  const buttonClicked = () => {
    navigate({
      to: '/',
    })
  }
  return (
    <div className="d-flex flex-column justify-content-center align-items-center">
      <h2>404</h2>
      <p>The page you’re looking for does not exist.</p>
      <Button name="homeBtn" id="homeBtn" onClick={() => buttonClicked()} variant="contained">
        Back Home
      </Button>
    </div>
  )
}

export default NotFound
