// «Sincronizar», the fixed row's action on both views of Cartas (`useCollectionSync`): with what it syncs, what it does
// while the status of the ptcgpocket.gg link is unknown or cannot be read, and one sync shared by the two views.
import { QueryClient } from '@tanstack/react-query'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import summary from '@/api/__fixtures__/collection-summary.json'
import fixture from '@/api/__fixtures__/import-preview.json'
import { createQueryClient } from '@/api/queryClient'
import { Providers } from '@/app/Providers'
import { routes } from '@/app/routes'
import { fakeApi } from '@/test/fakeApi'

afterEach(() => vi.unstubAllGlobals())

// The toast captures the pointer, which jsdom lacks.
beforeAll(() => {
  Element.prototype.setPointerCapture ??= () => undefined
  Element.prototype.releasePointerCapture ??= () => undefined
  Element.prototype.hasPointerCapture ??= () => false
})

const STATUS = '/api/collection/dotgg/status'
const GAME = '/api/collection/dotgg/preview'
const TRACKER = '/api/collection/tracker-sync/preview'

const noLink = {
  configured: false,
  link: null,
  unreadable: false,
  enabled: false,
  lastAppliedAt: null,
  lastCheckedAt: null,
  lastAttemptAt: null,
  result: null,
  error: null,
  previewId: null,
}
const withLink = { ...noLink, configured: true, link: '…/exportcollection?…token=••••abcd' }
const gamePreview = { ...fixture, id: '41', source: 'dotgg', fileName: 'ptcgpocket.gg (juego)' }
const trackerPreview = { ...fixture, id: '42', source: 'tracker', fileName: 'Tracker 5080397634069511' }
// The API's messages are whole sentences, as the toast that quotes one shows.
const down = () =>
  new Response(JSON.stringify({ error: { code: 'offline', message: 'La API no responde.' } }), { status: 503 })

/** The two views and, for each, the other one. */
const VIEWS = [
  ['/coleccion', 'Sobres'],
  ['/sobres', 'Colección'],
] as const
/** With a link stored the collection comes from the game; without one, from the tracker. */
const SOURCES = [
  ['a link stored', withLink, GAME, 'juego', gamePreview.id],
  ['no link', noLink, TRACKER, 'tracker', trackerPreview.id],
] as const

/** Answers that wait until the test lets them go. */
function hold() {
  let release = () => {}
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  return { held, release }
}

function setup(
  path: string,
  answers: Record<string, unknown>,
  held: Partial<Record<string, Promise<void>>> = {},
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
) {
  const { fetchMock } = fakeApi({
    'GET /api/collection/summary': summary,
    [`POST ${GAME}`]: gamePreview,
    [`POST ${TRACKER}`]: trackerPreview,
    [`GET /api/collection/imports/${gamePreview.id}`]: gamePreview,
    [`GET /api/collection/imports/${trackerPreview.id}`]: trackerPreview,
    ...answers,
  })
  // Every request as it is asked, before an answer that waits.
  const asked: { method: string; path: string }[] = []
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const { pathname } = new URL(String(input), 'http://app')
    asked.push({ method: (init?.method ?? 'GET').toUpperCase(), path: pathname })
    const wait = held[pathname]
    if (wait) await wait
    return fetchMock(input, init)
  })
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  // Every place the app went to, in order.
  const visited: string[] = []
  router.subscribe((state) => {
    if (visited.at(-1) !== state.location.pathname) visited.push(state.location.pathname)
  })
  render(
    <Providers queryClient={client}>
      <RouterProvider router={router} />
    </Providers>,
  )
  const count = (method: string, path: string) =>
    asked.filter((call) => call.method === method && call.path === path).length
  return { asked, client, router, count, visited }
}

/** The status is read again after a preview of the game, as it always was (`previewFromGame`); not after the tracker's. */
const readsAfter = (endpoint: string) => (endpoint === GAME ? 1 : 0)

const row = () => document.querySelector('[data-slot="fixed-row"]') as HTMLElement
const action = () => row().querySelector<HTMLElement>('[data-slot="row-action"]') as HTMLElement
const spoken = () => within(row()).getByRole('status')
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 30)))

