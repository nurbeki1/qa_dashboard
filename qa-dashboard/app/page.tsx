'use client'

import { useState, useEffect } from 'react'

/* ─── Types ─────────────────────────────────────────────────── */

interface Summary {
  total: number
  inTesting: number
  readyForTesting: number
  readyForTC: number
  done: number
  overdue: number
}

interface ActivityItem {
  key: string
  summary: string
  assignee: string
  status: string
  hasTC: boolean
  updatedYesterday: boolean
}

interface ProblemItem {
  key: string
  summary: string
  daysInStatus: number
  openSubtasks: number
  assignee: string
}

interface PlanningItem {
  key: string
  summary: string
  status: string
  readinessComment: string
}

interface ResourceItem {
  name: string
  activeTasks: number
  recommendation: string
}

interface PipelineStep {
  step: string
  name: string
  key: string | null
  status: string
  daysInStatus: number
  type: 'pm' | 'back' | 'front' | 'qa'
  alert?: boolean
  alertMsg?: string
}

interface QAStory {
  key: string
  summary: string
  pipeline: PipelineStep[]
  canWriteTC: boolean
  canTestPreprod: boolean
  canTestProd: boolean
  statusComment: string
  nextBlocker?: string
}

interface QATeamMember {
  name: string
  stories: QAStory[]
}

interface ActionItem {
  key: string
  summary: string
  assignee: string
  status: string
  daysInStatus: number
  testType?: string
}

interface LeadStory {
  key: string
  summary: string
  assignee: string | null
  status: string
  created: string
  jiraUrl: string
}

interface LeadAssignment {
  storyKey: string
  storySummary: string
  suggestedAssignee: string
  reason: string
}

interface DashboardData {
  lastUpdated: string
  sprint: string
  summary: Summary
  block1_activity: ActivityItem[]
  block2_problems: ProblemItem[]
  block3_planning: PlanningItem[]
  block4_resources: ResourceItem[]
  block4_recommendation: string
  block5_qa_team: QATeamMember[]
  block5_lead_stories?: QAStory[]
  block6_ready_for_action: {
    canWriteTC: ActionItem[]
    canTestPreprod: ActionItem[]
    canTestProd: ActionItem[]
  }
  block7_lead_view?: {
    newStories: LeadStory[]
    unassignedQA: LeadStory[]
    assignments: LeadAssignment[]
  }
}

const QA_LEAD_DISPLAY = 'Нұрбек Әбіласан'

/* ─── Helpers ───────────────────────────────────────────────── */

function getStatusClass(status: string): string {
  const s = status.toLowerCase()
  if (s.includes('done') || s.includes('closed') || s.includes('cancelled')) return 'badge-success'
  if (s.includes('ready for testing')) return 'badge-success'
  if (s.includes('testing')) return 'badge-accent'
  if (s.includes('in progress')) return 'badge-warning'
  if (s.includes('blocked')) return 'badge-danger'
  return 'badge-default'
}

function jiraUrl(key: string) {
  return `https://juz.atlassian.net/browse/${key}`
}

function getSubtaskClass(status: string): string {
  const s = status.toLowerCase()
  if (s.includes('done') || s.includes('готово')) return 'done'
  if (s.includes('progress') || s.includes('работе')) return 'active'
  return 'todo'
}

function DaysChip({ days }: { days: number }) {
  const cls = days === 0 ? 'days-chip-ok' : days <= 2 ? 'days-chip-warn' : 'days-chip-danger'
  return (
    <span className={`days-chip ${cls}`}>
      {days === 0 ? 'сегодня' : `${days} дн.`}
    </span>
  )
}

/* ─── Skeleton ──────────────────────────────────────────────── */

function SkeletonView() {
  return (
    <main className="main-content">
      <div className="stat-cards">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="stat-card skeleton-card">
            <div className="skeleton skeleton-num" />
            <div className="skeleton skeleton-label" />
          </div>
        ))}
      </div>
      {[1, 2, 3, 4, 5, 6].map((i) => (
        <section key={i} className="block">
          <div className="skeleton skeleton-title" />
          <div className="skeleton skeleton-row" />
          <div className="skeleton skeleton-row" />
          <div className="skeleton skeleton-row" />
        </section>
      ))}
    </main>
  )
}

