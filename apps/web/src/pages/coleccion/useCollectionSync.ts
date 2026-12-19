/**
 * «Sincronizar», the fixed row's action on both views of Cartas (`frame.ts`): the same preview as always, of the game
 * when a ptcgpocket.gg link is stored (T-020: then the tracker is only compared) and of the tracker when not, asked
 * only when tapped, and then its page.
 *
 * - Until the status of the link is known the action is drawn and does nothing: a tap would have to guess.
 * - When the status could not be read, it never syncs with the tracker blind (a link may be stored): a tap asks for
 *   the status again, once, and syncs with what that answer says; if that fails too, a toast, and nothing is synced.
 *   A status read before, whose reload failed, still decides with what it said.
 * - A sync is one mutation under one key, so both views see it working: a tap on Sobres, then Colección while the
 *   preview is on its way, shows it working there too, and a tap there asks for nothing more.
 */
import { type QueryClient, useIsMutating, useMutation, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import { errorMessage } from '@/api/client'
import { type DotggStatus, dotggStatusQuery, previewFromGame, useDotggStatus } from '@/api/dotgg'
import { previewFromTracker } from '@/api/trackerSync'
import { usePageAction } from '@/app/pageAction'

/** The key of a sync of the collection on its way, wherever it was asked from. */
export const collectionSyncKey = ['collection-sync'] as const

/** Whether a status says the collection comes from the game: a link stored, even one that cannot be opened. */
const fromTheGame = (status: DotggStatus | undefined) => status?.configured === true || status?.unreadable === true

/** The status that decides with what to sync: the one read, or, when it could not be read, one asked for now. */
async function statusToDecide(client: QueryClient): Promise<DotggStatus> {
  const read = client.getQueryData(dotggStatusQuery.queryKey)
  if (read) return read
  try {
    // One request per tap: a tap that fails says so at once, and the next tap asks again.
    return await client.query({ ...dotggStatusQuery, staleTime: 0, retry: false })
  } catch (error) {
    // The app's messages are sentences of their own («Sin conexión con el servidor.»): the reason goes after ours.
    throw new Error(
      `No se sincronizó nada: no se pudo saber si hay un link de ptcgpocket.gg guardado. ${errorMessage(error)}`,
    )
  }
}

export function useCollectionSync(): { fromGame: boolean; unreadable: boolean } {
  const client = useQueryClient()
  const navigate = useNavigate()
  const status = useDotggStatus()
  const known = status.data !== undefined
  const fromGame = fromTheGame(status.data)
  const working = useIsMutating({ mutationKey: collectionSyncKey }) > 0
  const preview = useMutation({
    mutationKey: collectionSyncKey,
    mutationFn: async () =>
      fromTheGame(await statusToDecide(client)) ? previewFromGame(client) : previewFromTracker(client),
  })

  async function sync() {
    // The cache says whether a sync is on its way, not this render: two taps before the page draws the first, or a tap
    // on the other view, ask for one preview.
    if (client.isMutating({ mutationKey: collectionSyncKey }) > 0) return
    // The first status is still on its way: nothing to decide with yet (the action says it is not available).
    const state = client.getQueryState(dotggStatusQuery.queryKey)
    if (state?.data === undefined && state?.status !== 'error') return
    try {
      const { id } = await preview.mutateAsync()
      navigate(`/coleccion/importar/${id}`)
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }

  usePageAction({
    onSelect: sync,
    pending: working,
    // Until the status is known (and while it is asked for again) a tap would have to guess with what to sync.
    disabled: !known && !status.isError,
    // With what it syncs, once that is known; before, the route's name and its pending text, which say no source.
    ...(known
      ? {
          ariaLabel: fromGame ? 'Sincronizar la colección con el juego' : 'Sincronizar la colección con el tracker',
          pendingLabel: fromGame ? 'Consultando ptcgpocket.gg…' : 'Consultando el tracker…',
        }
      : {}),
  })

  return { fromGame, unreadable: status.data?.unreadable === true }
}