describe.each(VIEWS)('«Sincronizar» on %s', (path, other) => {
  it.each(SOURCES)(
    'with %s it syncs with what the status says, only when tapped, and opens the preview',
    async (_, status, endpoint, said, id) => {
      const { count, router } = setup(path, { [`GET ${STATUS}`]: status })
      const user = userEvent.setup()
      const sync = await within(row()).findByRole('button', { name: `Sincronizar la colección con el ${said}` })
      expect(sync).toHaveTextContent(/^Sincronizar$/)
      expect(sync).not.toHaveAttribute('aria-disabled')
      await settle()
      expect(count('POST', GAME) + count('POST', TRACKER)).toBe(0)
      await user.click(sync)
      await waitFor(() => expect(router.state.location.pathname).toBe(`/coleccion/importar/${id}`))
      expect(count('POST', endpoint)).toBe(1)
      expect(count('POST', endpoint === GAME ? TRACKER : GAME)).toBe(0)
      // The status was read by the page, and not again for the tap.
      await settle()
      expect(count('GET', STATUS)).toBe(1 + readsAfter(endpoint))
    },
  )

  it('while the status of the link is on its way the action is drawn, dimmed, and a tap does nothing', async () => {
    const status = hold()
    const { count } = setup(path, { [`GET ${STATUS}`]: withLink }, { [STATUS]: status.held })
    const sync = await within(row()).findByRole('button', { name: 'Sincronizar la colección' })
    expect(sync).toHaveTextContent(/^Sincronizar$/)
    expect(sync).toHaveAttribute('aria-disabled', 'true')
    expect(sync).toHaveClass('opacity-50')
    expect(sync).not.toHaveAttribute('aria-busy')
    // A tap reaches it (`aria-disabled`, not `disabled`) and asks for nothing: it would have to guess.
    act(() => sync.click())
    await settle()
    expect(count('POST', GAME) + count('POST', TRACKER)).toBe(0)
    expect(spoken()).toHaveTextContent('')
    status.release()
    // Known: with the link stored, the game.
    await waitFor(() => expect(sync).toHaveAccessibleName('Sincronizar la colección con el juego'))
    expect(sync).not.toHaveAttribute('aria-disabled')
    expect(sync).not.toHaveClass('opacity-50')
    expect(count('GET', STATUS)).toBe(1)
  })

  it.each(SOURCES)(
    'when the status could not be read, a tap asks for it again, once, and with %s syncs with that',
    async (_, status, endpoint, _said, id) => {
      let answers = 0
      const { count, router } = setup(path, {
        [`GET ${STATUS}`]: () => {
          answers += 1
          return answers === 1 ? down() : status
        },
      })
      const user = userEvent.setup()
      // Never the tracker blind: the name says no source, and the action can be tapped.
      const sync = await within(row()).findByRole('button', { name: 'Sincronizar la colección' })
      await waitFor(() => expect(sync).not.toHaveAttribute('aria-disabled'))
      expect(sync).not.toHaveClass('opacity-50')
      // Nothing is asked again by itself.
      await settle()
      expect(count('GET', STATUS)).toBe(1)
      await user.click(sync)
      await waitFor(() => expect(router.state.location.pathname).toBe(`/coleccion/importar/${id}`))
      expect(count('POST', endpoint)).toBe(1)
      expect(count('POST', endpoint === GAME ? TRACKER : GAME)).toBe(0)
      // Asked again once, for the tap (and, after the game's preview, read again as always).
      await settle()
      expect(count('GET', STATUS)).toBe(2 + readsAfter(endpoint))
    },
  )

  it('when the status cannot be read again either, a toast, nothing synced, and the next tap asks once more', async () => {
    const { count, router } = setup(path, { [`GET ${STATUS}`]: down })
    const user = userEvent.setup()
    const sync = await within(row()).findByRole('button', { name: 'Sincronizar la colección' })
    await waitFor(() => expect(sync).not.toHaveAttribute('aria-disabled'))
    await user.click(sync)
    expect(
      await screen.findByText(
        'No se sincronizó nada: no se pudo saber si hay un link de ptcgpocket.gg guardado. La API no responde.',
      ),
    ).toBeInTheDocument()
    expect(count('GET', STATUS)).toBe(2)
    expect(count('POST', GAME) + count('POST', TRACKER)).toBe(0)
    expect(router.state.location.pathname).toBe(path)
    await waitFor(() => expect(sync).not.toHaveAttribute('aria-busy'))
    expect(sync).not.toHaveAttribute('aria-disabled')
    expect(sync).toHaveAccessibleName('Sincronizar la colección')
    await user.click(sync)
    await waitFor(() => expect(count('GET', STATUS)).toBe(3))
    await settle()
    expect(count('POST', GAME) + count('POST', TRACKER)).toBe(0)
  })

  it('a status read before, whose reload failed, still decides with what it said', async () => {
    let answers = 0
    const { client, count, router } = setup(path, {
      [`GET ${STATUS}`]: () => {
        answers += 1
        return answers === 1 ? withLink : down()
      },
    })
    const user = userEvent.setup()
    const sync = await within(row()).findByRole('button', { name: 'Sincronizar la colección con el juego' })
    await act(() => client.invalidateQueries({ queryKey: ['dotgg-sync'] }))
    await waitFor(() => expect(client.getQueryState(['dotgg-sync'])?.status).toBe('error'))
    expect(count('GET', STATUS)).toBe(2)
    expect(sync).toHaveAccessibleName('Sincronizar la colección con el juego')
    expect(sync).not.toHaveAttribute('aria-disabled')
    await user.click(sync)
    await waitFor(() => expect(router.state.location.pathname).toBe(`/coleccion/importar/${gamePreview.id}`))
    expect(count('POST', GAME)).toBe(1)
    expect(count('POST', TRACKER)).toBe(0)
    // Not asked again for the tap: only the reload after the preview of the game.
    await settle()
    expect(count('GET', STATUS)).toBe(2 + readsAfter(GAME))
  })

  it.each(SOURCES)(
    'with %s, two taps before the page draws the first ask for one preview',
    async (_, status, endpoint, said) => {
      const preview = hold()
      const { count } = setup(path, { [`GET ${STATUS}`]: status }, { [endpoint]: preview.held })
      const sync = await within(row()).findByRole('button', { name: `Sincronizar la colección con el ${said}` })
      // Both inside one act: React draws nothing between them, so the second tap meets the button as it was.
      act(() => {
        sync.click()
        sync.click()
      })
      await waitFor(() => expect(sync).toHaveAttribute('aria-busy', 'true'))
      await settle()
      expect(count('POST', endpoint)).toBe(1)
      preview.release()
      await waitFor(() => expect(count('GET', `/api/collection/imports/${endpoint === GAME ? '41' : '42'}`)).toBe(1))
    },
  )

  it.each(SOURCES)(
    `with %s, a sync asked here works on «${other}» too, which asks for nothing more`,
    async (_, status, endpoint, said, id) => {
      const preview = hold()
      const { count, router, visited } = setup(path, { [`GET ${STATUS}`]: status }, { [endpoint]: preview.held })
      const user = userEvent.setup()
      const sync = await within(row()).findByRole('button', { name: `Sincronizar la colección con el ${said}` })
      await user.click(sync)
      await waitFor(() => expect(sync).toHaveAttribute('aria-busy', 'true'))
      // To the other view while the preview is on its way: another page, the same sync.
      await user.click(within(row()).getByRole('tab', { name: other }))
      await waitFor(() => expect(router.state.location.pathname).toBe(path === '/sobres' ? '/coleccion' : '/sobres'))
      await waitFor(() => expect(action()).toHaveAttribute('aria-busy', 'true'))
      expect(action()).toHaveAccessibleName(`Sincronizar la colección con el ${said}`)
      expect(action()).toHaveAttribute('aria-disabled', 'true')
      expect(spoken()).toHaveTextContent(said === 'juego' ? 'Consultando ptcgpocket.gg…' : 'Consultando el tracker…')
      act(() => action().click())
      await user.click(action())
      await settle()
      expect(count('POST', endpoint)).toBe(1)
      // When it comes, its page opens, once.
      preview.release()
      await waitFor(() => expect(router.state.location.pathname).toBe(`/coleccion/importar/${id}`))
      await settle()
      expect(count('POST', endpoint)).toBe(1)
      expect(count('POST', endpoint === GAME ? TRACKER : GAME)).toBe(0)
      expect(visited).toEqual([path, path === '/sobres' ? '/coleccion' : '/sobres', `/coleccion/importar/${id}`])
    },
  )
})

