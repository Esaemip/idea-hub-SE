import { expect, test, type Page } from '@playwright/test'
import { fakeApi } from './fake-api'

const quick = (page: Page) => page.getByLabel('빠른 메모')
const note = (page: Page, text: string) => page.getByRole('button', { name: text, exact: true })
const toolbar = (page: Page) => page.getByRole('toolbar', { name: '선택한 메모 도구' })

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await page.evaluate(() => localStorage.clear())
})

test('write on an empty board, edit, delete and keep it after a reload', async ({ page }) => {
  const api = await fakeApi(page)
  await page.reload()

  await expect(page.getByRole('region', { name: '메모 캔버스' })).toHaveText('')
  await expect(quick(page)).toBeFocused()
  await page.keyboard.type('메인 화면은 심플하게')
  await page.keyboard.press('Enter')
  await page.keyboard.type('검색 결과를 강조하기')
  await page.keyboard.press('Shift+Enter')
  await page.keyboard.type('찾은 낱말에 색 칠하기')
  await page.keyboard.press('Enter')
  await expect(note(page, '메인 화면은 심플하게')).toBeVisible()
  await expect(note(page, '검색 결과를 강조하기\n찾은 낱말에 색 칠하기')).toBeVisible()
  await expect(quick(page)).toBeFocused()

  await note(page, '메인 화면은 심플하게').click()
  await toolbar(page).getByRole('button', { name: '편집' }).click()
  await page.getByLabel('메모 고치기').fill('메인 화면은 더 심플하게')
  await page.keyboard.press('Enter')
  await expect(note(page, '메인 화면은 더 심플하게')).toBeVisible()

  page.on('dialog', (dialog) => dialog.accept())
  await note(page, '검색 결과를 강조하기\n찾은 낱말에 색 칠하기').click()
  await toolbar(page).getByRole('button', { name: '삭제' }).click()
  await expect(page.getByText('찾은 낱말에 색 칠하기')).toHaveCount(0)

  await expect.poll(() => api.state.ideas.map((idea) => idea.text)).toEqual(['메인 화면은 더 심플하게'])
  await page.reload()
  await expect(note(page, '메인 화면은 더 심플하게')).toBeVisible()
})

test('keeps routine saves quiet and shows feedback for a delayed or failed save', async ({ page, isMobile }) => {
  await fakeApi(page)
  await page.reload()
  await expect(quick(page)).toBeVisible()
  if (isMobile) await page.getByRole('button', { name: '메뉴 보기' }).click()
  const sidebar = page.getByRole('complementary', { name: '메뉴' })
  await expect(sidebar.getByRole('status')).toHaveCount(0)
  await expect(sidebar.getByRole('button', { name: /새로고침/ })).toHaveCount(0)

  let finishSave!: () => void
  const pending = new Promise<void>(resolve => { finishSave = resolve })
  await page.route('**/boards/1/ideas', async route => {
    await pending
    await route.fallback()
  })
  await quick(page).fill('저장 확인')
  await quick(page).press('Enter')
  try {
    await expect(sidebar.getByRole('status')).toHaveText('저장 중…')
  } finally { finishSave() }
  await expect(sidebar.getByRole('status')).toHaveCount(0)
  await expect(note(page, '저장 확인')).toBeVisible()

  await page.route('**/boards/1/ideas', route => route.fulfill({ status: 503, json: { detail: '연결을 확인해 주세요.' } }))
  await quick(page).fill('연결이 끊겼을 때 쓴 메모')
  await quick(page).press('Enter')
  const warning = page.getByRole('alert').filter({ hasText: '연결을 확인해 주세요' })
  await expect(warning.getByRole('button', { name: '보드 다시 불러오기' })).toBeVisible()
  await expect(note(page, '연결이 끊겼을 때 쓴 메모')).toBeVisible()
})

