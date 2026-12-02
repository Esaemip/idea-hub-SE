import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import AccountGate from './AccountGate'

vi.mock('../services/accounts', async importOriginal => ({
  ...await importOriginal<typeof import('../services/accounts')>(),
  apiBase: '/api',
}))

const workspace = { user: { id: 1, name: '테스트 팀원', email: 'sample@example.test' }, boards: [] }
afterEach(() => vi.restoreAllMocks())

it('keeps the home page signed out when an earlier session read completes late', async () => {
  let finish!: (response: Response) => void
  const pending = new Promise<Response>(resolve => { finish = resolve })
  const fetch = vi.spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(Response.json(workspace))
    .mockReturnValueOnce(pending)
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
  render(<AccountGate />)
  const logout = await screen.findByRole('button', { name: '로그아웃' })
  fireEvent(window, new Event('hashchange'))
  expect(fetch).toHaveBeenCalledTimes(2)
  await userEvent.click(logout)
  expect(await screen.findByRole('heading', { name: '로그인' })).toBeVisible()
  await act(async () => { finish(Response.json(workspace)); await pending })
  expect(screen.getByRole('heading', { name: '로그인' })).toBeVisible()
  expect(screen.queryByText(workspace.user.name)).toBeNull()
})
