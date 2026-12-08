import { useMutation, useQueryClient, type QueryKey } from '@tanstack/react-query'
import { useCallback } from 'react'
import { useSearchParams } from 'react-router'

import { useToast } from '../components/ui'
import { api, type RequestOptions } from './api'

/** URL-backed list state (tab, search, page) so views are linkable and survive reloads. */
export function useListParams<T extends string>(defaultTab: T) {
  const [params, setParams] = useSearchParams()
  const tab = (params.get('tab') as T) || defaultTab
  const q = params.get('q') ?? ''
  const page = Math.max(1, Number(params.get('page') ?? 1) || 1)
  const set = useCallback(
    (patch: Record<string, string | number | null>) => {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          for (const [k, v] of Object.entries(patch)) {
            if (v === null || v === '') next.delete(k)
            else next.set(k, String(v))
          }
          if (!('page' in patch)) next.delete('page')
          return next
        },
        { replace: true },
      )
    },
    [setParams],
  )
  return { tab, q, page, params, set }
}

/**
 * POST an admin action, toast the outcome and refresh the affected queries.
 * Errors are re-thrown so dialogs can show them inline.
 */
export function useAdminAction(invalidate: QueryKey[]) {
  const qc = useQueryClient()
  const toast = useToast()
  const m = useMutation({
    mutationFn: ({ path, body, method = 'POST' }: { path: string; body?: unknown; method?: RequestOptions['method']; success?: string }) =>
      api(path, { method, body }),
    onSuccess: (_d, vars) => {
      if (vars.success) toast(vars.success)
      invalidate.forEach((key) => qc.invalidateQueries({ queryKey: key }))
      qc.invalidateQueries({ queryKey: ['dashboard'] })
    },
  })
  return useCallback(
    (path: string, body?: unknown, success?: string, method?: RequestOptions['method']) => m.mutateAsync({ path, body, success, method }),
    [m],
  )
}
