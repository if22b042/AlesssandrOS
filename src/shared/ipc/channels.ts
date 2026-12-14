/**
 * IPC contract (owner: B0). Request/response via `window.aos.invoke`; one-way main -> renderer events via `window.aos.on`.
 * Channel names are `<module>:<action>`; add a constant, a contract entry, and a handler in the owning module.
 * Type-only imports of service interfaces from src/main are allowed here (no runtime dependency).
 */
import type { AiRequest, AiResult, AiStatus } from '../../main/ai/AiLayer'
import type { ChatOrgData, ChatSession } from '../../main/chats/types'
import type { CisCourse } from '../../main/cis/types'
import type { Decision } from '../../main/claudio/types'
import type { ExecuteRequest, ExecuteResponse, InterpretResponse, PendingCommand, UndoResponse } from '../../main/command/contract'
import type { DataChange, ListFilter, NewEntityFile } from '../../main/data/DataStore'
import type { ManualGame } from '../../main/games/types'
import type { PhoneStatus } from '../../main/sync/types'
import type { WatchStatus } from '../../main/watch/types'
import type { ConflictKeep, RestorePreview, SyncConflict } from '../history/types'
import type { BackupInfo, FileDiff, HistoryEntry, IntegrityReport } from '../../main/history/HistoryService'
import type {
  ActionResult,
  ClaudioHookApplyRequest,
  ClaudioHookApplyResponse,
  ClaudioHookProposal,
  ClaudioSetupResponse,
  ClaudioUsageResponse,
  ClaudioWhatWouldHappen,
  Project,
  ChatsListResponse,
  ChatsOrgRequest,
  CisCounts,
  GamesLaunchRequest,
  GamesListResponse,
  HasSecretName,
  Importance,
  HistoryStatus,
  MailStatus,
  MoodleStatus,
  ProjectsAddRequest,
  ProjectsUpdateRequest,
  ProjectView,
  SecretName,
  SogoStatus,
  WeatherData,
} from '../../main/wiring/types'
import type {
  ApplyResult,
  CatchUpResult,
  DayReview,
  RitualMark,
  RitualMode,
  SuggestResult,
  WeeklyData,
} from '../../main/rituals/types'
import type { ChecklistItem, GradeSetup, Scope, StudySurface } from '../umberto'
import type { GradesView, Guide, HomeView, ReviewView } from '../../main/umberto/types'
import type { MockRecord, PracticeGoResult, PracticeList, QuizRecord, TeachRecord, ChatTurn, CoursesResponse, Depth, ExamInfo, ExamView, PdfNote, PdfPosition, SubjectSummary, SubjectView, UniFile } from '../../main/umberto/types'
import type { FilippoEntry, FilippoHit, FilippoLinks, FilippoRoot } from '../filippo'
import type { TitoSample, TitoState } from '../../tito/TitoRecorder'
import type { CategoriesResponse, NudgeAction, NudgeView, RecategoriseRequest, TitoCurrent, TitoSummary } from '../tito'
import type {
  PlanApplyResult,
  PlanPreviewData,
  PlanPreviewRequest,
  PlanPreviewResponse,
  QuizCardView,
  QuizGenerateResult,
  QuizSession,
  QuizStats,
  RacePrediction,
  ReplanResult,
  VideoFeedback,
  VideosRefreshResult,
  VideoView,
} from '../plans/types'
import type { AnyEntity, EntityFile, EntityType, Settings } from '../types'

