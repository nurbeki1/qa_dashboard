import { NextRequest, NextResponse } from 'next/server'
import Anthropic from '@anthropic-ai/sdk'

const QA_LEAD = 'Нұрбек Әбіласан'

const QA_TEAM = [
  'Тілеужан Сайранбек',
  'Калзабек Рахат',
  'Naukan Alpamys',
  'Bakdaulet Zhaparov',
]

/* ─── Helpers ─────────────────────────────────────────────── */

function normalizeStatus(s: string): 'To Do' | 'In Progress' | 'Done' {
  const l = s.toLowerCase()
  if (l.includes('готово') || l.includes('done') || l.includes('closed') || l.includes('cancelled')) return 'Done'
  if (l.includes('работе') || l.includes('in progress') || l.includes('progress')) return 'In Progress'
  return 'To Do'
}

function workingDaysSince(dateStr: string, currentDate: string): number {
  if (!dateStr) return 0
  try {
    const start = new Date(dateStr)
    const end = new Date(currentDate + 'T23:59:59Z')
    if (isNaN(start.getTime())) return 0
    let days = 0
    const cur = new Date(start)
    while (cur <= end) {
      cur.setDate(cur.getDate() + 1)
      const dow = cur.getDay()
      if (dow !== 0 && dow !== 6 && cur <= end) days++
    }
    return Math.max(0, days)
  } catch { return 0 }
}

// daysInStatus only makes sense for In Progress tasks
function daysInCurrentStatus(status: 'To Do' | 'In Progress' | 'Done', dateStr: string, currentDate: string): number {
  if (status !== 'In Progress') return 0
  return workingDaysSince(dateStr, currentDate)
}

type StepKey =
  | 'pm_task' | 'back_api' | 'qa_test_cases'
  | 'back_deploy_preprod' | 'front_deploy_preprod' | 'qa_test_preprod'
  | 'back_deploy_prod' | 'front_deploy_prod' | 'qa_test_prod'

const PIPELINE_ORDER: StepKey[] = [
  'pm_task', 'back_api', 'qa_test_cases',
  'back_deploy_preprod', 'front_deploy_preprod', 'qa_test_preprod',
  'back_deploy_prod', 'front_deploy_prod', 'qa_test_prod',
]

const STEP_META: Record<StepKey, { name: string; type: 'pm' | 'back' | 'front' | 'qa' }> = {
  pm_task:              { name: 'PM task',            type: 'pm' },
  back_api:             { name: "BACK API'S",          type: 'back' },
  qa_test_cases:        { name: 'Test cases',          type: 'qa' },
  back_deploy_preprod:  { name: 'BACK deploy preprod', type: 'back' },
  front_deploy_preprod: { name: 'FRONT deploy preprod',type: 'front' },
  qa_test_preprod:      { name: 'Test preprod',        type: 'qa' },
  back_deploy_prod:     { name: 'BACK deploy prod',    type: 'back' },
  front_deploy_prod:    { name: 'FRONT deploy prod',   type: 'front' },
  qa_test_prod:         { name: 'Test prod',           type: 'qa' },
}

function matchStep(summary: string): StepKey | null {
  const s = summary.toLowerCase()
  if (s.includes('[pm]')) return 'pm_task'
  if (s.includes('[qa]') && (s.includes('test case') || s.includes('тест-кейс') || s.includes('тест кейс'))) return 'qa_test_cases'
  if (s.includes('[qa]') && s.includes('preprod')) return 'qa_test_preprod'
  if (s.includes('[qa]') && s.includes('prod')) return 'qa_test_prod'
  if (s.includes('[back]') && (s.includes("api's") || s.includes('api') && !s.includes('deploy') && !s.includes('preprod') && !s.includes(' prod'))) return 'back_api'
  if (s.includes('[back]') && s.includes('preprod')) return 'back_deploy_preprod'
  if (s.includes('[front]') && s.includes('preprod')) return 'front_deploy_preprod'
  if (s.includes('[back]') && s.includes('prod') && !s.includes('preprod')) return 'back_deploy_prod'
  if (s.includes('[front]') && s.includes('prod') && !s.includes('preprod')) return 'front_deploy_prod'
  return null
}

