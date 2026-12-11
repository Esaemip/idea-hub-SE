import { ApiError, request } from './api'

export interface BoardSummary {
  id: number
  title: string
  updated_at: string
  idea_count: number
  group_count: number
  analyzed: number
}

export interface Workspace {
  user: { id: number; email: string; name: string }
  boards: BoardSummary[]
}

export const apiBase = import.meta.env.VITE_API_BASE_URL?.replace(/\/$/, '')
export async function accountRequest<T>(path: string, method = 'GET', data?: object) {
  try {
    return await request<T>(apiBase, path, { method, body: data && JSON.stringify(data) })
  } catch (failure) {
    if (path.startsWith('/auth/') && ((failure instanceof ApiError && failure.status === 404) || failure instanceof SyntaxError)) {
      throw new ApiError('이 주소에서 계정 서버에 연결하지 못했어요. 팀 접속 링크를 다시 열고 시도해 주세요.', 502)
    }
    throw failure
  }
}

export const messageFor = (failure: unknown) => failure instanceof Error ? failure.message : '다시 시도해 주세요.'
