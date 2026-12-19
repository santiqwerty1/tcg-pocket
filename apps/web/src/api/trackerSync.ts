import { type QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { request } from './client'
import { importAppliedSchema, importPreviewSchema } from './schemas'

export const trackerStatusKey = ['tracker-sync'] as const
const statusSchema = z.object({
  friendId: z.string(),
  enabled: z.boolean(),
  lastAppliedAt: z.string().nullable(),
  lastCheckedAt: z.string().nullable().default(null),
  lastAttemptAt: z.string().nullable(),
  result: z.enum(['preview', 'applied', 'unchanged', 'review', 'error']).nullable(),
  error: z.string().nullable(),
  previewId: z.string().nullable(),
})
export function useTrackerStatus() {
  return useQuery({
    queryKey: trackerStatusKey,
    queryFn: ({ signal }) => request('/api/collection/tracker-sync/status', { schema: statusSchema, signal }),
  })
}
/** Asks the tracker for a preview of the collection; however it ends, its status and the imports are read again. */
export async function previewFromTracker(client: QueryClient) {
  try {
    return await request('/api/collection/tracker-sync/preview', { method: 'POST', schema: importPreviewSchema })
  } finally {
    void client.invalidateQueries({ queryKey: trackerStatusKey })
    void client.invalidateQueries({ queryKey: ['collection', 'imports'] })
  }
}
export function useApplyTracker() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (id: string) =>
      request('/api/collection/tracker-sync/apply', { method: 'POST', body: { id }, schema: importAppliedSchema }),
    onSuccess: () => client.invalidateQueries(),
  })
}