export const CHANNELS = {
  data: {
    read: 'data:read',
    write: 'data:write',
    list: 'data:list',
    delete: 'data:delete',
    rebuildIndex: 'data:rebuild-index',
  },
  history: {
    commitPending: 'history:commit-pending',
    fileHistory: 'history:file-history',
    diff: 'history:diff',
    restoreFile: 'history:restore-file',
    restoreAt: 'history:restore-at',
    restorePreview: 'history:restore-preview',
    deletedFiles: 'history:deleted-files',
    backupNow: 'history:backup-now',
    listBackups: 'history:list-backups',
    restoreBackup: 'history:restore-backup',
    integrityCheck: 'history:integrity-check',
    status: 'history:status',
  },
  conflicts: {
    list: 'conflicts:list',
    resolve: 'conflicts:resolve',
  },
  ai: {
    run: 'ai:run',
    status: 'ai:status',
  },
  shell: {
    hide: 'shell:hide',
    getSettings: 'shell:get-settings',
    setSettings: 'shell:set-settings',
    edit: 'shell:edit',
  },
  secrets: {
    set: 'secrets:set',
    has: 'secrets:has',
  },
  calendar: {
    importCis: 'calendar:import-cis',
  },
  moodle: {
    signIn: 'moodle:sign-in',
    status: 'moodle:status',
    syncNow: 'moodle:sync-now',
    gradesFetch: 'moodle:grades-fetch',
  },
  cis: {
    course: 'cis:course',
  },
  sogo: {
    syncNow: 'sogo:sync-now',
    status: 'sogo:status',
  },
  mail: {
    syncNow: 'mail:sync-now',
    status: 'mail:status',
    correct: 'mail:correct',
  },
  external: {
    open: 'shell:open-external',
  },
  games: {
    list: 'games:list',
    launch: 'games:launch',
    addManual: 'games:add-manual',
    removeManual: 'games:remove-manual',
  },
  chats: {
    list: 'chats:list',
    org: 'chats:org',
    resume: 'chats:resume',
  },
  projects: {
    list: 'projects:list',
    add: 'projects:add',
    update: 'projects:update',
    remove: 'projects:remove',
    start: 'projects:start',
    stop: 'projects:stop',
    updateStatus: 'projects:update-status',
    addTodo: 'projects:add-todo',
    openFolder: 'projects:open-folder',
    openEditor: 'projects:open-editor',
    startClaude: 'projects:start-claude',
    chats: 'projects:chats',
  },
  tito: {
    state: 'tito:state',
    pause: 'tito:pause',
    resume: 'tito:resume',
    segments: 'tito:segments',
    summary: 'tito:summary',
    current: 'tito:current',
    categories: 'tito:categories',
    recategorise: 'tito:recategorise',
    nudgeState: 'tito:nudge-state',
    nudgeAction: 'tito:nudge-action',
  },
  weather: {
    get: 'weather:get',
  },
  umberto: {
    courses: 'umberto:courses',
    files: 'umberto:files',
    addFiles: 'umberto:add-files',
    readFile: 'umberto:read-file',
    openExternal: 'umberto:open-external',
    openFolder: 'umberto:open-folder',
    position: 'umberto:position',
    notes: 'umberto:notes',
    noteSave: 'umberto:note-save',
    noteDelete: 'umberto:note-delete',
    ask: 'umberto:ask',
    lesson: 'umberto:lesson',
    chat: 'umberto:chat',
    studyStatus: 'umberto:study-status',
    studyScan: 'umberto:study-scan',
    pageSeen: 'umberto:page-seen',
    examInfo: 'umberto:exam-info',
    examInfoSave: 'umberto:exam-info-save',
    examInfoAdd: 'umberto:exam-info-add',
    examInfoMark: 'umberto:exam-info-mark',
    examInfoRemove: 'umberto:exam-info-remove',
    subjects: 'umberto:subjects',
    subject: 'umberto:subject',
    topic: 'umberto:topic',
    sheet: 'umberto:sheet',
    examAdd: 'umberto:exam-add',
    studyTick: 'umberto:study-tick',
    grades: 'umberto:grades',
    gradesSave: 'umberto:grades-save',
    checklist: 'umberto:checklist',
    checklistEdit: 'umberto:checklist-edit',
    guide: 'umberto:guide',
    guideRefresh: 'umberto:guide-refresh',
    review: 'umberto:review',
    home: 'umberto:home',
    practiceChat: 'umberto:practice-chat',
    practiceScope: 'umberto:practice-scope',
    practiceGo: 'umberto:practice-go',
    practiceList: 'umberto:practice-list',
    quizGet: 'umberto:quiz-get',
    quizAnswer: 'umberto:quiz-answer',
    mockGet: 'umberto:mock-get',
    mockAnswer: 'umberto:mock-answer',
    mockPause: 'umberto:mock-pause',
    mockFinish: 'umberto:mock-finish',
    gradePending: 'umberto:grade-pending',
    teachGet: 'umberto:teach-get',
    teachStart: 'umberto:teach-start',
    teachTurn: 'umberto:teach-turn',
  },
  rituals: {
    dayReview: 'rituals:day-review',
    suggest: 'rituals:suggest',
    applySuggestion: 'rituals:apply-suggestion',
    dismissSuggestion: 'rituals:dismiss-suggestion',
    mode: 'rituals:mode',
    catchUp: 'rituals:catch-up',
    weekly: 'rituals:weekly',
    mark: 'rituals:mark',
    setStatus: 'rituals:set-status',
  },
  command: {
    interpret: 'command:interpret',
    execute: 'command:execute',
    undo: 'command:undo',
    pending: 'command:pending',
    dismiss: 'command:dismiss',
    hide: 'command:hide',
    resize: 'command:resize',
  },
  claudio: {
    setup: 'claudio:setup',
    usage: 'claudio:usage',
    decisions: 'claudio:decisions',
    decisionSave: 'claudio:decision-save',
    decisionDelete: 'claudio:decision-delete',
    hookPropose: 'claudio:hook-propose',
    hookApply: 'claudio:hook-apply',
    whatWouldHappen: 'claudio:what-would-happen',
    start: 'claudio:start',
  },
  filippo: {
    roots: 'filippo:roots',
    tree: 'filippo:tree',
    read: 'filippo:read',
    write: 'filippo:write',
    create: 'filippo:create',
    rename: 'filippo:rename',
    delete: 'filippo:delete',
    links: 'filippo:links',
    search: 'filippo:search',
    openExternal: 'filippo:open-external',
  },
  plans: {
    preview: 'plans:preview',
    list: 'plans:list',
    apply: 'plans:apply',
    discard: 'plans:discard',
    prediction: 'plans:prediction',
    videos: 'plans:videos',
    videosRefresh: 'plans:videos-refresh',
    videoFeedback: 'plans:video-feedback',
    openVideo: 'plans:open-video',
    quizGenerate: 'plans:quiz-generate',
    quizSession: 'plans:quiz-session',
    quizAnswer: 'plans:quiz-answer',
    quizStats: 'plans:quiz-stats',
    quizReviewPlan: 'plans:quiz-review-plan',
    weeklyReplan: 'plans:weekly-replan',
  },
  phone: {
    status: 'phone:status',
    setEnabled: 'phone:set-enabled',
    newCode: 'phone:new-code',
    revoke: 'phone:revoke',
  },
  watch: {
    status: 'watch:status',
    newKey: 'watch:new-key',
  },
} as const

