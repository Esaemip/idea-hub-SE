import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { BoardCanvas, type BoardCanvasHandle } from './components/BoardCanvas'
import { BoardTopBar, type BoardView } from './components/BoardTopBar'
import { BulkInputDialog } from './components/BulkInputDialog'
import { AlertIcon, CloseIcon, MissingIcon, OfflineIcon, SearchIcon, SparkIcon } from './components/Icons'
import { Sidebar } from './components/Sidebar'
import { ToolPanel, type CanvasTool } from './components/ToolPanel'
import { Modal } from './components/WorkspacePages'
import { accountRequest, messageFor } from './services/accounts'
import { DEFAULT_ZOOM_INDEX, ZOOM_STEPS, movePositionsToServerIds, positionKey, type SavedPosition } from './domain/layout'
import { initialBoard, scope as defaultScope, useIdeaBoard, type BoardLoadState } from './hooks/useIdeaBoard'
import { loadPositions, savePositions } from './services/positions'
import { createId } from './domain/board'
import { loadSelectedBoard, readSavedBoard, recentBoards, saveBoard, selectBoard } from './services/storage'
import type { Board, Idea } from './types'
import type { AnalysisStage } from './services/api'

const hintFor = (view: BoardView, tool: CanvasTool) => {
  if (tool === 'hand') return '드래그해서 보드를 움직여요 · 다른 도구를 고르면 꺼져요'
  if (tool === 'mark') return '즐겨찾기에 추가할 메모를 누르세요 · 다시 누르면 해제'
  return view === 'cards'
    ? '빈 곳을 끌어 보드 이동 · 메모지를 끌어 위치 변경'
    : '메모를 누르면 다른 주제로 옮길 수 있어요 · 주제 이름을 누르면 접고 펼쳐요'
}

const analysisStageLabel = (stage: AnalysisStage | null) => {
  if (stage === 'gemini') return 'Gemini로 아이디어를 분석 중이에요'
  if (stage === 'groq') return 'Gemini 분석을 마치고 Groq로 전환 중이에요'
  if (stage === 'local') return '외부 API 대신 로컬 분석으로 전환 중이에요'
  if (stage === 'saving') return '분류 결과를 안전하게 저장 중이에요'
  return '분석을 준비하고 있어요'
}

interface AccountBoards {
  scope?: string
  profileName?: string
  initialId?: number
  ownedBoards?: Board[]
  onLogout?: () => void
}

export default function App({ scope = defaultScope, ownedBoards, initialId, profileName, onLogout }: AccountBoards) {
  const [catalog, setCatalog] = useState(ownedBoards)
  const [selected, setSelected] = useState(() => {
    if (!catalog?.length) return initialBoard()
    const requested = catalog.find(board => board.serverId === initialId)
    if (requested) return readSavedBoard(requested.id, scope) ?? requested
    const saved = loadSelectedBoard(scope, catalog[0].serverId)
    return catalog.some(board => board.id === saved.id) ? saved : catalog[0]
  })
  const activate = (next: Board) => {
    setCatalog(list => list ? [...list.filter(board => board.id !== next.id), next] : list)
    if (ownedBoards && next.serverId) history.replaceState(null, '', '#board/' + next.serverId)
    setSelected(next)
  }
  return <BoardScreen key={selected.id} selected={selected} onSelect={activate} scope={scope} ownedBoards={catalog} profileName={profileName} onLogout={onLogout} />
}