test('reopens a favorite and deletes only the selected memo on Delete', async ({ page, isMobile }) => {
  const api = await fakeApi(page)
  await page.reload()
  await quick(page).fill('즐겨찾을 아이디어')
  await quick(page).press('Enter')
  const card = page.getByRole('region', { name: '메모 캔버스' }).getByRole('button', { name: '즐겨찾을 아이디어' })
  await card.click()
  await toolbar(page).getByRole('button', { name: '즐겨찾기 추가' }).click()
  await page.reload()
  if (isMobile) await page.getByRole('button', { name: '메뉴 보기' }).click()
  const menu = page.getByRole('complementary', { name: '메뉴' })
  await menu.getByRole('button', { name: /즐겨찾기/ }).click()
  await menu.getByRole('group', { name: '즐겨찾는 메모' }).getByRole('button', { name: '즐겨찾을 아이디어' }).click()
  await expect(card).toHaveAttribute('aria-pressed', 'true')
  await quick(page).fill('AB')
  await quick(page).press('Home')
  await quick(page).press('Delete')
  await expect(quick(page)).toHaveValue('B')
  expect(api.state.ideas).toHaveLength(1)
  page.once('dialog', dialog => dialog.dismiss())
  await card.press('Delete')
  await expect(card).toBeVisible()
  page.once('dialog', dialog => dialog.accept())
  await card.press('Delete')
  await expect.poll(() => api.state.ideas.length).toBe(0)
  await expect(menu.getByText('즐겨찾는 메모가 없어요.')).toBeVisible()
})

test('double-clicking the canvas leaves the fixed composer draft intact', async ({ page }) => {
  const api = await fakeApi(page)
  await page.reload()
  await quick(page).fill('이어서 쓸 생각')
  await page.getByRole('region', { name: '메모 캔버스' }).dblclick({ position: { x: 230, y: 220 } })
  await expect(page.locator('textarea:visible')).toHaveCount(1)
  await expect(quick(page)).toHaveValue('이어서 쓸 생각')
  expect(api.state.ideas).toHaveLength(0)
  await quick(page).press('Enter')
  await expect(note(page, '이어서 쓸 생각')).toBeVisible()
})

test('reposition a memo and keep the position when writing or reloading', async ({ page, isMobile }) => {
  test.skip(isMobile, 'uses desktop pointer gestures')
  await fakeApi(page)
  await page.reload()
  await quick(page).fill('위치 확인')
  await quick(page).press('Enter')
  const card = page.locator('[data-idea-id]').filter({ hasText: '위치 확인' })
  const bounds = (await card.boundingBox())!
  const startX = await card.evaluate(el => (el as HTMLElement).offsetLeft)
  await page.mouse.move(bounds.x + 30, bounds.y + 30)
  await page.mouse.down()
  await page.mouse.move(bounds.x + 100, bounds.y + 65, { steps: 6 })
  await page.mouse.up()
  await expect(card).toHaveCSS('left', (startX + 100) + 'px')
  await quick(page).fill('새 메모 추가')
  await quick(page).press('Enter')
  await expect(card).toHaveCSS('left', (startX + 100) + 'px')
  await page.reload()
  await expect(card).toHaveCSS('left', (startX + 100) + 'px')
})

test('drag onto free space or swap with one highlighted card, keeping other notes still', async ({ page }) => {
  await fakeApi(page)
  await page.reload()
  const titles = ['마감 알림', '강의 검색', '식단 확인', '팀 일정']
  for (const title of titles) {
    await quick(page).fill(title)
    await quick(page).press('Enter')
  }
  const positions = () => Promise.all(titles.map(title => note(page, title).locator('..').evaluate(
    el => [(el as HTMLElement).offsetLeft, (el as HTMLElement).offsetTop])))
  const first = await positions()
  const center = async (title: string) => {
    const rect = (await note(page, title).boundingBox())!
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
  }
  const a = await center(titles[0])
  await page.mouse.move(a.x, a.y)
  await page.mouse.down()
  await page.mouse.move(a.x, a.y + 210, { steps: 8 })
  await page.mouse.up()
  const moved = await positions()
  expect(moved[0]).not.toEqual(first[0])
  expect(moved.slice(1)).toEqual(first.slice(1))
  const source = await center(titles[0])
  const target = await center(titles[2])
  await page.mouse.move(source.x, source.y)
  await page.mouse.down()
  await page.mouse.move(target.x, target.y, { steps: 12 })
  await expect(note(page, titles[2]).locator('..')).toHaveClass(/swap-target/)
  await page.mouse.up()
  const swapped = [moved[2], moved[1], moved[0], moved[3]]
  expect(await positions()).toEqual(swapped)
  await quick(page).fill('추가 아이디어')
  await quick(page).press('Enter')
  await page.reload()
  expect(await positions()).toEqual(swapped)
})

