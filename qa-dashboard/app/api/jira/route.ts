import { NextResponse } from 'next/server'
import { cookies } from 'next/headers'

async function refreshAccessToken(refresh: string): Promise<string | null> {
  const res = await fetch('https://auth.atlassian.com/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      grant_type: 'refresh_token',
      client_id: process.env.ATLASSIAN_CLIENT_ID!,
      client_secret: process.env.ATLASSIAN_CLIENT_SECRET!,
      refresh_token: refresh,
    }),
  })
  const data = await res.json()
  return data.access_token ?? null
}

function adfToText(node: unknown): string {
  if (!node || typeof node !== 'object') return ''
  const n = node as Record<string, unknown>
  if (typeof n.text === 'string') return n.text
  if (Array.isArray(n.content)) return (n.content as unknown[]).map(adfToText).join(' ')
  return ''
}

export async function GET() {
  const cookieStore = cookies()
  let accessToken = cookieStore.get('jira_access_token')?.value
  const refreshTok = cookieStore.get('jira_refresh_token')?.value
  const cloudId = cookieStore.get('jira_cloud_id')?.value

  if (!cloudId) {
    return NextResponse.json({ error: 'NOT_AUTHENTICATED', loginUrl: '/api/auth/jira' }, { status: 401 })
  }
  if (!accessToken && refreshTok) {
    accessToken = (await refreshAccessToken(refreshTok)) ?? undefined
  }
  if (!accessToken) {
    return NextResponse.json({ error: 'NOT_AUTHENTICATED', loginUrl: '/api/auth/jira' }, { status: 401 })
  }

  const BASE = `https://api.atlassian.com/ex/jira/${cloudId}`
  const PROJECT_KEY = process.env.JIRA_PROJECT_KEY!

  async function jiraFetch(path: string) {
    const res = await fetch(`${BASE}${path}`, {
      headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
      cache: 'no-store',
    })
    if (!res.ok) {
      const text = await res.text()
      throw new Error(`Jira ${res.status} [${path}]: ${text.slice(0, 300)}`)
    }
    return res.json()
  }

  try {
    // Fetch all issues in sprint (including subtasks) in one request
    const jql = encodeURIComponent(
      `project = "${PROJECT_KEY}" AND sprint in openSprints() ORDER BY updated DESC`
    )
    const searchData = await jiraFetch(
      `/rest/api/3/search/jql?jql=${jql}` +
      `&fields=summary,status,assignee,updated,created,issuetype,subtasks,comment,customfield_10020,parent` +
      `&maxResults=300`
    )

    if (!searchData.issues?.length) {
      throw new Error(`No issues found. Check JIRA_PROJECT_KEY="${PROJECT_KEY}" — it may need to be changed to the key in the board URL (e.g. "DV").`)
    }

    // Extract sprint name
    let sprintName = 'Active Sprint'
    const firstIssue = searchData.issues[0]
    const sprintField = firstIssue?.fields?.customfield_10020
    if (sprintField) {
      const sprints = Array.isArray(sprintField) ? sprintField : [sprintField]
      const active = sprints.find((s: Record<string, unknown>) => s.state === 'active') || sprints[0]
      if (active?.name) sprintName = active.name as string
    }

    // Build a map of sprint issues by key
    const allRaw = searchData.issues as Array<Record<string, unknown>>
    const issueMap = new Map<string, Record<string, unknown>>()
    for (const raw of allRaw) {
      issueMap.set(raw.key as string, raw)
    }

    // Separate parent stories from subtasks
    const parentIssues = allRaw.filter((raw) => {
      const fields = raw.fields as Record<string, unknown>
      const issueType = fields.issuetype as Record<string, unknown>
      return issueType?.subtask !== true
    })

    // Collect all subtask keys from parent stories
    const allSubtaskKeys: string[] = []
    for (const raw of parentIssues) {
      const fields = raw.fields as Record<string, unknown>
      const subs = (fields.subtasks as Array<Record<string, unknown>>) || []
      for (const st of subs) {
        if (st.key && !issueMap.has(st.key as string)) {
          allSubtaskKeys.push(st.key as string)
        }
      }
    }

    // Fetch subtask details in bulk (subtasks are not returned by sprint JQL)
    if (allSubtaskKeys.length > 0) {
      const chunks = []
      for (let i = 0; i < allSubtaskKeys.length; i += 100) {
        chunks.push(allSubtaskKeys.slice(i, i + 100))
      }
      for (const chunk of chunks) {
        try {
          const stJql = encodeURIComponent(`issuekey in (${chunk.join(',')})`)
          const stData = await jiraFetch(
            `/rest/api/3/search/jql?jql=${stJql}&fields=summary,status,assignee,updated&maxResults=100`
          )
          for (const st of (stData.issues || []) as Array<Record<string, unknown>>) {
            issueMap.set(st.key as string, st)
          }
        } catch { /* non-critical */ }
      }
    }

    // Build enriched issues from parent issues only
    const issues = parentIssues.map((raw) => {
      const fields = raw.fields as Record<string, unknown>

      const rawSubtasks = (fields.subtasks as Array<Record<string, unknown>>) || []
      const subtasks = rawSubtasks.map((st) => {
        const fullSt = issueMap.get(st.key as string)
        if (fullSt) {
          const stf = fullSt.fields as Record<string, unknown>
          const stStatus = stf?.status as Record<string, unknown>
          const stAssignee = stf?.assignee as Record<string, unknown>
          return {
            key: fullSt.key as string,
            summary: (stf?.summary as string) || '',
            status: (stStatus?.name as string) || '',
            assignee: (stAssignee?.displayName as string) || null,
            updated: (stf?.updated as string) || '',
          }
        }
        // Fallback
        const sf = st.fields as Record<string, unknown>
        const ss = sf?.status as Record<string, unknown>
        return {
          key: st.key as string,
          summary: (sf?.summary as string) || '',
          status: (ss?.name as string) || '',
          assignee: null,
          updated: '',
        }
      })

      const openSubtasks = subtasks.filter(
        (st) => !['done', 'closed', 'cancelled'].includes(st.status.toLowerCase())
      ).length

      const commentObj = fields.comment as Record<string, unknown>
      const comments = ((commentObj?.comments as unknown[]) || []).map((c) => {
        const comment = c as Record<string, unknown>
        const author = comment.author as Record<string, unknown>
        return {
          body: adfToText(comment.body),
          created: (comment.created as string) || '',
          author: (author?.displayName as string) || '',
        }
      })

      const status = fields.status as Record<string, unknown>
      const statusCategory = status?.statusCategory as Record<string, unknown>
      const assignee = fields.assignee as Record<string, unknown>
      const issueType = fields.issuetype as Record<string, unknown>

      return {
        key: raw.key as string,
        summary: (fields.summary as string) || '',
        status: (status?.name as string) || '',
        statusCategory: (statusCategory?.name as string) || '',
        assignee: (assignee?.displayName as string) || null,
        issueType: (issueType?.name as string) || '',
        created: (fields.created as string) || '',
        updated: (fields.updated as string) || '',
        subtasks,
        openSubtasks,
        comments,
      }
    })

    // Debug: log all unique subtask assignees to identify real names
    const qaSubtaskAssignees = new Set<string>()
    for (const issue of issues) {
      for (const st of issue.subtasks) {
        if (st.summary.includes('[QA]') && st.assignee) {
          qaSubtaskAssignees.add(st.assignee)
        }
      }
    }
    console.log('[/api/jira] [QA] subtask assignees found:', [...qaSubtaskAssignees])

    return NextResponse.json({ sprint: sprintName, issues })
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err)
    console.error('[/api/jira]', message)
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