function BoardScreen({ selected, onSelect, scope, ownedBoards, profileName, onLogout }: AccountBoards & { selected: Board; scope: string; onSelect: (board: Board) => void }) {
  const controller = useIdeaBoard(selected, scope)
  const [previousBoards] = useState(() => (ownedBoards ?? recentBoards(scope)).filter(item => item.id !== selected.id))
  const [navigationError, setNavigationError] = useState('')

  const activate = (next: Board) => {
    saveBoard(controller.board, scope)
    selectBoard(next, scope)
    onSelect(next)
  }

  const createBoard = async (title: string) => {
    const next = controller.client
      ? await controller.client.createBoard(title)
      : { id: createId('board'), title, ideas: [], groups: [], updatedAt: new Date().toISOString() }
    // A successful server creation must stay accessible even if the browser cache is full.
    if (next.serverId !== undefined) {
      try { activate(next) } catch { onSelect(next) }
    } else {
      activate(next)
    }
  }

  const switchBoard = (id: string) => {
    try {
      const next = readSavedBoard(id, scope) ?? ownedBoards?.find(item => item.id === id)
      if (!next) throw new Error()
      activate(next)
    } catch {
      setNavigationError('보드를 열지 못했어요. 브라우저 저장 공간을 확인해 주세요.')
    }
  }
  const { board, analyzing, analysisStage, analysisNotice, dismissAnalysisNotice, remoteEnabled, syncState, syncMessage, addIdeas, analyzeBoard, openBoard, reloadRemote } = controller
  // Phone-width screens: the menu and tool panel would cover the canvas, so they start folded and zoomed out.
  const [narrow] = useState(() => typeof window !== 'undefined' && window.innerWidth <= 760)
  const [loadState, setLoadState] = useState<BoardLoadState>(remoteEnabled ? 'loading' : 'ready')
  const [view, setView] = useState<BoardView>('cards')
  const [tool, setTool] = useState<CanvasTool>('select')
  const [zoomIndex, setZoomIndex] = useState(narrow ? 0 : DEFAULT_ZOOM_INDEX)
  const stepZoom = useCallback((direction: number) => {
    setZoomIndex(index => Math.max(0, Math.min(ZOOM_STEPS.length - 1, index + direction)))
  }, [])
  const [sidebarOpen, setSidebarOpen] = useState(!narrow)
  const [toolsOpen, setToolsOpen] = useState(!narrow)
  const canvasRef = useRef<BoardCanvasHandle>(null)
  useEffect(() => {
    if (!analysisNotice || analyzing) return
    const timer = window.setTimeout(dismissAnalysisNotice, 5000)
    return () => window.clearTimeout(timer)
  }, [analysisNotice, analyzing, dismissAnalysisNotice])
  const [searchOpen, setSearchOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [bulkOpen, setBulkOpen] = useState(false)
  const [deletion, setDeletion] = useState<{ type: 'board' | 'memos' | 'all' } | { type: 'group'; id: string; name: string } | null>(null)
  const [markedIds, setMarkedIds] = useState<Set<string>>(new Set())
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const [analysisFailed, setAnalysisFailed] = useState(false)
  const [dismissedError, setDismissedError] = useState<string | null>(null)
  const boardKey = board.serverId !== undefined ? `server-${board.serverId}` : board.id
  const [positions, setPositions] = useState<Record<string, SavedPosition>>(() => loadPositions(boardKey))


  // Open the server board as soon as the screen loads.
  useEffect(() => { if (remoteEnabled) void openBoard().then(setLoadState) }, [openBoard, remoteEnabled])
  const retryOpen = () => { setLoadState('loading'); void openBoard().then(setLoadState) }

  // A new memo gets its spot before the server assigns an id. As soon as the id is known,
  // re-key the spot so it survives analysis/reload (both replace local ids with server ids).
  const migratedPositions = movePositionsToServerIds(positions, board.ideas)
  if (migratedPositions !== positions) setPositions(migratedPositions)
  const storedPositions = migratedPositions
  useEffect(() => { savePositions(boardKey, storedPositions) }, [boardKey, storedPositions])

  const classified = board.groups.some((group) => !group.nameIsManual) || board.ideas.some((idea) => idea.groupId !== null)
  const deferredQuery = useDeferredValue(query.trim().toLocaleLowerCase('ko-KR'))
  const hits = useMemo(() => {
    if (!searchOpen || !deferredQuery) return null
    const matches = (text: string) => text.toLocaleLowerCase('ko-KR').includes(deferredQuery)
    const groups = new Set(board.groups.filter(group => matches(group.name)).map(group => group.id))
    const ideas = new Set(board.ideas.filter(idea =>
      matches(idea.text) || (idea.groupId !== null && groups.has(idea.groupId))
    ).map(idea => idea.id))
    return { groups, ideas }
  }, [board.groups, board.ideas, deferredQuery, searchOpen])

  const [lastQuickId, setLastQuickId] = useState<string | null>(null)
  const createQuickMemo = useCallback((text: string) => {
    void addIdeas([text], (created) => {
      const idea = created[0]
      if (idea) setLastQuickId(idea.id)
    })
  }, [addIdeas])

  const clearMemoPositions = (ideas: Idea[]) => {
    setPositions((current) => {
      const next = { ...current }
      for (const idea of ideas) {
        delete next[positionKey(idea)]
        delete next[idea.id]
      }
      return next
    })
  }
  const deleteIdea = useCallback(async (idea: Idea) => {
    if (await controller.deleteIdea(idea)) clearMemoPositions([idea])
  }, [controller])

  const submitDeletion = async () => {
    if (!deletion || deleting || analyzing) return
    setDeleting(true)
    setDeleteError('')
    try {
      if (deletion.type === 'board') {
        await accountRequest(`/boards/${board.serverId}`, 'DELETE')
        location.hash = 'boards'
      } else if (deletion.type === 'group') {
        if (!await controller.deleteGroup(deletion.id)) throw new Error('그룹을 삭제하지 못했어요. 다시 시도해 주세요.')
      } else {
        const all = deletion.type === 'all'
        const targets = all ? board.ideas : board.ideas.filter(idea => markedIds.has(idea.id))
        if (!targets.length) return
        if (!await controller.deleteIdeas(targets, all)) throw new Error('메모를 삭제하지 못했어요. 다시 시도해 주세요.')
        clearMemoPositions(targets)
      }
      setDeletion(null)
    } catch (error) {
      setDeleteError(messageFor(error))
    } finally {
      setDeleting(false)
    }
  }

  const analyze = useCallback(async () => {
    setAnalysisFailed(false)
    setTool('select')
    if (await analyzeBoard()) setView('groups')
    else setAnalysisFailed(true)
  }, [analyzeBoard])

  // Saving is not a blocker: analyzeBoard waits for memos that are still being created.
  const canAnalyze = remoteEnabled && loadState === 'ready' && !analyzing && board.ideas.length > 0
  const analyzeTitle = !remoteEnabled ? '서버 연결 후 사용할 수 있어요.'
    : board.ideas.length === 0 ? '메모를 먼저 적어 주세요.'
      : '분류하면 보드 제목과 메모가 외부 AI로 전송될 수 있어요.'
  const toggleSearch = () => { setSearchOpen((value) => !value); setQuery('') }
  const showSaveError = syncState === 'error' && !analysisFailed && dismissedError !== syncMessage && loadState === 'ready'
  const noHit = hits !== null && hits.ideas.size === 0 && hits.groups.size === 0

  return (
    <div className="board-shell">
      {sidebarOpen ? (
        <Sidebar
          profileName={profileName}
          onLogout={onLogout}
          previousBoards={previousBoards}
          onCreate={createBoard}
          onSwitch={switchBoard}
          navigationError={navigationError}
          boardTitle={board.title}
          ideaCount={board.ideas.length}
          syncing={syncState === 'syncing'}
          pendingMessage={syncState === 'syncing' && loadState === 'ready' && !analyzing ? syncMessage : null}
          locked={analyzing}
          onHide={() => setSidebarOpen(false)}
          favorites={board.ideas.filter(idea => idea.favorite)}
          onOpenFavorite={id => {
            setView('cards')
            setTool('select')
            canvasRef.current?.revealFavorite(id)
          }}
          onOpenBulk={() => setBulkOpen(true)}
          onManageMemos={() => { setMarkedIds(new Set()); setDeleteError(''); setDeletion({ type: 'memos' }) }}
          onDeleteBoard={ownedBoards && board.serverId !== undefined && loadState === 'ready'
            ? () => { setDeleteError(''); setDeletion({ type: 'board' }) } : undefined}
        />
      ) : null}
      <main className="board-area" aria-label={`${board.title} 보드`}>
        {loadState === 'ready' ? (
          <BoardCanvas ref={canvasRef}
            draftKey={scope + "/" + boardKey}
            view={view}
            ideas={board.ideas}
            groups={board.groups}
            classified={classified}
            savedPositions={storedPositions}
            zoom={ZOOM_STEPS[zoomIndex]}
            onZoomStep={stepZoom}
            topOffset={narrow ? 124 : 72}
            tool={tool}
            hits={hits?.ideas ?? null}
            groupHits={hits?.groups ?? null}
            locked={analyzing}
            lastQuickId={lastQuickId}
            onCreate={createQuickMemo}
            onPlace={changes => setPositions(current => ({ ...current, ...changes }))}
            onUpdate={controller.updateIdea}
            onDelete={deleteIdea}
            onDeleteGroup={(id, name) => { setDeleteError(''); setDeletion({ type: 'group', id, name }) }}
            onFavorite={controller.toggleFavorite}
            onMove={controller.moveIdea}
            onRenameGroup={controller.renameGroup}
            onAddGroup={controller.addGroup}
          />
        ) : null}

        <BoardTopBar
          boardTitle={board.title}
          view={view}
          sidebarOpen={sidebarOpen}
          classified={classified}
          analyzing={analyzing}
          canAnalyze={canAnalyze}
          analyzeTitle={analyzeTitle}
          searchOpen={searchOpen}
          query={query}
          hitCount={hits?.ideas.size ?? null}
          groupHitCount={hits?.groups.size ?? 0}
          zoomLabel={`${Math.round(ZOOM_STEPS[zoomIndex] * 100)}%`}
          canZoomIn={zoomIndex < ZOOM_STEPS.length - 1}
          canZoomOut={zoomIndex > 0}
          onShowSidebar={() => setSidebarOpen(true)}
          onViewChange={setView}
          onAnalyze={() => { void analyze() }}
          onToggleSearch={toggleSearch}
          onQueryChange={setQuery}
          onZoomIn={() => stepZoom(1)}
          onZoomOut={() => stepZoom(-1)}
          onZoomReset={() => setZoomIndex(DEFAULT_ZOOM_INDEX)}
        />
        {loadState === 'ready' ? <ToolPanel open={toolsOpen} tool={tool} onToggle={() => setToolsOpen((value) => !value)} onPick={setTool} /> : null}

        {analyzing ? <div className="busy-pill" role="status" aria-live="polite"><span className="spinner" aria-hidden="true" />{analysisStageLabel(analysisStage)}</div> : null}

        {analysisFailed && !analyzing ? (
          <div className="notice-banner danger" role="alert">
            <AlertIcon />
            <span><strong>분류하지 못했어요</strong><span>{syncMessage}</span></span>
            <button className="button primary compact" type="button" disabled={!canAnalyze} onClick={() => { void analyze() }}>다시 시도</button>
            <button className="icon-button plain" type="button" aria-label="알림 닫기" onClick={() => setAnalysisFailed(false)}><CloseIcon /></button>
          </div>
        ) : null}

        {analysisNotice && !analyzing && !analysisFailed ? (
          <div className="notice-banner info" role="status">
            <SparkIcon />
            <span><strong>분류 결과</strong><span>{analysisNotice}</span></span>
            <button className="icon-button plain" type="button" aria-label="안내 닫기" onClick={dismissAnalysisNotice}><CloseIcon /></button>
          </div>
        ) : null}

        {noHit && !analyzing ? (
          <div className="no-hit" role="status">
            <span className="round-icon"><SearchIcon size={20} /></span>
            <strong>‘{query.trim()}’ 검색 결과가 없어요</strong>
            <span>다른 낱말로 찾아보세요. 분류한 뒤에는 주제별 줄에서 살펴볼 수도 있어요.</span>
            <button className="button secondary compact" type="button" onClick={() => setQuery('')}>찾기 지우기</button>
          </div>
        ) : null}

        {loadState === 'loading' ? (
          <div className="board-loading" role="status" aria-busy="true">
            <span className="loading-label"><span className="spinner dark" aria-hidden="true" />보드를 불러오는 중이에요</span>
            <div className="skeleton-grid" aria-hidden="true">{Array.from({ length: 10 }, (_, index) => <span key={index} style={{ opacity: 1 - index * 0.07 }} />)}</div>
          </div>
        ) : null}

        {loadState === 'offline' || loadState === 'notfound' ? (
          <div className="board-error-card" role="alert">
            <span className={`round-icon large ${loadState === 'offline' ? 'danger' : ''}`}>{loadState === 'offline' ? <OfflineIcon /> : <MissingIcon />}</span>
            <h2>{loadState === 'offline' ? '보드를 불러오지 못했어요' : '이 보드를 찾을 수 없어요'}</h2>
            <p>{loadState === 'offline'
              ? '서버에 연결할 수 없어요. 인터넷 연결과 백엔드 실행 상태를 확인한 뒤 다시 시도해 주세요. 이미 저장된 메모는 사라지지 않아요.'
              : '보드가 지워졌거나 보드 번호(VITE_BOARD_ID)가 잘못됐어요.'}</p>
            {loadState === 'offline' ? <button className="button primary" type="button" onClick={retryOpen}>다시 시도</button> : null}
          </div>
        ) : null}

        {showSaveError ? (
          <div className="save-error" role="alert">
            <span>{syncMessage}</span>
            {remoteEnabled ? <button type="button" className="button light compact" onClick={() => { void reloadRemote() }}>보드 다시 불러오기</button> : null}
            <button className="icon-button plain inverse" type="button" aria-label="알림 닫기" onClick={() => setDismissedError(syncMessage)}><CloseIcon /></button>
          </div>
        ) : null}

        {loadState === 'ready' && view === 'groups' ? <div className="hint-bar">{hintFor(view, tool)}</div> : null}
      </main>
      <BulkInputDialog open={bulkOpen} existing={board.ideas} onClose={() => setBulkOpen(false)} onAdd={addIdeas} />
      {deletion && <Modal title={deletion.type === 'board' ? '보드를 삭제할까요?' : deletion.type === 'group' ? '그룹을 삭제할까요?' : deletion.type === 'all' ? '메모를 모두 삭제할까요?' : '삭제할 메모 선택'} onClose={() => { if (!deleting) setDeletion(null) }}>
        {deletion.type === 'board' && <p>‘{board.title}’의 그룹과 메모 {board.ideas.length}개를 모두 삭제합니다.</p>}
        {deletion.type === 'group' && <p>‘{deletion.name}’의 메모는 미분류로 이동하고 다음 분류에 포함돼요.</p>}
        {deletion.type === 'all' && <p>이 보드의 메모 {board.ideas.length}개를 모두 삭제합니다. 그룹은 유지돼요.</p>}
        {deletion.type === 'memos' && <div className="memo-delete-list">
          {board.ideas.map(idea => <label key={idea.id}>
            <input type="checkbox" disabled={deleting} checked={markedIds.has(idea.id)} onChange={event => {
              const checked = event.target.checked
              setMarkedIds(current => {
                const next = new Set(current)
                if (checked) next.add(idea.id)
                else next.delete(idea.id)
                return next
              })
            }} />
            <span>{idea.text}</span>
          </label>)}
        </div>}
        {deleteError && <p className="field-error" role="alert">{deleteError}</p>}
        <div className="memo-delete-actions">
          <button className="button secondary" type="button" disabled={deleting} onClick={() => setDeletion(deletion.type === 'all' ? { type: 'memos' } : null)}>취소</button>
          {deletion.type === 'memos' && <button className="button secondary danger" type="button" disabled={deleting} onClick={() => { setDeleteError(''); setDeletion({ type: 'all' }) }}>전체 삭제…</button>}
          <button className="button primary" type="button" disabled={deleting || (deletion.type === 'memos' && !markedIds.size)} onClick={() => void submitDeletion()}>
            {deletion.type === 'memos' ? `${markedIds.size}개 삭제` : '삭제하기'}
          </button>
        </div>
      </Modal>}
    </div>
  )
}
