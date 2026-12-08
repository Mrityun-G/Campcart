import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'
import { BrowserRouter, MemoryRouter, Navigate, Route, Routes, useLocation } from 'react-router'

import Layout, { RequirePermission, useTheme } from './components/Layout'
import { Loading, ToastProvider } from './components/ui'
import { ApiError } from './lib/api'
import { AuthProvider, useAuth } from './lib/auth'
import Account from './pages/Account'
import Admins from './pages/Admins'
import AuditLog from './pages/AuditLog'
import ComplaintDetail from './pages/ComplaintDetail'
import Complaints from './pages/Complaints'
import Dashboard from './pages/Dashboard'
import ListingReview from './pages/ListingReview'
import Listings from './pages/Listings'
import Login from './pages/Login'
import Notifications from './pages/Notifications'
import Offers from './pages/Offers'
import Settings from './pages/Settings'
import StudentDetail from './pages/StudentDetail'
import Students from './pages/Students'
import TransactionDetail from './pages/TransactionDetail'
import Transactions from './pages/Transactions'
import Universities from './pages/Universities'

export function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 15_000,
        refetchOnWindowFocus: true,
        // Never retry auth/permission/validation failures; retry transient errors once.
        retry: (count, err) => !(err instanceof ApiError && err.status >= 400 && err.status < 500) && count < 1,
      },
    },
  })
}

function RequireAuth({ children }: { children: ReactNode }) {
  const { admin, status } = useAuth()
  const location = useLocation()
  if (status === 'loading') return <Loading label="Restoring your session" />
  if (!admin) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />
  return <>{children}</>
}

function ThemeBoot() {
  useTheme()
  return null
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route
        element={
          <RequireAuth>
            <Layout />
          </RequireAuth>
        }
      >
        <Route index element={<RequirePermission perm="students.read"><Dashboard /></RequirePermission>} />
        <Route path="students" element={<RequirePermission perm="students.read"><Students /></RequirePermission>} />
        <Route path="students/:id" element={<RequirePermission perm="students.read"><StudentDetail /></RequirePermission>} />
        <Route path="listings" element={<RequirePermission perm="products.review"><Listings /></RequirePermission>} />
        <Route path="listings/:id" element={<RequirePermission perm="products.review"><ListingReview /></RequirePermission>} />
        <Route path="offers" element={<RequirePermission perm="offers.read"><Offers /></RequirePermission>} />
        <Route path="transactions" element={<RequirePermission perm="transactions.read"><Transactions /></RequirePermission>} />
        <Route path="transactions/:id" element={<RequirePermission perm="transactions.read"><TransactionDetail /></RequirePermission>} />
        <Route path="complaints" element={<RequirePermission perm="complaints.manage"><Complaints /></RequirePermission>} />
        <Route path="complaints/:id" element={<RequirePermission perm="complaints.manage"><ComplaintDetail /></RequirePermission>} />
        <Route path="audit" element={<RequirePermission perm="audit.read"><AuditLog /></RequirePermission>} />
        <Route path="universities" element={<RequirePermission perm="students.read"><Universities /></RequirePermission>} />
        <Route path="settings" element={<RequirePermission perm="settings.manage"><Settings /></RequirePermission>} />
        <Route path="admins" element={<RequirePermission perm="admins.manage"><Admins /></RequirePermission>} />
        <Route path="account" element={<Account />} />
        <Route path="notifications" element={<Notifications />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  )
}

export function Providers({ children, client }: { children: ReactNode; client: QueryClient }) {
  return (
    <QueryClientProvider client={client}>
      <ToastProvider>
        <AuthProvider>
          <ThemeBoot />
          {children}
        </AuthProvider>
      </ToastProvider>
    </QueryClientProvider>
  )
}

export default function App() {
  const [client] = useState(makeQueryClient)
  return (
    <BrowserRouter basename="/admin">
      <Providers client={client}>
        <AppRoutes />
      </Providers>
    </BrowserRouter>
  )
}

/** Used by tests to render the app at a given route. */
export function TestApp({ path, client }: { path: string; client: QueryClient }) {
  return (
    <MemoryRouter initialEntries={[path]}>
      <Providers client={client}>
        <AppRoutes />
      </Providers>
    </MemoryRouter>
  )
}
