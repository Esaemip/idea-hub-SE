import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { AuthForm } from './AuthForm'

afterEach(() => vi.restoreAllMocks())

it('preserves signup inputs on a missing endpoint and continues through recovery on retry', async () => {
  const fetchMock = vi.spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(Response.json({ detail: 'Not Found' }, { status: 404 }))
    .mockResolvedValueOnce(Response.json({ user: {id: 1}, boards: [], recovery_code: 'test-only-code' }, {status:201}))
  const login = vi.fn()
  const user = userEvent.setup()
  render(<AuthForm initialError="" onLogin={login} />)
  await user.click(screen.getByRole('button',{name:'회원가입'}))
  await user.type(screen.getByLabelText('이름'),'수업 팀')
  await user.type(screen.getByLabelText('이메일'),'sample@example.test')
  await user.type(screen.getByLabelText('비밀번호',{exact:true}),'example-password')
  await user.type(screen.getByLabelText('비밀번호 확인',{exact:true}),'example-password')
  await user.click(screen.getByRole('button',{name:'가입하기'}))
  expect(await screen.findByRole('alert')).toHaveTextContent('계정 서버에 연결하지 못했어요')
  expect(screen.getByLabelText('이메일')).toHaveValue('sample@example.test')
  await user.click(screen.getByRole('button',{name:'가입하기'}))
  expect(fetchMock).toHaveBeenCalledTimes(2)
  const next = await screen.findByRole('button',{name:'내 보드로'})
  expect(next).toBeDisabled()
  await user.click(screen.getByRole('checkbox'))
  await user.click(next)
  expect(login).toHaveBeenCalledOnce()
})