test('use the full desktop width and share zoom between Ctrl+wheel and the toolbar', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 960 })
  await fakeApi(page)
  await page.reload()
  for (let i = 1; i <= 12; i++) {
    await quick(page).fill('배치 확인 ' + i)
    await quick(page).press('Enter')
  }
  const card = (i: number) => note(page, '배치 확인 ' + i).locator('..')
  await expect(card(10)).toHaveCSS('top', '40px')
  await expect(card(11)).toHaveCSS('top', '252px')
  const before = (await card(10).boundingBox())!
  const pointer = { x: before.x + before.width / 2, y: before.y + before.height / 2 }
  await page.mouse.move(pointer.x, pointer.y)
  await page.keyboard.down('Control')
  await page.mouse.wheel(0, -120)
  await expect(page.locator('.zoom-label')).toHaveText('85%')
  const after = (await card(10).boundingBox())!
  expect(Math.abs(after.x + after.width / 2 - pointer.x)).toBeLessThan(3)
  expect(Math.abs(after.y + after.height / 2 - pointer.y)).toBeLessThan(3)
  await page.mouse.wheel(0, 120)
  await page.keyboard.up('Control')
  await expect(page.locator('.zoom-label')).toHaveText('70%')
  await page.getByRole('button', { name: '확대', exact: true }).click()
  await expect(page.locator('.zoom-label')).toHaveText('85%')
  await page.getByRole('button', { name: '축소', exact: true }).click()
  await expect(page.locator('.zoom-label')).toHaveText('70%')
})

test('continue writing on a busy board without moving the viewport or analyzing', async ({ page }) => {
  const api = await fakeApi(page)
  await page.reload()
  const input = quick(page)
  const world = page.getByRole('region', { name: '메모 캔버스' })
  const original = await input.boundingBox()
  const long = '학생 식당 메뉴에서 알레르기 재료를 확인할 수 있게 해 주세요. '.repeat(5).trim()
  for (let i = 1; i <= 30; i++) {
    await input.fill(i === 2 ? long : '공개 메모 ' + i)
    await input.press('Enter')
  }
  await expect.poll(() => api.state.ideas.length).toBe(30)
  await expect(input).toBeFocused()
  expect(await input.boundingBox()).toEqual(original)
  const short = note(page, '공개 메모 1')
  const large = note(page, long)
  const preview = (await large.boundingBox())!.height
  await expect(short.locator('..')).toHaveCSS('width', '200px')
  await expect(short.locator('..')).toHaveCSS('height', '200px')
  await expect(large.locator('..')).toHaveCSS('height', '200px')
  await large.click()
  expect((await large.boundingBox())!.height).toBeGreaterThan(preview)
  await large.click()
  await world.dispatchEvent('wheel', { deltaY: 2400 })
  const before = (await world.boundingBox())!
  await input.fill('돌아와서 이어 쓴 생각')
  await input.press('Enter')
  await expect(input).toBeFocused()
  expect(await world.boundingBox()).toMatchObject({ x: before.x, y: before.y })
  await page.getByRole('button', { name: '방금 쓴 메모 보기' }).click()
  await expect(note(page, '돌아와서 이어 쓴 생각')).toBeInViewport()
  expect(api.requests.some(request => request.path.endsWith('/analyze'))).toBe(false)
})

test('classify, rename a topic, move cards and keep the changes after a reload', async ({ page, isMobile }) => {
  const api = await fakeApi(page)
  await page.reload()
  await expect(quick(page)).toBeFocused()
  for (const text of ['버튼은 아이콘으로', '주제마다 색을 다르게', '검색 기능 추가', '적자마자 저장', '발표 날짜 확인']) {
    await page.keyboard.type(text)
    await page.keyboard.press('Enter')
  }
  await expect.poll(() => api.state.ideas.length).toBe(5)

  await page.getByRole('button', { name: '분류하기' }).click()
  await expect(page.getByRole('button', { name: '분류하는 중' })).toBeVisible()
  await expect(page.getByRole('region', { name: '주제별 분류' })).toBeVisible()
  await expect(page.getByRole('heading', { name: '화면' })).toBeVisible()
  await expect(page.getByRole('heading', { name: '미분류' })).toBeVisible()

  await page.getByRole('button', { name: '화면 이름 고치기' }).click()
  await page.getByLabel('주제 이름').fill('화면 UI')
  await page.getByRole('button', { name: '저장', exact: true }).click()
  await expect(page.getByRole('heading', { name: '화면 UI' })).toBeVisible()

  await note(page, '발표 날짜 확인').click()
  await toolbar(page).getByRole('button', { name: '화면 UI' }).click()
  await expect(page.getByRole('heading', { name: '미분류' })).toHaveCount(0)

  if (!isMobile) {
    await page.waitForTimeout(800) // let the moved note finish sliding into its row
    const target = page.getByRole('region', { name: '주제별 분류' })
    await page.locator('[data-idea-id]').filter({ hasText: '검색 기능 추가' }).dragTo(target, { targetPosition: { x: 300 * 0.7, y: 140 * 0.7 } })
    await expect.poll(() => api.state.ideas.find((idea) => idea.text === '검색 기능 추가')?.assignment_is_manual).toBe(true)
  }

  await page.reload()
  await page.getByRole('tab', { name: '분류' }).click()
  await expect(page.getByRole('heading', { name: '화면 UI' })).toBeVisible()
  await expect(note(page, '발표 날짜 확인').getByText('고정')).toHaveCount(0)
  const screenGroup = api.state.groups.find((group) => group.name === '화면 UI')!
  expect(screenGroup.name_is_manual).toBe(true)
  expect(api.state.ideas.find((idea) => idea.text === '발표 날짜 확인')).toMatchObject({ group_id: screenGroup.id, assignment_is_manual: true })
  expect(api.requests).toEqual(expect.arrayContaining([
    expect.objectContaining({ method: 'POST', path: '/boards/1/analyze', body: {} }),
    expect.objectContaining({ method: 'PATCH', path: `/boards/1/groups/${screenGroup.id}`, body: { name: '화면 UI' } }),
  ]))
})