export interface IpcContract {
  'data:read': { request: { type: EntityType; id: string }; response: EntityFile<AnyEntity> | null }
  'data:write': { request: NewEntityFile<EntityType>; response: EntityFile<AnyEntity> }
  'data:list': { request: { type: EntityType; filter?: ListFilter }; response: EntityFile<AnyEntity>[] }
  'data:delete': { request: { type: EntityType; id: string }; response: string }
  'data:rebuild-index': { request: undefined; response: void }

  'history:commit-pending': { request: { reason: string }; response: string | null }
  'history:file-history': { request: { path: string }; response: HistoryEntry[] }
  'history:diff': { request: { path: string; a: string; b: string }; response: FileDiff }
  'history:restore-file': { request: { path: string; version: string }; response: string }
  'history:restore-at': { request: { scopePath: string; isoTime: string }; response: string }
  'history:restore-preview': { request: { scopePath: string; isoTime: string }; response: RestorePreview }
  'history:deleted-files': { request: { scopePath: string }; response: { path: string; deletedIn: string; time: string }[] }
  'history:backup-now': { request: undefined; response: BackupInfo }
  'history:list-backups': { request: undefined; response: BackupInfo[] }
  'history:restore-backup': { request: { id: string }; response: string }
  'history:integrity-check': { request: undefined; response: IntegrityReport }
  'history:status': { request: undefined; response: HistoryStatus }

  'conflicts:list': { request: undefined; response: SyncConflict[] }
  'conflicts:resolve': { request: { conflictPath: string; keep: ConflictKeep }; response: void }

