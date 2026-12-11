import { useState, type FormEvent } from 'react'
import { accountRequest, messageFor, type Workspace } from '../services/accounts'
import { LogoMark } from './Icons'

function Introduction() {
  return <aside className="auth-intro" aria-label="아이디어 허브 소개">
    <div className="account-brand"><LogoMark />Idea Hub</div>
    <div className="auth-pitch"><h2>생각은 적기만 하세요.<br />정리는 분류하기가 할게요.</h2>
      <p>팀 회의에서 나온 아이디어를 메모지처럼 붙이고, 버튼 한 번으로 비슷한 것끼리 모아 봐요.</p>
      <div className="auth-notes" aria-hidden="true"><i>메인 화면은 심플하게</i><i>검색 기능을 추가하자</i><i>적자마자 자동 저장</i></div>
    </div>
    <small>늙크크백악기라스트 · 소프트웨어 공학 팀 프로젝트</small>
  </aside>
}

export function PasswordField({ label = '비밀번호', name = 'password', current = false }: {label?: string; name?: string; current?: boolean}) {
  const [shown, setShown] = useState(false)
  return <div className="auth-field"><label htmlFor={'pw-' + name}>{label}</label><div className="pw-wrap">
    <input id={'pw-' + name} name={name} type={shown ? 'text' : 'password'} autoComplete={current ? 'current-password' : 'new-password'} required minLength={8} maxLength={128} />
    <button type="button" className="pw-eye" aria-label={label + (shown ? ' 숨기기' : ' 보기')} aria-pressed={shown} onClick={() => setShown(!shown)}>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></svg>
    </button></div></div>
}

export function AuthForm({ initialError, onLogin }: { initialError: string; onLogin: (workspace: Workspace) => void }) {
  const [mode, setMode] = useState<'login'|'signup'|'recover'>('login')
  const [error, setError] = useState(initialError)
  const [busy, setBusy] = useState(false)
  const [code, setCode] = useState('')
  const [pending, setPending] = useState<Workspace | null>(null)
  const [saved, setSaved] = useState(false)
  const [copied, setCopied] = useState(false)
  const signup = mode === 'signup', recover = mode === 'recover'
  function switchTo(next: typeof mode) { setMode(next); setError('') }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const data = new FormData(event.currentTarget)
    if (mode !== 'login' && data.get('password') !== data.get('confirm')) { setError('비밀번호가 서로 달라요.'); return }
    setBusy(true); setError('')
    try {
      const result = await accountRequest<Workspace & {recovery_code?: string}>('/auth/'+mode,'POST',{
        ...Object.fromEntries(data), remember: data.has('remember'),
      })
      if (result.recovery_code) { setCode(result.recovery_code); setSaved(false); setCopied(false); setPending(signup ? result : null) }
      else onLogin(result)
    } catch (failure) { setError(messageFor(failure)) } finally { setBusy(false) }
  }
  return <div className="account-screen"><Introduction /><main className="auth-main"><section className="account-panel">
    {code ? <><h1>복구 코드를 저장해 주세요</h1><p>비밀번호를 잊었을 때 계정을 되찾는 데 써요. 이 화면을 나가면 코드를 다시 볼 수 없어요.</p>
      <div className="recovery-output"><code>{code}</code><button className="button secondary" onClick={async () => {
        try { await navigator.clipboard.writeText(code); setCopied(true) } catch { setError('코드를 직접 선택해서 복사해 주세요.') }
      }}>{copied ? '복사됨' : '복사'}</button></div>
      <label className="check-row"><input type="checkbox" checked={saved} onChange={e=>setSaved(e.target.checked)}/>코드를 안전한 곳에 적어 뒀어요</label>
      {error && <p role="alert">{error}</p>}
      <button className="auth-submit" disabled={!saved} onClick={()=>{setCode(''); if(pending) onLogin(pending); else switchTo('login')}}>{pending ? '내 보드로' : '로그인으로'}</button>
    </> : <><header><h1>{signup ? '회원가입' : recover ? '비밀번호 다시 정하기' : '로그인'}</h1>
      <p>{signup ? '아이디어를 담을 나만의 보드를 만들어요.' : recover ? '가입할 때 저장한 복구 코드로 새 비밀번호를 정해요.' : '보드에서 하던 생각을 이어서 적어요.'}</p></header>
      <form key={mode} onSubmit={submit}>
        {error && <div role="alert">{error}</div>}
        {signup && <label>이름<input name="name" autoComplete="name" placeholder="보드에 보일 이름" required maxLength={40}/></label>}
        <label>이메일<input name="email" type="email" placeholder="name@example.com" autoComplete="username" required maxLength={254} /></label>
        {recover && <label>복구 코드<input name="code" required autoComplete="off" /></label>}
        <PasswordField label={recover ? '새 비밀번호' : '비밀번호'} current={mode === 'login'} />
        {mode !== 'login' && <><small>비밀번호는 8~128자로 입력해 주세요.</small><PasswordField label="비밀번호 확인" name="confirm" /></>}
        {signup && <small>분류하기를 누르면 보드 제목과 메모가 외부 AI로 전송될 수 있어요. 시연에는 공개 가능한 메모를 사용해 주세요.</small>}
        {mode === 'login' && <div className="auth-options"><label className="check-row"><input name="remember" type="checkbox" />로그인 상태 유지</label>
          <button type="button" className="account-switch" onClick={()=>switchTo('recover')}>비밀번호를 잊으셨나요?</button></div>}
        <button className="auth-submit" disabled={busy}>{signup ? '가입하기' : recover ? '비밀번호 다시 정하기' : '로그인'}</button>
      </form>
      <div className="auth-bottom">{signup ? '이미 계정이 있나요?' : recover ? '' : '아직 계정이 없나요?'} <button className="account-switch" disabled={busy} onClick={()=>switchTo(mode === 'login' ? 'signup' : 'login')}>{mode === 'login' ? '회원가입' : '로그인'}</button></div>
    </>}
  </section></main></div>
}
