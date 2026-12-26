import type {
  ApplyDecisionResponse, HomeActionResponse, HomeAnswerRequest, HomeHoldRequest,
} from '../../../shared/home'
import type { ReviewModelResponse, ReviewSummary } from '../../../shared/types'
import { apiFetch, apiFetchJson } from '../api'

export type WriteErrorCode = 'gone' | 'not_allowed' | 'bad_date' | 'bad_reason' | 'network' | 'server'
export type WriteResult<T> = { ok: true; body: T } | { ok: false; code: WriteErrorCode; message: string }

const REFUSALS: readonly string[] = ['gone', 'not_allowed', 'bad_date', 'bad_reason']

const OUTCOMES: readonly string[] = ['done', 'busy', 'refused', 'failed']
const APPLY_OUTCOMES: readonly string[] = ['applied', 'noop', 'blocked', 'stale', 'busy', 'failed']
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** A HomeActionResponse: a `results` list whose every entry has a task id and a known outcome. */
export function isActionResponse(body: unknown): boolean {
  return isObject(body) && Array.isArray(body.results)
    && body.results.every((r) => isObject(r) && typeof r.taskId === 'string' && typeof r.outcome === 'string' && OUTCOMES.includes(r.outcome))
}

/** An ApplyDecisionResponse: a known outcome and a list of gates. */
export function isApplyResponse(body: unknown): boolean {
  return isObject(body) && typeof body.outcome === 'string' && APPLY_OUTCOMES.includes(body.outcome) && Array.isArray(body.gates)
}

/**
 * One server answer read as a result. A 2xx whose body does not have the route's shape is not a readable
 * answer: it is a `network` failure (we cannot know whether anything was written). `bad_request`, any other
 * code and any other status are a server failure.
 */
export function readWrite<T>(status: number, body: unknown, shaped: (body: unknown) => boolean = isObject): WriteResult<T> {
  if (status >= 200 && status < 300) {
    return shaped(body) ? { ok: true, body: body as T } : { ok: false, code: 'network', message: `HTTP ${status} without a readable answer` }
  }
  const object = isObject(body) ? body : null
  const code = object && typeof object.code === 'string' && REFUSALS.includes(object.code) ? (object.code as WriteErrorCode) : 'server'
  const message = object && typeof object.error === 'string' ? object.error : `HTTP ${status}`
  return { ok: false, code, message }
}

async function post<T>(path: string, body: unknown, shaped: (body: unknown) => boolean): Promise<WriteResult<T>> {
  let res: Response
  try {
    res = await apiFetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  } catch (error) {
    return { ok: false, code: 'network', message: error instanceof Error ? error.message : String(error) }
  }
  let json: unknown
  try { json = await res.json() } catch { json = undefined }
  return readWrite<T>(res.status, json, shaped)
}

const taskPath = (taskId: string, action: string): string => `/api/home/tasks/${encodeURIComponent(taskId)}/${action}`

export const postAnswer = (req: HomeAnswerRequest): Promise<WriteResult<HomeActionResponse>> => post('/api/home/answer', req, isActionResponse)
export const postHold = (taskId: string, req: HomeHoldRequest): Promise<WriteResult<HomeActionResponse>> => post(taskPath(taskId, 'hold'), req, isActionResponse)
export const postRelease = (taskId: string): Promise<WriteResult<HomeActionResponse>> => post(taskPath(taskId, 'release'), {}, isActionResponse)
export const postApplyDecision = (taskId: string): Promise<WriteResult<ApplyDecisionResponse>> => post(taskPath(taskId, 'apply-decision'), {}, isApplyResponse)

/** The review summary of one task (a read): found, read fine without this task, or the read failed. */
export type ReviewLookup = { status: 'found'; review: ReviewSummary } | { status: 'missing' } | { status: 'failed' }

export async function fetchReview(taskId: string): Promise<ReviewLookup> {
  try {
    const model = await apiFetchJson<ReviewModelResponse>('/api/review')
    if (!model || !Array.isArray(model.reviews)) return { status: 'failed' }
    const review = model.reviews.find((r) => r.taskId === taskId)
    return review ? { status: 'found', review } : { status: 'missing' }
  } catch {
    return { status: 'failed' }
  }
}