  'ai:run': { request: AiRequest; response: AiResult }
  'ai:status': { request: undefined; response: AiStatus }

  'shell:hide': { request: undefined; response: void }
  'shell:edit': { request: { action: 'cut' | 'copy' | 'paste' | 'selectAll' }; response: void }
  'shell:get-settings': { request: undefined; response: Settings }
  'shell:set-settings': { request: Partial<Omit<Settings, 'id' | 'type' | 'created' | 'updated' | 'device'>>; response: Settings }

  /** Secrets are write-only from the renderer (no `secrets:get`). `moodle.password` is used once for sign-in, never stored. */
  'secrets:set': { request: { name: SecretName; value: string }; response: void }
  'secrets:has': { request: { name: HasSecretName }; response: boolean }

  'calendar:import-cis': { request: { text: string }; response: CisCounts }

  'moodle:sign-in': { request: { user: string; password: string }; response: MoodleStatus }
  'moodle:status': { request: undefined; response: MoodleStatus }
  'moodle:sync-now': { request: undefined; response: MoodleStatus }
  /** ECTS, attendance and grading criteria of an Umberto subject from CIS (session made at Moodle sign-in); null when CIS has no match. */
  'cis:course': { request: { course: string }; response: CisCourse | null }
  /** Reads the course's gradebook page from Moodle and returns the grade parts with it applied; saving stays the user's call. */
  'moodle:grades-fetch': { request: { course: string }; response: GradeSetup }

  'sogo:sync-now': { request: undefined; response: SogoStatus }
  'sogo:status': { request: undefined; response: SogoStatus }

  'mail:sync-now': { request: undefined; response: MailStatus }
  'mail:status': { request: undefined; response: MailStatus }
  'mail:correct': { request: { date: string; messageId: string; importance: Importance }; response: void }

  'shell:open-external': { request: { url: string }; response: void }
  'games:list': { request: undefined; response: GamesListResponse }
  'games:launch': { request: GamesLaunchRequest; response: void }
  'games:add-manual': { request: { name: string; exePath: string; cover?: string }; response: ManualGame }
  'games:remove-manual': { request: { id: string }; response: boolean }

  'chats:list': { request: { refresh?: boolean; query?: string } | undefined; response: ChatsListResponse }
  'chats:org': { request: ChatsOrgRequest; response: ChatOrgData }
  'chats:resume': { request: { id: string }; response: void }

  'projects:list': { request: undefined; response: ProjectView[] }
  'projects:add': { request: ProjectsAddRequest; response: Project }
  'projects:update': { request: ProjectsUpdateRequest; response: Project }
  'projects:remove': { request: { id: string }; response: boolean }
  'projects:start': { request: { id: string }; response: ActionResult }
  'projects:stop': { request: { id: string }; response: ActionResult }
  'projects:update-status': { request: { id: string }; response: ActionResult }
  'projects:add-todo': { request: { id: string; text: string }; response: void }
  'projects:open-folder': { request: { id: string }; response: ActionResult }
  'projects:open-editor': { request: { id: string }; response: ActionResult }
  'projects:start-claude': { request: { id: string }; response: ActionResult }
  'projects:chats': { request: { id: string }; response: ChatSession[] }

  'tito:state': { request: undefined; response: TitoState }
  'tito:pause': { request: undefined; response: TitoState }
  'tito:resume': { request: undefined; response: TitoState }
  'tito:segments': { request: { date: string }; response: TitoSample[] }
  /** Totals over an inclusive Vienna date range (at most 31 days); no window titles. */
  'tito:summary': { request: { from: string; to: string }; response: TitoSummary }
  'tito:current': { request: undefined; response: TitoCurrent | null }
  'tito:categories': { request: undefined; response: CategoriesResponse }
  'tito:recategorise': { request: RecategoriseRequest; response: CategoriesResponse }
  /** The pending full-screen nudge, or null. */
  'tito:nudge-state': { request: undefined; response: NudgeView | null }
  'tito:nudge-action': { request: { action: NudgeAction }; response: void }

  'weather:get': { request: { refresh?: boolean } | undefined; response: WeatherData | null }

