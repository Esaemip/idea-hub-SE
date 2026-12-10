import { useRef, useState, type FormEvent, type ReactNode } from 'react'
import { accountRequest, messageFor, type BoardSummary, type Workspace } from '../services/accounts'
import { PasswordField } from './AuthForm'
import { BoardSearch } from './BoardSearch'
import { LogoMark, PlusIcon } from './Icons'

type ChangeBoard = { mode: 'create' } | { mode: 'rename' | 'delete'; board: BoardSummary }

export function Modal({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  return <dialog className="team-dialog" aria-label={title} ref={node => { dialog.current = node; if (node && !node.open) node.showModal() }}
    onCancel={event => { event.preventDefault(); onClose() }}>
    <h2>{title}</h2>{children}
  </dialog>
}

export function WorkspacePages({ workspace, settings, openBoard, refresh, logout }: {
  workspace: Workspace; settings: boolean; openBoard: (id: number) => void; refresh: () => Promise<void>; logout: () => Promise<void>
}) {
  const [query,setQuery] = useState('')
  const [change,setChange] = useState<ChangeBoard | null>(null)
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState('')
  const [action,setAction] = useState<'delete'|'recovery-code'|null>(null)
  const [notice,setNotice] = useState('')
  const [code,setCode] = useState('')
  const {user,boards} = workspace
  const items = boards.filter(board=>board.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
  function begin(change: ChangeBoard) { setChange(change); setError('') }
  async function save(event: FormEvent<HTMLFormElement>, task: (data: FormData)=>Promise<void>) {
    event.preventDefault()
    if(busy) return
    const form=event.currentTarget
    setBusy(true); setError(''); setNotice('')
    try { await task(new FormData(form)); form.reset() }
    catch(failure) { setError(messageFor(failure)) } finally { setBusy(false) }
  }
  function failure() { return error && <div role="alert">{error}</div> }
  return <div className="workspace-pages"><aside className="workspace-sidebar" aria-label="메뉴">
    <a href="/" className="account-brand brand-home" aria-label="Idea Hub 홈"><LogoMark/> Idea Hub</a>
    <button onClick={()=>begin({mode:'create'})}><PlusIcon/>새로운 메모 보드 만들기</button>
    <a href="#boards" aria-current={!settings ? 'page':undefined}>내 보드</a>
    <BoardSearch value={query} onChange={setQuery} />
    {settings && query.trim() && <div className="sidebar-results">{items.length ? items.map(board =>
      <button key={board.id} disabled={busy} onClick={()=>openBoard(board.id)}>{board.title}</button>
    ) : <span>일치하는 보드가 없어요.</span>}</div>}
    <a href="#account" aria-current={settings ? 'page':undefined}>계정 설정</a>
    <span className="profile-name">{user.name}</span>
    <button disabled={busy} onClick={()=>void logout().catch(f=>setError(messageFor(f)))}>로그아웃</button>
  </aside>
    <main className="workspace-main">{settings ? <>
      <h1>계정 설정</h1><p>이름, 비밀번호, 복구 코드를 관리해요.</p>
      {!change && !action && failure()}{notice && <p role="status">{notice}</p>}
      <section><h2>프로필</h2><form onSubmit={e=>save(e,async data=>{
        await accountRequest('/auth/profile','PATCH',{name:data.get('name')}); await refresh(); setNotice('이름을 저장했어요.')
      })}><label>이메일<input value={user.email} readOnly /></label>
      <label>이름<input key={user.name} name="name" defaultValue={user.name} maxLength={40} required /></label>
      <button className="button primary" disabled={busy}>이름 저장</button></form></section>
      <section><h2>비밀번호 바꾸기</h2><form onSubmit={e=>save(e,async data=>{
        if(data.get('password')!==data.get('confirm')) throw new Error('비밀번호가 서로 달라요.')
        await accountRequest('/auth/security/password','POST',Object.fromEntries(data)); setNotice('비밀번호를 바꿨어요.')
      })}><PasswordField name="current_password" current label="현재 비밀번호"/><PasswordField label="새 비밀번호"/><PasswordField name="confirm" label="새 비밀번호 확인"/>
      <button className="button primary" disabled={busy}>비밀번호 변경</button></form></section>
      <section><h2>복구 코드</h2><p>새 코드를 발급하면 이전 코드는 만료돼요.</p>
      {code && <div className="recovery-output"><code>{code}</code></div>}
      <button className="button secondary" onClick={()=>{setError('');setAction('recovery-code')}}>새로 만들기</button></section>
      <section><h2>회원 탈퇴</h2>
      <button className="button secondary danger" onClick={()=>{setError('');setAction('delete')}}>탈퇴하기</button></section>
    </> : <><div className="workspace-heading"><h1>내 보드 <small>{boards.length}개</small></h1>
      <button className="button primary" onClick={()=>begin({mode:'create'})}><PlusIcon/>새 보드</button></div>
      {!change && failure()}
      <div className="board-catalog">{items.map(board=><article key={board.id}>
        <button className="catalog-open" onClick={()=>openBoard(board.id)}><div className="board-cover" aria-hidden="true"><i/><i/><i/></div><strong>{board.title}</strong>
        <span>메모 {board.idea_count}개 · 주제 {board.group_count}개</span><small>{board.analyzed ? '분류함' : '분류 전'} · {new Date(board.updated_at).toLocaleDateString('ko-KR')}</small></button>
        <details className="catalog-menu" onClick={event=>{
          if (event.target instanceof HTMLButtonElement) event.currentTarget.open = false
        }}><summary aria-label={board.title+' 메뉴'}>···</summary>
          <button onClick={()=>begin({mode:'rename',board})}>이름 바꾸기</button><button onClick={()=>begin({mode:'delete',board})}>삭제</button></details>
      </article>)}</div>
      {!items.length && <p>{boards.length ? '검색 결과가 없어요.' : '아직 보드가 없어요.'}</p>}
    </>}</main>
    {change && <Modal title={change.mode==='create'?'새 보드 만들기':change.mode==='delete'?'보드를 지울까요?':'보드 이름 바꾸기'} onClose={()=>{if(!busy)setChange(null)}}>
      <form onSubmit={e=>save(e,async data=>{
        if(change.mode==='delete') await accountRequest('/boards/'+change.board.id,'DELETE')
        else {
          const title=String(data.get('title')??'').trim()
          if(!title) throw new Error('보드 이름을 입력해 주세요.')
          const board=await accountRequest<BoardSummary>(change.mode==='create'?'/boards':'/boards/'+change.board.id, change.mode==='create'?'POST':'PATCH',{title})
          await refresh(); setChange(null); if(change.mode==='create')openBoard(board.id); return
        }
        await refresh();setChange(null)
      })}>{change.mode==='delete'?<p>‘{change.board.title}’의 메모 {change.board.idea_count}개도 함께 삭제돼요. 이 작업은 되돌릴 수 없어요.</p>:
        <label>보드 이름<input name="title" autoFocus defaultValue={change.mode==='rename'?change.board.title:''} required maxLength={40}/></label>}
        {failure()}<div className="dialog-actions"><button className="button secondary" type="button" disabled={busy} onClick={()=>setChange(null)}>취소</button>
        <button className="button primary" disabled={busy}>{change.mode==='delete'?'삭제하기':change.mode==='create'?'만들기':'저장'}</button></div></form></Modal>}
    {action && <Modal title={action==='delete'?'정말 탈퇴할까요?':'복구 코드 새로 만들기'} onClose={()=>{if(!busy)setAction(null)}}>
      <p>{action==='delete'?'계정과 모든 보드 및 메모를 삭제합니다. 되돌릴 수 없어요.':'기존 복구 코드는 만료됩니다.'}</p>
      <form onSubmit={e=>save(e,async data=>{
        const reply=await accountRequest<{recovery_code?:string}>('/auth/security/'+action,'POST',{current_password:data.get('verify_password')})
        if(reply.recovery_code)setCode(reply.recovery_code)
        setAction(null)
        if(action==='delete')await logout()
      })}><PasswordField name="verify_password" label="비밀번호 확인" current/>
      {failure()}<div className="dialog-actions"><button className="button secondary" type="button" disabled={busy} onClick={()=>setAction(null)}>취소</button>
      <button className="button primary" disabled={busy}>{action==='delete'?'탈퇴하기':'새로 만들기'}</button></div></form></Modal>}
  </div>
}