describe('what each view asks for', () => {
  it('with the app’s own client, which retries a 5xx once, a tap still asks for the status once', async () => {
    const { count } = setup('/coleccion', { [`GET ${STATUS}`]: down }, {}, createQueryClient())
    const user = userEvent.setup()
    const sync = await within(row()).findByRole('button', { name: 'Sincronizar la colección' })
    // The page's own read and its one retry.
    await waitFor(() => expect(sync).not.toHaveAttribute('aria-disabled'), { timeout: 4000 })
    expect(count('GET', STATUS)).toBe(2)
    await user.click(sync)
    expect(
      await screen.findByText(
        'No se sincronizó nada: no se pudo saber si hay un link de ptcgpocket.gg guardado. La API no responde.',
      ),
    ).toBeInTheDocument()
    await settle()
    expect(count('GET', STATUS)).toBe(3)
    expect(count('POST', GAME) + count('POST', TRACKER)).toBe(0)
  })

  it('Sobres reads the status of the link once, for its action, and asks for no preview by itself', async () => {
    const { asked, count } = setup('/sobres', { [`GET ${STATUS}`]: noLink })
    await within(row()).findByRole('button', { name: 'Sincronizar la colección con el tracker' })
    await settle()
    expect(count('GET', STATUS)).toBe(1)
    expect(asked.filter((call) => call.method !== 'GET')).toEqual([])
  })
})