  /** Paths are relative to `uni/` (`WS2026/algorithms/slides.pdf`); main refuses anything that leaves it. */
  'umberto:courses': { request: undefined; response: CoursesResponse }
  'umberto:files': { request: { course: string }; response: UniFile[] }
  'umberto:add-files': { request: { course: string; name: string; base64: string }; response: { path: string; name: string } }
  'umberto:read-file': { request: { path: string }; response: Uint8Array }
  'umberto:open-external': { request: { path: string }; response: void }
  'umberto:open-folder': { request: { course: string }; response: void }
  /** Without `page` it reads the remembered position, with `page` it stores it. */
  'umberto:position': { request: { path: string; page?: number; zoom?: number }; response: PdfPosition }
  'umberto:notes': { request: { path: string }; response: PdfNote[] }
  /** Upsert by `id` (omitted = new note); returns all notes of the PDF. */
  'umberto:note-save': { request: { path: string; note: Omit<PdfNote, 'id'> & { id?: string } }; response: PdfNote[] }
  'umberto:note-delete': { request: { path: string; id: string }; response: PdfNote[] }
  /** Ask Umberto about a page; `digest` tells how well the lecture was digested when answering. */
  'umberto:ask': {
    request: { path: string; page: number; selection?: string; question: string; depth: Depth }
    response: { answer: string; provider: string; model?: string; depth: Depth; digest: 'current' | 'missing' | 'stale' | 'text-only' }
  }
  'umberto:lesson': { request: { path: string; regenerate?: boolean }; response: { markdown: string; made: string; provider: string } }
  'umberto:chat': { request: { course: string }; response: ChatTurn[] }
  /** Starts reading every lecture of the current semester that is not digested yet; returns at once. */
  'umberto:study-scan': { request: undefined; response: void }
  'umberto:study-status': { request: undefined; response: { fallback: boolean; digesting: string[] } }
  /** A PDF page was shown (PDFs only). */
  'umberto:practice-chat': { request: { course: string }; response: ChatTurn[] }
  'umberto:practice-scope': { request: { course: string; text: string; kind?: Scope['kind']; only?: string[] }; response: { scope: Scope; line: string } }
  'umberto:practice-go': { request: { course: string; scope: Scope }; response: PracticeGoResult }
  'umberto:practice-list': { request: { course: string }; response: PracticeList }
  'umberto:quiz-get': { request: { course: string; id: string }; response: QuizRecord | null }
  'umberto:quiz-answer': { request: { course: string; id: string; itemId: string; text: string }; response: QuizRecord }
  'umberto:mock-get': { request: { course: string; id: string }; response: MockRecord | null }
  'umberto:mock-answer': { request: { course: string; id: string; itemId: string; text: string; elapsedSec: number }; response: MockRecord }
  'umberto:mock-pause': { request: { course: string; id: string; elapsedSec: number; paused: boolean }; response: MockRecord }
  'umberto:mock-finish': { request: { course: string; id: string; elapsedSec: number }; response: MockRecord }
  'umberto:grade-pending': { request: { course: string; kind: 'quiz' | 'mock'; id: string }; response: QuizRecord | MockRecord }
  'umberto:teach-get': { request: { course: string; id: string }; response: TeachRecord | null }
  'umberto:teach-start': { request: { course: string; topic: string }; response: TeachRecord }
  'umberto:teach-turn': { request: { course: string; id: string; text: string }; response: TeachRecord }
  'umberto:study-tick': { request: { course: string; surface: StudySurface }; response: void }
  'umberto:grades': { request: { course: string }; response: GradesView }
  'umberto:grades-save': { request: { course: string; setup: GradeSetup }; response: GradesView }
  'umberto:checklist': { request: { course: string }; response: ChecklistItem[] }
  'umberto:checklist-edit': { request: { course: string; op: { kind: 'add'; text: string } | { kind: 'toggle' | 'remove'; id: string } }; response: ChecklistItem[] }
  'umberto:guide': { request: void; response: Guide }
  'umberto:guide-refresh': { request: void; response: Guide }
  'umberto:review': { request: { course: string; milestoneId: string }; response: ReviewView }
  'umberto:home': { request: void; response: HomeView }
  'umberto:page-seen': { request: { path: string; page: number }; response: void }
  /** Exam info of a course: the student's text and files; `name` is a bare file name inside the course's exam-info folder. */
  'umberto:exam-info': { request: { course: string }; response: ExamInfo }
  'umberto:exam-info-save': { request: { course: string; text: string }; response: ExamInfo }
  'umberto:exam-info-add': { request: { course: string; name: string; base64: string }; response: ExamInfo }
  'umberto:exam-info-mark': { request: { course: string; name: string; oldExam: boolean }; response: ExamInfo }
  'umberto:exam-info-remove': { request: { course: string; name: string }; response: ExamInfo }
  /** Subject page (Umberto step 2): the current semester's subjects, one subject, a topic explanation, the cheat sheet, a new exam date. */
  'umberto:subjects': { request: undefined; response: SubjectSummary[] }
  'umberto:subject': { request: { course: string }; response: SubjectView }
  'umberto:topic': { request: { course: string; topic: string; regenerate?: boolean }; response: { markdown: string; made: string; provider: string } }
  'umberto:sheet': { request: { course: string }; response: { made: string; markdown: string; provider: string } }
  'umberto:exam-add': { request: { course: string; date: string }; response: ExamView }