function isQATeamMember(name: string | null): boolean {
  if (!name) return false
  const n = name.toLowerCase()
  return QA_TEAM.some(m => {
    const parts = m.toLowerCase().split(/\s+/)
    return parts.some(p => p.length > 3 && n.includes(p))
  })
}

function getQATeamMember(name: string | null): string | null {
  if (!name) return null
  const n = name.toLowerCase()
  for (const m of QA_TEAM) {
    const parts = m.toLowerCase().split(/\s+/)
    if (parts.some(p => p.length > 3 && n.includes(p))) return m
  }
  return null
}

interface Subtask {
  key: string
  summary: string
  status: string
  assignee: string | null
  updated: string
}

interface Issue {
  key: string
  summary: string
  status: string
  assignee: string | null
  issueType: string
  created: string
  updated: string
  subtasks: Subtask[]
}

interface PipelineStep {
  step: StepKey
  name: string
  key: string | null
  status: 'To Do' | 'In Progress' | 'Done'
  daysInStatus: number
  type: 'pm' | 'back' | 'front' | 'qa'
  alert: boolean
  alertMsg: string
}

function buildPipeline(subtasks: Subtask[], currentDate: string): PipelineStep[] {
  // Map subtask to step
  const stepMap = new Map<StepKey, Subtask>()
  for (const st of subtasks) {
    const step = matchStep(st.summary)
    if (step && !stepMap.has(step)) stepMap.set(step, st)
  }

  const pipeline: PipelineStep[] = PIPELINE_ORDER.map(stepKey => {
    const meta = STEP_META[stepKey]
    const st = stepMap.get(stepKey)
    const status = st ? normalizeStatus(st.status) : 'To Do'
    const daysInStatus = st ? daysInCurrentStatus(status, st.updated, currentDate) : 0
    return {
      step: stepKey,
      name: meta.name,
      key: st?.key ?? null,
      status,
      daysInStatus,
      type: meta.type,
      alert: false,
      alertMsg: '',
    }
  })

  // Compute alerts
  const get = (stepKey: StepKey) => pipeline.find(p => p.step === stepKey)!

  const qaTC = get('qa_test_cases')
  const backPP = get('back_deploy_preprod')
  const frontPP = get('front_deploy_preprod')
  const qaTP = get('qa_test_preprod')
  const backProd = get('back_deploy_prod')
  const frontProd = get('front_deploy_prod')
  const qaTD = get('qa_test_prod')
  const backApi = get('back_api')
  const pm = get('pm_task')

  if (qaTC.status === 'In Progress' && qaTC.daysInStatus >= 1) {
    qaTC.alert = true
    qaTC.alertMsg = `Test cases в работе уже ${qaTC.daysInStatus} дн. — норма 1 день`
  }
  if (qaTP.status === 'In Progress' && (backPP.status !== 'Done' || frontPP.status !== 'Done')) {
    qaTP.alert = true
    qaTP.alertMsg = 'Test preprod начат, но деплой на preprod ещё не Done'
  }
  if (qaTD.status === 'In Progress' && (backProd.status !== 'Done' || frontProd.status !== 'Done')) {
    qaTD.alert = true
    qaTD.alertMsg = 'Test prod начат, но деплой на prod ещё не Done'
  }

  // canWriteTC / canTestPreprod / canTestProd flags (attached to step for reference)
  void backApi; void pm; void backPP; void frontPP; void backProd; void frontProd

  return pipeline
}

