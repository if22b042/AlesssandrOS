/** Umberto step 2 channels: seen pages and Exam info. */
import { z } from 'zod'
import { CHANNELS } from '../../../shared/ipc/channels'
import { parsePayload, type Handle } from '../../wiring/util'
import { MAX_FILE_BYTES, kindOf, parseCourseId, resolveExistingInUni, UmbertoError } from '../paths'
import { addExamFile, markSeen, readExamInfo, removeExamFile, saveExamInfoText, setOldExam } from './records'

export const MAX_EXAM_TEXT = 50_000

const course = z.string().min(1).max(200)
const name = z.string().min(1).max(300)
const seenSchema = z.strictObject({ path: z.string().min(1).max(500), page: z.number().int().min(1).max(100000) })
const courseSchema = z.strictObject({ course })
const saveSchema = z.strictObject({ course, text: z.string().max(MAX_EXAM_TEXT) })
const addSchema = z.strictObject({ course, name, base64: z.string().max(Math.ceil((MAX_FILE_BYTES * 4) / 3) + 8) })
const markSchema = z.strictObject({ course, name, oldExam: z.boolean() })
const removeSchema = z.strictObject({ course, name })

export interface RecordsDeps {
  handle: Handle
  dataRoot: string
  now?: () => Date
}

export function registerRecords(deps: RecordsDeps): void {
  const { handle, dataRoot } = deps
  const now = deps.now ?? (() => new Date())
  const courseOf = (id: string): string => {
    parseCourseId(id)
    return id
  }

  handle(CHANNELS.umberto.pageSeen, async (payload) => {
    const input = parsePayload(CHANNELS.umberto.pageSeen, seenSchema, payload)
    const abs = await resolveExistingInUni(dataRoot, input.path)
    if (kindOf(abs) !== 'pdf') throw new UmbertoError('Not a PDF')
    await markSeen(dataRoot, input.path, input.page)
  })
  handle(CHANNELS.umberto.examInfo, async (payload) => {
    const input = parsePayload(CHANNELS.umberto.examInfo, courseSchema, payload)
    return readExamInfo(dataRoot, courseOf(input.course))
  })
  handle(CHANNELS.umberto.examInfoSave, async (payload) => {
    const input = parsePayload(CHANNELS.umberto.examInfoSave, saveSchema, payload)
    return saveExamInfoText(dataRoot, courseOf(input.course), input.text, now)
  })
  handle(CHANNELS.umberto.examInfoAdd, async (payload) => {
    const input = parsePayload(CHANNELS.umberto.examInfoAdd, addSchema, payload)
    return addExamFile(dataRoot, courseOf(input.course), input.name, input.base64, now)
  })
  handle(CHANNELS.umberto.examInfoMark, async (payload) => {
    const input = parsePayload(CHANNELS.umberto.examInfoMark, markSchema, payload)
    return setOldExam(dataRoot, courseOf(input.course), input.name, input.oldExam, now)
  })
  handle(CHANNELS.umberto.examInfoRemove, async (payload) => {
    const input = parsePayload(CHANNELS.umberto.examInfoRemove, removeSchema, payload)
    return removeExamFile(dataRoot, courseOf(input.course), input.name, now)
  })
}