  'rituals:day-review': { request: { date: string; refresh?: boolean }; response: DayReview }
  'rituals:suggest': { request: { date: string }; response: SuggestResult }
  'rituals:apply-suggestion': { request: { id: string }; response: ApplyResult }
  'rituals:dismiss-suggestion': { request: { id: string }; response: void }
  'rituals:mode': { request: undefined; response: RitualMode }
  'rituals:catch-up': { request: { choice: 'lighter' | 'fresh'; answer?: string }; response: CatchUpResult }
  'rituals:weekly': { request: { weekStart: string }; response: WeeklyData }
  'rituals:mark': { request: { event: RitualMark }; response: void }
  'rituals:set-status': { request: { blockId: string; status: 'done' | 'partly' | 'skipped' }; response: void }

  'command:interpret': { request: { text: string }; response: InterpretResponse }
  'command:execute': { request: ExecuteRequest; response: ExecuteResponse }
  'command:undo': { request: undefined; response: UndoResponse }
  'command:pending': { request: undefined; response: PendingCommand[] }
  'command:dismiss': { request: { id: string }; response: void }
  'command:hide': { request: undefined; response: void }
  'command:resize': { request: { height: number }; response: void }

  'claudio:setup': { request: { project?: string } | undefined; response: ClaudioSetupResponse }
  'claudio:usage': { request: { from: string; to: string }; response: ClaudioUsageResponse }
  'claudio:decisions': { request: { scope: string }; response: Decision[] }
  'claudio:decision-save': { request: { scope: string; decision: { id?: string; when: string; action: string } }; response: Decision }
  'claudio:decision-delete': { request: { scope: string; id: string }; response: void }
  'claudio:hook-propose': { request: { decisionId: string; scope: string }; response: ClaudioHookProposal }
  'claudio:hook-apply': { request: ClaudioHookApplyRequest; response: ClaudioHookApplyResponse }
  'claudio:what-would-happen': { request: { task: string; project?: string }; response: ClaudioWhatWouldHappen }
  'claudio:start': { request: { folder: string }; response: ActionResult }

  /** `root` is `data` or a Fabio project id; paths are relative to it ('' = the root). Main refuses anything that leaves it. */
  'filippo:roots': { request: undefined; response: FilippoRoot[] }
  'filippo:tree': { request: { root: string; path: string }; response: FilippoEntry[] }
  'filippo:read': { request: { root: string; path: string }; response: { text: string; mtime: number } }
  /** Markdown only; atomic. */
  'filippo:write': { request: { root: string; path: string; text: string }; response: { mtime: number } }
  'filippo:create': { request: { root: string; path: string; dir?: boolean; text?: string }; response: FilippoEntry }
  'filippo:rename': { request: { root: string; from: string; to: string }; response: FilippoEntry }
  /** Data root: moved to `_trash/`. Project roots: refused. */
  'filippo:delete': { request: { root: string; path: string }; response: { trashed: boolean } }
  'filippo:links': { request: { root: string }; response: FilippoLinks }
  'filippo:search': { request: { root: string; query: string }; response: FilippoHit[] }
  'filippo:open-external': { request: { root: string; path: string }; response: void }