test('dismisses analysis results with X or five seconds after a new result', async ({ page }) => {
  const api = await fakeApi(page)
  await page.reload()
  await quick(page).fill('분류 알림 검증')
  await quick(page).press('Enter')
  await expect.poll(() => api.state.ideas.length).toBe(1)
  await page.route('**/boards/1/analyze', route => route.fulfill({ json: {
    id: 1, title: api.state.title, updated_at: new Date().toISOString(), ideas: api.state.ideas, groups: [],
    analysis: { provider: 'gemini', target_count: 1, unclassified_count: 1 },
  } }))
  await page.clock.install()
  const classify = page.getByRole('button', { name: '분류하기' })
  const notice = page.getByRole('status').filter({ hasText: '분류 결과' })
  await classify.click()
  await expect(notice).toBeVisible()
  await page.clock.fastForward(3000)
  await notice.getByRole('button', { name: '안내 닫기' }).click()
  await expect(notice).toHaveCount(0)
  await classify.click()
  await expect(notice).toBeVisible()
  await page.clock.fastForward(4000)
  await expect(notice).toBeVisible()
  await page.clock.fastForward(1000)
  await expect(notice).toHaveCount(0)
})

test('a failed analysis keeps the board and offers a retry', async ({ page }) => {
  const options = { analyzeStatus: 503 }
  const api = await fakeApi(page, options)
  await page.reload()
  await expect(quick(page)).toBeFocused()
  await page.keyboard.type('그대로 남을 메모')
  await page.keyboard.press('Enter')
  await expect.poll(() => api.state.ideas.length).toBe(1)

  await page.getByRole('button', { name: '분류하기' }).click()
  const alert = page.getByRole('alert').filter({ hasText: '분류하지 못했어요' })
  await expect(alert).toBeVisible()
  await expect(alert.getByRole('button', { name: '다시 시도' })).toBeEnabled()
  await expect(note(page, '그대로 남을 메모')).toBeVisible()
  await expect(page.getByRole('tab', { name: '카드' })).toHaveAttribute('aria-selected', 'true')
  options.analyzeStatus = 200
  await alert.getByRole('button', { name: '다시 시도' }).click()
  await expect(page.getByRole('tab', { name: '분류' })).toHaveAttribute('aria-selected', 'true')
})

test('bulk input and search highlight memos', async ({ page, isMobile }) => {
  await fakeApi(page)
  await page.reload()
  if (isMobile) await page.getByRole('button', { name: '메뉴 보기' }).click()
  await page.getByRole('button', { name: '여러 개 입력' }).click()
  await page.getByLabel('아이디어 목록').fill('검색 대상 A\n검색 대상 B\n검색 대상 A')
  await expect(page.getByText('1개 중복 제외')).toBeVisible()
  await page.getByRole('button', { name: '2개 추가' }).click()
  if (isMobile) await page.getByRole('button', { name: '메뉴 숨기기' }).click()

  await page.getByRole('button', { name: '메모·그룹 찾기' }).click()
  await page.getByLabel('메모·그룹 찾기').fill('대상 B')
  await expect(page.getByText('메모 1개 찾음')).toBeVisible()
  await page.getByLabel('메모·그룹 찾기').fill('없는 낱말')
  await expect(page.getByText('‘없는 낱말’ 검색 결과가 없어요')).toBeVisible()
})
