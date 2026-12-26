import type {
  ApplyDecisionResponse, HomeActionResponse, HomeAnswerRequest, HomeHoldRequest,
} from '../../../shared/home'
import type { ReviewModelResponse, ReviewSummary } from '../../../shared/types'
import { apiFetch, apiFetchJson } from '../api'

export type WriteErrorCode = 'gone' | 'not_allowed' | 'bad_date' | 'bad_reason' | 'network' | 'server'
export type WriteResult<T> = { ok: true; body: T } | { ok: false; code: WriteErrorCode; message: string }

const REFUSALS: readonly string[] = ['gone', 'not_allowed', 'bad_date', 'bad_reason']

/** One server answer read as a result; `bad_request`, any other code and any other status are a server failure. */
export function readWrite<T>(status: number, body: unknown): WriteResult<T> {
  const object = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : null
  if (status >= 200 && status < 300) {
    return object ? { ok: true, body: body as T } : { ok: false, code: 'server', message: `HTTP ${status}` }
  }
  const code = object && typeof object.code === 'string' && REFUSALS.includes(object.code) ? (object.code as WriteErrorCode) : 'server'
  const message = object && typeof object.error === 'string' ? object.error : `HTTP ${status}`
  return { ok: false, code, message }
}

async function post<T>(path: string, body: unknown): Promise<WriteResult<T>> {
  let res: Response
  try {
    res = await apiFetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  } catch (error) {
    return { ok: false, code: 'network', message: error instanceof Error ? error.message : String(error) }
  }
  let json: unknown
  try { json = await res.json() } catch { json = undefined }
  return readWrite<T>(res.status, json)
}

const taskPath = (taskId: string, action: string): string => `/api/home/tasks/${encodeURIComponent(taskId)}/${action}`

export const postAnswer = (req: HomeAnswerRequest): Promise<WriteResult<HomeActionResponse>> => post('/api/home/answer', req)
export const postHold = (taskId: string, req: HomeHoldRequest): Promise<WriteResult<HomeActionResponse>> => post(taskPath(taskId, 'hold'), req)
export const postRelease = (taskId: string): Promise<WriteResult<HomeActionResponse>> => post(taskPath(taskId, 'release'), {})
export const postApplyDecision = (taskId: string): Promise<WriteResult<ApplyDecisionResponse>> => post(taskPath(taskId, 'apply-decision'), {})

/** The review summary of one task (a read), or null when it is not there or the read fails. */
export async function fetchReview(taskId: string): Promise<ReviewSummary | null> {
  try {
    const model = await apiFetchJson<ReviewModelResponse>('/api/review')
    return model.reviews.find((r) => r.taskId === taskId) ?? null
  } catch {
    return null
  }
}