function storyCanWriteTC(pipeline: PipelineStep[]): boolean {
  const get = (s: StepKey) => pipeline.find(p => p.step === s)
  const pm = get('pm_task')
  const ba = get('back_api')
  const tc = get('qa_test_cases')
  return (pm ? pm.status === 'Done' : true) && ba?.status === 'Done' && tc?.status === 'To Do'
}

function storyCanTestPreprod(pipeline: PipelineStep[]): boolean {
  const get = (s: StepKey) => pipeline.find(p => p.step === s)
  return get('back_deploy_preprod')?.status === 'Done'
    && get('front_deploy_preprod')?.status === 'Done'
    && get('qa_test_preprod')?.status === 'To Do'
}

function storyCanTestProd(pipeline: PipelineStep[]): boolean {
  const get = (s: StepKey) => pipeline.find(p => p.step === s)
  return get('back_deploy_prod')?.status === 'Done'
    && get('front_deploy_prod')?.status === 'Done'
    && get('qa_test_prod')?.status === 'To Do'
}

/* ─── Main handler ────────────────────────────────────────── */

export async function POST(req: NextRequest) {
  try {
    if (!process.env.ANTHROPIC_API_KEY) {
      return NextResponse.json({ error: 'ANTHROPIC_API_KEY is not set' }, { status: 500 })
    }

    const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })
    const { sprint, issues, currentDate, yesterdayDate } = await req.json()
    const allIssues = issues as Issue[]

    // ── Pre-process everything in JS ─────────────────────────

    // Block 1: activity yesterday
    const block1_activity = allIssues
      .filter(i => i.updated >= yesterdayDate + 'T00:00:00.000Z')
      .map(i => ({
        key: i.key,
        summary: i.summary,
        assignee: i.assignee,
        status: i.status,
        hasTC: i.subtasks.some(st => matchStep(st.summary) === 'qa_test_cases' && normalizeStatus(st.status) === 'Done'),
        updatedYesterday: true,
      }))


    // Use all parent issues (already filtered in jira route — subtasks excluded)
    const stories = allIssues

    // Build pipeline for each story
    const storyPipelines = stories.map(story => {
      const pipeline = buildPipeline(story.subtasks, currentDate)
      return { story, pipeline }
    })

    // Block 2: problems — QA step In Progress > 3 working days
    const block2_problems = storyPipelines
      .filter(({ pipeline }) =>
        pipeline.some(p => p.type === 'qa' && p.status === 'In Progress' && p.daysInStatus > 3)
      )
      .map(({ story, pipeline }) => {
        const worst = pipeline
          .filter(p => p.type === 'qa' && p.status === 'In Progress')
          .sort((a, b) => b.daysInStatus - a.daysInStatus)[0]
        return {
          key: story.key,
          summary: story.summary,
          daysInStatus: worst?.daysInStatus ?? 0,
          openSubtasks: story.subtasks.filter(st => normalizeStatus(st.status) !== 'Done').length,
          assignee: story.assignee,
        }
      })

    // Block 3: planning — QA Test cases To Do AND prerequisites not ready
    const block3_planning = storyPipelines
      .filter(({ pipeline }) => {
        const tc = pipeline.find(p => p.step === 'qa_test_cases')
        const ba = pipeline.find(p => p.step === 'back_api')
        const pm = pipeline.find(p => p.step === 'pm_task')
        return tc?.status === 'To Do' && (ba?.status !== 'Done' || (pm?.key && pm?.status !== 'Done'))
      })
      .map(({ story, pipeline }) => {
        const ba = pipeline.find(p => p.step === 'back_api')
        const pm = pipeline.find(p => p.step === 'pm_task')
        const waiting = []
        if (pm?.key && pm.status !== 'Done') waiting.push('[PM] task')
        if (ba?.status !== 'Done') waiting.push('[BACK] API')
        return {
          key: story.key,
          summary: story.summary,
          status: story.status,
          readinessComment: `Ждём: ${waiting.join(', ')}`,
        }
      })

    // Debug: log all stories with their story-level and QA subtask-level assignees
    console.log('[analyze] All stories in sprint:')
    for (const { story } of storyPipelines) {
      const qaSubtasks = story.subtasks.filter(st => { const s = matchStep(st.summary); return s && STEP_META[s].type === 'qa' })
      const qaAssignees = qaSubtasks.map(st => `${st.summary.slice(0, 30)} → ${st.assignee ?? 'null'}`)
      console.log(`  ${story.key} | story.assignee=${story.assignee ?? 'null'} | QA subtasks=[${qaAssignees.join('; ')}]`)
    }

    // Block 4: count active Stories per tester
    // Priority: subtask assignee → story assignee (since QA subtasks often not individually assigned)
    const taskCountMap = new Map<string, number>(QA_TEAM.map(n => [n, 0]))
    for (const { story, pipeline } of storyPipelines) {
      const storyDone = pipeline.find(p => p.step === 'qa_test_prod')?.status === 'Done'
      if (storyDone) continue
      // Skip stories with no QA subtasks
      const hasQA = story.subtasks.some(st => { const s = matchStep(st.summary); return s && STEP_META[s].type === 'qa' })
      if (!hasQA) continue

      // Try subtask-level assignee first
      const assignedMembers = new Set<string>()
      for (const sub of story.subtasks) {
        const step = matchStep(sub.summary)
        if (!step || STEP_META[step].type !== 'qa') continue
        const member = getQATeamMember(sub.assignee)
        if (member) assignedMembers.add(member)
      }
      // Fallback: use story assignee
      if (assignedMembers.size === 0) {
        const member = getQATeamMember(story.assignee)
        if (member) assignedMembers.add(member)
      }
      for (const member of assignedMembers) {
        taskCountMap.set(member, (taskCountMap.get(member) ?? 0) + 1)
      }
    }
    const block4_resources = QA_TEAM.map(name => ({
      name,
      activeTasks: taskCountMap.get(name) ?? 0,
      recommendation: '',
    }))

    // Helper: build stories for a given person name
    // withStoryAssigneeFallback: also match if story.assignee matches when no subtask-level match
    function buildMemberStories(memberName: string, withStoryAssigneeFallback = false) {
      const memberStories: Array<{
        key: string; summary: string
        pipeline: PipelineStep[]
        canWriteTC: boolean; canTestPreprod: boolean; canTestProd: boolean
        statusComment: string; nextBlocker: string
      }> = []

      for (const { story, pipeline } of storyPipelines) {
        const hasQA = story.subtasks.some(st => { const s = matchStep(st.summary); return s && STEP_META[s].type === 'qa' })
        if (!hasQA) continue

        const qaSubtaskAssignees = story.subtasks
          .filter(st => { const s = matchStep(st.summary); return s && STEP_META[s].type === 'qa' })
          .map(st => st.assignee?.toLowerCase())
          .filter(Boolean)

        const nameParts = memberName.toLowerCase().split(/\s+/).filter(p => p.length > 3)
        const subtaskMatch = qaSubtaskAssignees.some(a =>
          nameParts.some(p => a!.includes(p))
        )
        const storyAssigneeMatch = withStoryAssigneeFallback && !subtaskMatch && (() => {
          const sa = story.assignee?.toLowerCase() ?? ''
          return nameParts.some(p => sa.includes(p))
        })()
        const belongsToMember = subtaskMatch || storyAssigneeMatch
        if (!belongsToMember) continue

        const canWriteTC = storyCanWriteTC(pipeline)
        const canTestPreprod = storyCanTestPreprod(pipeline)
        const canTestProd = storyCanTestProd(pipeline)

        const get = (s: StepKey) => pipeline.find(p => p.step === s)!
        let statusComment = ''
        let nextBlocker = ''

        if (canTestProd) { statusComment = 'Можно тестировать на prod' }
        else if (canTestPreprod) { statusComment = 'Можно тестировать на preprod' }
        else if (canWriteTC) { statusComment = 'Можно писать тест-кейсы' }
        else if (get('qa_test_prod').status === 'In Progress') { statusComment = 'Тестирование prod в работе'; nextBlocker = get('qa_test_prod').alertMsg }
        else if (get('qa_test_preprod').status === 'In Progress') { statusComment = 'Тестирование preprod в работе'; nextBlocker = get('qa_test_preprod').alertMsg }
        else if (get('qa_test_cases').status === 'In Progress') { statusComment = 'Пишет тест-кейсы'; nextBlocker = get('qa_test_cases').alertMsg }
        else {
          const waiting: string[] = []
          if (get('pm_task').key && get('pm_task').status !== 'Done') waiting.push('[PM] task')
          if (get('back_api').key && get('back_api').status !== 'Done') waiting.push("[BACK] API'S")
          else if (!get('back_api').key) waiting.push("[BACK] API'S (нет задачи)")
          statusComment = waiting.length ? `Ждёт: ${waiting.slice(0, 2).join(', ')}` : 'Ожидание следующего этапа'
          nextBlocker = waiting[0] ?? ''
        }

        memberStories.push({ key: story.key, summary: story.summary, pipeline, canWriteTC, canTestPreprod, canTestProd, statusComment, nextBlocker })
      }
      return memberStories
    }

    // Block 5: QA team grouped by tester
    // withStoryAssigneeFallback=true: if [QA] subtasks exist but none assigned at subtask level,
    // fall back to story-level assignee (covers cases where subtasks are unassigned)
    const block5_qa_team = QA_TEAM.map(memberName => ({
      name: memberName,
      stories: buildMemberStories(memberName, true),
    }))

    // Lead's own stories (like a tester card)
    const block5_lead_stories = buildMemberStories(QA_LEAD, true)

    // Block 6: ready for action
    const block6_ready_for_action = {
      canWriteTC: storyPipelines
        .filter(({ pipeline }) => storyCanWriteTC(pipeline))
        .map(({ story, pipeline }) => ({
          key: story.key, summary: story.summary, assignee: story.assignee, status: story.status,
          daysInStatus: pipeline.find(p => p.step === 'back_api')?.daysInStatus ?? 0,
        }))
        .sort((a, b) => b.daysInStatus - a.daysInStatus),
      canTestPreprod: storyPipelines
        .filter(({ pipeline }) => storyCanTestPreprod(pipeline))
        .map(({ story, pipeline }) => ({
          key: story.key, summary: story.summary, assignee: story.assignee,
          daysInStatus: pipeline.find(p => p.step === 'back_deploy_preprod')?.daysInStatus ?? 0,
        })),
      canTestProd: storyPipelines
        .filter(({ pipeline }) => storyCanTestProd(pipeline))
        .map(({ story, pipeline }) => ({
          key: story.key, summary: story.summary, assignee: story.assignee,
          daysInStatus: pipeline.find(p => p.step === 'back_deploy_prod')?.daysInStatus ?? 0,
        })),
    }

    // Block 7: lead view — stories where neither QA subtasks NOR the story itself is assigned to QA_TEAM
    const block7_new_stories = storyPipelines
      .filter(({ story, pipeline }) => {
        const qaSubtasks = story.subtasks.filter(st => { const s = matchStep(st.summary); return s && STEP_META[s].type === 'qa' })
        if (qaSubtasks.length === 0) return false
        // Already done — skip
        if (pipeline.find(p => p.step === 'qa_test_prod')?.status === 'Done') return false
        // If any QA subtask is assigned to a team member → distributed
        if (qaSubtasks.some(st => isQATeamMember(st.assignee))) return false
        // If story itself is assigned to a team member → distributed
        if (isQATeamMember(story.assignee)) return false
        // Not distributed to any tester
        return true
      })
      .map(({ story }) => ({
        key: story.key,
        summary: story.summary,
        assignee: story.assignee,
        status: story.status,
        created: story.created,
        jiraUrl: `https://juz.atlassian.net/browse/${story.key}`,
      }))

    // Summary
    const summary = {
      total: allIssues.length,
      inTesting: storyPipelines.filter(({ pipeline }) =>
        pipeline.some(p => p.type === 'qa' && p.status === 'In Progress')
      ).length,
      readyForTesting: block6_ready_for_action.canTestPreprod.length,
      readyForTC: block6_ready_for_action.canWriteTC.length,
      done: storyPipelines.filter(({ pipeline }) =>
        pipeline.find(p => p.step === 'qa_test_prod')?.status === 'Done'
      ).length,
      overdue: block2_problems.length,
    }

    // ── Ask Claude only for text commentary ─────────────────

    // Compact context for Claude
    const aiContext = {
      sprint,
      qaTeam: QA_TEAM,
      qaLead: QA_LEAD,
      resources: block4_resources.map(r => ({ name: r.name, activeTasks: r.activeTasks })),
      unassignedStories: block7_new_stories.map(s => ({ key: s.key, summary: s.summary })),
      problems: block2_problems.map(p => ({ key: p.key, summary: p.summary, daysInStatus: p.daysInStatus })),
    }

    const aiPrompt = `Ты QA Lead Assistant. Верни ТОЛЬКО валидный JSON без markdown.

Данные:
${JSON.stringify(aiContext)}

Верни JSON:
{
  "block4_recommendation": "1-2 предложения: кто свободен, кому дать незаргруженные сторис",
  "block2_analysis": [
    { "key": "DV-X", "advice": "краткий совет что делать (1 предложение)" }
  ],
  "block7_assignments": [
    { "storyKey": "DV-X", "storySummary": "...", "suggestedAssignee": "имя из qaTeam (кто наименее загружен)", "reason": "наименее загружен (N задач)" }
  ]
}`

    let aiResult: {
      block4_recommendation?: string
      block2_analysis?: Array<{ key: string; advice: string }>
      block7_assignments?: Array<{ storyKey: string; storySummary: string; suggestedAssignee: string; reason: string }>
    } = {}

    try {
      const message = await client.messages.create({
        model: 'claude-sonnet-4-6',
        max_tokens: 1500,
        messages: [{ role: 'user', content: aiPrompt }],
      })
      const text = message.content[0].type === 'text' ? message.content[0].text : ''
      const match = text.match(/\{[\s\S]*\}/)
      if (match) aiResult = JSON.parse(match[0])
    } catch (e) {
      console.error('[analyze] Claude call failed:', e)
    }

    // ── Merge & return ───────────────────────────────────────

    return NextResponse.json({
      lastUpdated: new Date().toISOString(),
      sprint,
      summary,
      block1_activity,
      block2_problems: block2_problems.map(p => ({
        ...p,
        advice: aiResult.block2_analysis?.find(a => a.key === p.key)?.advice ?? '',
      })),
      block3_planning,
      block4_resources: block4_resources.map(r => ({ ...r, recommendation: '' })),
      block4_recommendation: aiResult.block4_recommendation ?? '',
      block5_qa_team,
      block5_lead_stories,
      block6_ready_for_action,
      block7_lead_view: {
        newStories: block7_new_stories,
        unassignedQA: block7_new_stories,
        assignments: aiResult.block7_assignments ?? block7_new_stories.map(s => {
          const least = [...block4_resources].sort((a, b) => a.activeTasks - b.activeTasks)[0]
          return {
            storyKey: s.key,
            storySummary: s.summary,
            suggestedAssignee: least?.name ?? QA_TEAM[0],
            reason: `наименее загружен (${least?.activeTasks ?? 0} задач)`,
          }
        }),
      },
    })
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err)
    console.error('[/api/analyze]', message)
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