  /** Generates a plan and keeps it as a preview (status preview); nothing reaches the calendar until plans:apply (BR-01). */
  'plans:preview': { request: PlanPreviewRequest; response: PlanPreviewResponse }
  'plans:list': { request: { status?: 'preview' | 'applied' | 'archived' } | undefined; response: PlanPreviewData[] }
  /** draftIds omitted = apply all; writes blocks with source plan. */
  'plans:apply': { request: { planId: string; draftIds?: string[] }; response: PlanApplyResult }
  'plans:discard': { request: { planId: string }; response: void }
  'plans:prediction': { request: { goalId: string; distanceKm?: number; targetSeconds?: number }; response: RacePrediction }
  /** This week's picks plus unwatched ones of earlier weeks; without goalId all learning goals. */
  'plans:videos': { request: { goalId?: string } | undefined; response: VideoView[] }
  'plans:videos-refresh': { request: { goalId: string; count?: number }; response: VideosRefreshResult }
  'plans:video-feedback': { request: { id: string; feedback: VideoFeedback | null }; response: VideoView[] }
  /** Opens the stored https link of a pick in the system browser. */
  'plans:open-video': { request: { id: string }; response: void }
  'plans:quiz-generate': { request: { path: string }; response: QuizGenerateResult }
  /** Due cards (oldest first), optionally of one PDF or course; limit default 20. */
  'plans:quiz-session': { request: { path?: string; course?: string; topic?: string; limit?: number } | undefined; response: QuizSession }
  /** grade: 1 again, 3 hard, 4 good, 5 easy (SM-2 quality). */
  'plans:quiz-answer': { request: { id: string; grade: number }; response: QuizCardView | null }
  'plans:quiz-stats': { request: undefined; response: QuizStats }
  /** Preview (like plans:preview) of review blocks before an exam milestone. */
  'plans:quiz-review-plan': { request: { milestoneId: string }; response: PlanPreviewResponse }
  'plans:weekly-replan': { request: { weekStart?: string } | undefined; response: ReplanResult }

  /** Phone sync (P8): switch, pairing code (valid 5 min) and paired phones. */
  'phone:status': { request: undefined; response: PhoneStatus }
  'phone:set-enabled': { request: { enabled: boolean }; response: PhoneStatus }
  'phone:new-code': { request: undefined; response: PhoneStatus }
  'phone:revoke': { request: { id: string }; response: PhoneStatus }

  /** Garmin watch API (P9). The key is returned only by `watch:new-key`, once; there is no read channel (BR-05). */
  'watch:status': { request: undefined; response: WatchStatus }
  'watch:new-key': { request: undefined; response: { key: string; status: WatchStatus } }
}

export type IpcChannel = keyof IpcContract
export type IpcRequest<C extends IpcChannel> = IpcContract[C]['request']
export type IpcResponse<C extends IpcChannel> = IpcContract[C]['response']

/** Whitelist used by the preload bridge; derived from CHANNELS so the two cannot drift. */
export const ALL_CHANNELS: readonly string[] = Object.values(CHANNELS).flatMap((group) => Object.values(group))

/** One-way events, main -> renderer (`webContents.send`). */
export const EVENTS = {
  dataChanged: 'data:changed',
} as const

export interface EventContract {
  'data:changed': DataChange
}
export type AosEvent = keyof EventContract

/** Allow-list used by the preload bridge. */
export const ALL_EVENTS: readonly string[] = Object.values(EVENTS)

/** The only object the preload exposes on `window.aos`. */
export interface AosApi {
  invoke<C extends IpcChannel>(channel: C, payload?: IpcRequest<C>): Promise<IpcResponse<C>>
  /** Subscribes to a main-process event; returns the unsubscribe function. */
  on<E extends AosEvent>(event: E, callback: (payload: EventContract[E]) => void): () => void
}
