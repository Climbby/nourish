import { Navigate } from 'react-router-dom'

/** `/` opens the meals list. */
export function DefaultHomeRedirect() {
  return <Navigate to="/meals" replace />
}