/* ─── Connect screen ────────────────────────────────────────── */

function ConnectScreen({ error }: { error?: string }) {
  return (
    <div className="empty-dashboard">
      <div className="empty-icon">🔐</div>
      <div className="empty-text">Требуется авторизация в Jira</div>
      {error && <div className="error-banner" style={{ maxWidth: 480, textAlign: 'center' }}>{error}</div>}
      <a href="/api/auth/jira" className="refresh-btn-lg">🔗 Войти через Atlassian</a>
    </div>
  )
}

/* ─── Main Dashboard ────────────────────────────────────────── */

export default function Dashboard() {
  const [data, setData] = useState<DashboardData | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sprintName, setSprintName] = useState('')
  const [authenticated, setAuthenticated] = useState<boolean | null>(null)

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const authError = params.get('auth_error')
    if (authError) {
      setError(`Ошибка авторизации: ${authError}`)
      window.history.replaceState({}, '', '/')
    }
    fetch('/api/auth/status')
      .then((r) => r.json())
      .then((d) => setAuthenticated(d.authenticated))
      .catch(() => setAuthenticated(false))
  }, [])

  const maxTasks =
    data && data.block4_resources.length > 0
      ? Math.max(1, ...data.block4_resources.map((p) => p.activeTasks))
      : 1

  const fetchData = async () => {
    setLoading(true)
    setError(null)
    try {
      const jiraRes = await fetch('/api/jira')
      const jiraJson = await jiraRes.json()
      if (jiraRes.status === 401) { window.location.href = jiraJson.loginUrl || '/api/auth/jira'; return }
      if (!jiraRes.ok) throw new Error(jiraJson.error || 'Ошибка Jira API')
      setSprintName(jiraJson.sprint || '')

      const now = new Date()
      const yesterday = new Date(now)
      yesterday.setDate(yesterday.getDate() - 1)

      const analyzeRes = await fetch('/api/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sprint: jiraJson.sprint,
          issues: jiraJson.issues,
          currentDate: now.toISOString().split('T')[0],
          yesterdayDate: yesterday.toISOString().split('T')[0],
        }),
      })
      const analyzeJson = await analyzeRes.json()
      if (!analyzeRes.ok) throw new Error(analyzeJson.error || 'Ошибка анализа')
      setData(analyzeJson)
      if (analyzeJson.sprint) setSprintName(analyzeJson.sprint)
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }

  const today = new Date().toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' })

  if (authenticated === null) {
    return <div className="dashboard"><header className="header"><div className="logo">QA Dashboard</div></header><SkeletonView /></div>
  }
  if (!authenticated) {
    return <div className="dashboard"><header className="header"><div className="logo">QA Dashboard</div></header><ConnectScreen error={error || undefined} /></div>
  }

  return (
    <div className="dashboard">

      {/* ══ HEADER ══ */}
      <header className="header">
        <div className="logo">QA Dashboard</div>
        <div className="sprint-label">{sprintName || '—'}</div>
        <div className="header-right">
          <span className="date">{today}</span>
          <button className={`refresh-btn${loading ? ' loading' : ''}`} onClick={fetchData} disabled={loading}>
            <span className={`spinner-icon${loading ? ' spin' : ''}`}>↻</span>
            Обновить
          </button>
          <a href="/api/auth/jira" className="logout-btn" title="Переавторизоваться">🔗</a>
        </div>
      </header>

      {error && <div className="error-banner">⚠ {error}</div>}

      {loading ? <SkeletonView /> : data ? (
        <main className="main-content">

          {/* ── Stat cards ── */}
          <div className="stat-cards">
            <div className="stat-card stat-total">
              <div className="stat-value">{data.summary.total}</div>
              <div className="stat-label">Всего задач</div>
            </div>
            <div className="stat-card stat-testing">
              <div className="stat-value">{data.summary.inTesting}</div>
              <div className="stat-label">In Testing</div>
            </div>
            <div className="stat-card stat-ready">
              <div className="stat-value">{data.summary.readyForTesting}</div>
              <div className="stat-label">Ready for Testing</div>
            </div>
            <div className="stat-card stat-overdue">
              <div className="stat-value">{data.summary.overdue}</div>
              <div className="stat-label">⚠️ Просрочено</div>
            </div>
          </div>

          {/* ══ BLOCK 7 — Lead view (Нұрбек Әбіласан) ══ */}
          {data.block7_lead_view ? (
            <section className="block fade-in lead-block">
              <h2 className="block-title">👑 Team Lead — Нұрбек Әбіласан</h2>

              {/* Новые / неназначенные сторис */}
              {data.block7_lead_view.newStories?.length > 0 ? (
                <div className="lead-section">
                  <div className="lead-section-title">📋 Не распределены тестерам — назначь QA</div>
                  <div className="lead-stories">
                    {data.block7_lead_view.newStories.map((s) => (
                      <div className="lead-story-row" key={s.key}>
                        <a href={s.jiraUrl || jiraUrl(s.key)} target="_blank" rel="noreferrer" className="task-key">{s.key}</a>
                        <span className="lead-story-summary">{s.summary}</span>
                        <span className={`badge ${getStatusClass(s.status)}`}>{s.status}</span>
                        {!s.assignee && <span className="lead-unassigned-badge">Не назначен</span>}
                        {s.assignee && <span className="lead-assignee">{s.assignee}</span>}
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="lead-section">
                  <div className="lead-section-title">📋 Не распределены тестерам</div>
                  <div className="empty-state" style={{ padding: '16px', textAlign: 'left' }}>Все сторис уже распределены тестерам ✓</div>
                </div>
              )}

              {/* Lead's own story card (like other testers) */}
              {data.block5_lead_stories !== undefined && (
                <div className="lead-section">
                  <div className="lead-section-title">🧪 Мои задачи (как тестировщик)</div>
                  {data.block5_lead_stories.length === 0 ? (
                    <div className="empty-state" style={{ padding: '16px', textAlign: 'left' }}>Нет назначенных QA-задач</div>
                  ) : (
                    <div className="qa-member-card" style={{ marginTop: 8 }}>
                      <div className="qa-member-header">
                        <div className="qa-member-avatar">НӘ</div>
                        <div>
                          <div className="qa-member-name">{QA_LEAD_DISPLAY}</div>
                          <div className="qa-member-count">
                            {data.block5_lead_stories.length} {data.block5_lead_stories.length === 1 ? 'story' : 'stories'}
                          </div>
                        </div>
                      </div>
                      <div className="qa-stories">
                        {data.block5_lead_stories.map((story) => (
                          <div className="qa-story-item" key={story.key}>
                            <div className="qa-story-top">
                              <a href={jiraUrl(story.key)} target="_blank" rel="noreferrer" className="task-key">{story.key}</a>
                              <div className="qa-story-badges">
                                {story.canTestProd     && <span className="mini-badge mini-prod">prod</span>}
                                {story.canTestPreprod  && <span className="mini-badge mini-test">preprod</span>}
                                {story.canWriteTC      && <span className="mini-badge mini-tc">ТК</span>}
                              </div>
                            </div>
                            <div className="qa-story-summary">{story.summary}</div>
                            <div className="qa-pipeline">
                              {(story.pipeline || []).map((step, idx) => {
                                const statusCls = getSubtaskClass(step.status)
                                return (
                                  <div
                                    key={step.step + idx}
                                    className={`qa-pipe-step qa-pipe-${statusCls} qa-pipe-type-${step.type}${step.alert ? ' qa-pipe-alert' : ''}`}
                                  >
                                    {step.key ? (
                                      <a href={jiraUrl(step.key)} target="_blank" rel="noreferrer" className="qa-pipe-key">{step.key}</a>
                                    ) : (
                                      <span className="qa-pipe-key qa-pipe-key-null">—</span>
                                    )}
                                    <span className={`qa-pipe-type-dot qa-dot-${step.type}`} title={step.type} />
                                    <span className="qa-pipe-name">{step.name}</span>
                                    <span className="qa-pipe-status">{step.status}</span>
                                    {step.daysInStatus > 0 && <DaysChip days={step.daysInStatus} />}
                                    {step.alert && step.alertMsg && (
                                      <span className="qa-pipe-alert-icon" title={step.alertMsg}>⚠</span>
                                    )}
                                  </div>
                                )
                              })}
                            </div>
                            {story.statusComment && (
                              <div className="qa-story-comment">→ {story.statusComment}</div>
                            )}
                            {story.nextBlocker && (
                              <div className="qa-story-blocker">🚧 {story.nextBlocker}</div>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Рекомендации по назначению */}
              {data.block7_lead_view.assignments?.length > 0 && (
                <div className="lead-section">
                  <div className="lead-section-title">💡 Рекомендации по назначению</div>
                  <div className="lead-assignments">
                    {data.block7_lead_view.assignments.map((a) => (
                      <div className="lead-assignment-card" key={a.storyKey}>
                        <div className="lead-assign-top">
                          <a href={jiraUrl(a.storyKey)} target="_blank" rel="noreferrer" className="task-key">{a.storyKey}</a>
                          <span className="lead-arrow">→</span>
                          <span className="lead-assignee-suggest">{a.suggestedAssignee}</span>
                        </div>
                        <div className="lead-assign-summary">{a.storySummary}</div>
                        <div className="lead-assign-reason">{a.reason}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>
          ) : null}

          {/* ══ BLOCK 6 — Ready for action (вверху, самое важное) ══ */}
          {data.block6_ready_for_action && (() => {
            const b6 = data.block6_ready_for_action
            const total = (b6.canWriteTC?.length ?? 0) + (b6.canTestPreprod?.length ?? 0) + (b6.canTestProd?.length ?? 0)
            if (total === 0) return null
            return (
              <section className="block fade-in action-block">
                <h2 className="block-title">🚀 Что делать прямо сейчас</h2>
                <div className="action-columns-3">

                  {/* Можно писать ТК */}
                  <div className="action-col">
                    <div className="action-col-header action-tc">
                      <span>📝 Писать ТК</span>
                      <span className="action-count">{b6.canWriteTC?.length ?? 0}</span>
                    </div>
                    {!b6.canWriteTC?.length ? (
                      <div className="empty-state" style={{ padding: '16px' }}>Нет задач</div>
                    ) : b6.canWriteTC.map((item) => (
                      <div className="action-item" key={item.key}>
                        <div className="action-item-top">
                          <a href={jiraUrl(item.key)} target="_blank" rel="noreferrer" className="task-key">{item.key}</a>
                          <DaysChip days={item.daysInStatus} />
                        </div>
                        <div className="action-item-summary">{item.summary}</div>
                        <div className="action-item-meta">{item.assignee || '—'}</div>
                      </div>
                    ))}
                  </div>

                  {/* Можно тестировать preprod */}
                  <div className="action-col">
                    <div className="action-col-header action-preprod">
                      <span>🔬 Test Preprod</span>
                      <span className="action-count">{b6.canTestPreprod?.length ?? 0}</span>
                    </div>
                    {!b6.canTestPreprod?.length ? (
                      <div className="empty-state" style={{ padding: '16px' }}>Нет задач</div>
                    ) : b6.canTestPreprod.map((item) => (
                      <div className="action-item" key={item.key}>
                        <div className="action-item-top">
                          <a href={jiraUrl(item.key)} target="_blank" rel="noreferrer" className="task-key">{item.key}</a>
                          <DaysChip days={item.daysInStatus} />
                        </div>
                        <div className="action-item-summary">{item.summary}</div>
                        <div className="action-item-meta">{item.assignee || '—'}</div>
                      </div>
                    ))}
                  </div>

                  {/* Можно тестировать prod */}
                  <div className="action-col">
                    <div className="action-col-header action-prod">
                      <span>🚀 Test Prod</span>
                      <span className="action-count">{b6.canTestProd?.length ?? 0}</span>
                    </div>
                    {!b6.canTestProd?.length ? (
                      <div className="empty-state" style={{ padding: '16px' }}>Нет задач</div>
                    ) : b6.canTestProd.map((item) => (
                      <div className="action-item" key={item.key}>
                        <div className="action-item-top">
                          <a href={jiraUrl(item.key)} target="_blank" rel="noreferrer" className="task-key">{item.key}</a>
                          <DaysChip days={item.daysInStatus} />
                        </div>
                        <div className="action-item-summary">{item.summary}</div>
                        <div className="action-item-meta">{item.assignee || '—'}</div>
                      </div>
                    ))}
                  </div>

                </div>
              </section>
            )
          })()}

          {/* ══ BLOCK 5 — QA Team ══ */}
          {data.block5_qa_team && data.block5_qa_team.length > 0 && (
            <section className="block fade-in">
              <h2 className="block-title">👥 QA Команда — Stories</h2>
              <div className="qa-team-grid">
                {data.block5_qa_team.map((member) => (
                  <div className="qa-member-card" key={member.name}>
                    <div className="qa-member-header">
                      <div className="qa-member-avatar">
                        {member.name.split(' ').map(w => w[0]).slice(0, 2).join('')}
                      </div>
                      <div>
                        <div className="qa-member-name">{member.name}</div>
                        <div className="qa-member-count">
                          {member.stories.length === 0
                            ? 'нет задач'
                            : `${member.stories.length} ${member.stories.length === 1 ? 'story' : 'stories'}`}
                        </div>
                      </div>
                    </div>

                    {member.stories.length === 0 ? (
                      <div className="qa-no-stories">Нет назначенных сторис — свободен</div>
                    ) : (
                      <div className="qa-stories">
                        {member.stories.map((story) => (
                          <div className="qa-story-item" key={story.key}>
                            <div className="qa-story-top">
                              <a href={jiraUrl(story.key)} target="_blank" rel="noreferrer" className="task-key">{story.key}</a>
                              <div className="qa-story-badges">
                                {story.canTestProd     && <span className="mini-badge mini-prod">prod</span>}
                                {story.canTestPreprod  && <span className="mini-badge mini-test">preprod</span>}
                                {story.canWriteTC      && <span className="mini-badge mini-tc">ТК</span>}
                              </div>
                            </div>
                            <div className="qa-story-summary">{story.summary}</div>

                            {/* Full pipeline */}
                            <div className="qa-pipeline">
                              {(story.pipeline || []).map((step, idx) => {
                                const statusCls = getSubtaskClass(step.status)
                                return (
                                  <div
                                    key={step.step + idx}
                                    className={`qa-pipe-step qa-pipe-${statusCls} qa-pipe-type-${step.type}${step.alert ? ' qa-pipe-alert' : ''}`}
                                  >
                                    {step.key ? (
                                      <a href={jiraUrl(step.key)} target="_blank" rel="noreferrer" className="qa-pipe-key">{step.key}</a>
                                    ) : (
                                      <span className="qa-pipe-key qa-pipe-key-null">—</span>
                                    )}
                                    <span className={`qa-pipe-type-dot qa-dot-${step.type}`} title={step.type} />
                                    <span className="qa-pipe-name">{step.name}</span>
                                    <span className="qa-pipe-status">{step.status}</span>
                                    {step.daysInStatus > 0 && <DaysChip days={step.daysInStatus} />}
                                    {step.alert && step.alertMsg && (
                                      <span className="qa-pipe-alert-icon" title={step.alertMsg}>⚠</span>
                                    )}
                                  </div>
                                )
                              })}
                            </div>

                            {story.statusComment && (
                              <div className="qa-story-comment">→ {story.statusComment}</div>
                            )}
                            {story.nextBlocker && (
                              <div className="qa-story-blocker">🚧 {story.nextBlocker}</div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* ══ BLOCK 1 — Activity ══ */}
          <section className="block fade-in">
            <h2 className="block-title">📅 Активность за вчера</h2>
            {data.block1_activity.length === 0 ? (
              <div className="empty-state">Активности вчера не было</div>
            ) : (
              <div className="table-wrap">
                <table className="issues-table">
                  <thead>
                    <tr>
                      <th>Задача</th>
                      <th>Исполнитель</th>
                      <th>Статус</th>
                      <th style={{ textAlign: 'center' }}>ТК</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.block1_activity.map((item) => (
                      <tr key={item.key}>
                        <td>
                          <a href={jiraUrl(item.key)} target="_blank" rel="noreferrer" className="task-key">{item.key}</a>
                          <span className="task-summary">{item.summary}</span>
                        </td>
                        <td className="assignee">{item.assignee || '—'}</td>
                        <td><span className={`badge ${getStatusClass(item.status)}`}>{item.status}</span></td>
                        <td style={{ textAlign: 'center', fontSize: '18px' }}>{item.hasTC ? '✅' : '⚠️'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* ══ BLOCK 2 — Problems ══ */}
          <section className="block fade-in">
            <h2 className="block-title">⚠️ Зависшие задачи</h2>
            {data.block2_problems.length === 0 ? (
              <div className="empty-state">Зависших задач нет 🎉</div>
            ) : (
              <div className="problem-cards">
                {data.block2_problems.map((item) => (
                  <div className="problem-card" key={item.key}>
                    <div className="problem-bar" />
                    <div className="problem-content">
                      <div className="problem-header">
                        <a href={jiraUrl(item.key)} target="_blank" rel="noreferrer" className="task-key">{item.key}</a>
                        <div className="problem-days-wrap">
                          <span className="problem-days">{item.daysInStatus}</span>
                          <span className="problem-days-label">&nbsp;дн.</span>
                        </div>
                      </div>
                      <div className="problem-summary">{item.summary}</div>
                      <div className="problem-meta">
                        <span>{item.assignee || '—'}</span>
                        {item.openSubtasks > 0 && <span className="open-subtasks">▣ {item.openSubtasks} подзадач открыто</span>}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* ══ BLOCK 3 — Planning ══ */}
          <section className="block fade-in">
            <h2 className="block-title">📋 Планирование (Stories)</h2>
            {data.block3_planning.length === 0 ? (
              <div className="empty-state">Задач для планирования нет</div>
            ) : (
              <div className="planning-cards">
                {data.block3_planning.map((item) => (
                  <div className="planning-card" key={item.key}>
                    <div className="planning-header">
                      <a href={jiraUrl(item.key)} target="_blank" rel="noreferrer" className="task-key">{item.key}</a>
                      <span className={`badge ${getStatusClass(item.status)}`}>{item.status}</span>
                    </div>
                    <div className="planning-summary">{item.summary}</div>
                    {item.readinessComment && <div className="planning-comment">{item.readinessComment}</div>}
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* ══ BLOCK 4 — Resources ══ */}
          <section className="block fade-in">
            <h2 className="block-title">📊 Загрузка команды</h2>
            {data.block4_resources.length === 0 ? (
              <div className="empty-state">Нет данных</div>
            ) : (
              <>
                <div className="resources-list">
                  {data.block4_resources.map((person) => {
                    const pct = Math.round((person.activeTasks / maxTasks) * 100)
                    return (
                      <div className="resource-item" key={person.name}>
                        <div className="resource-name">{person.name}</div>
                        <div className="resource-bar-wrap">
                          <div className="resource-bar">
                            <div className="resource-bar-fill" style={{ width: `${pct}%` }} />
                          </div>
                          <span className="resource-count">{person.activeTasks}</span>
                        </div>
                        {person.recommendation && <div className="resource-rec">{person.recommendation}</div>}
                      </div>
                    )
                  })}
                </div>
                {data.block4_recommendation && (
                  <div className="recommendation-card">
                    <span className="rec-icon">💡</span>
                    <span>{data.block4_recommendation}</span>
                  </div>
                )}
              </>
            )}
          </section>

        </main>
      ) : (
        <div className="empty-dashboard">
          <div className="empty-icon">📊</div>
          <div className="empty-text">Нажмите кнопку для загрузки ежедневного отчёта</div>
          <button className="refresh-btn-lg" onClick={fetchData}>🔄 Загрузить отчёт</button>
        </div>
      )}
    </div>
  )
}
