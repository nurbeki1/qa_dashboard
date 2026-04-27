import { NextResponse } from 'next/server'
import { cookies } from 'next/headers'

export async function GET() {
  const cookieStore = cookies()
  const token = cookieStore.get('jira_access_token')?.value
  const cloudId = cookieStore.get('jira_cloud_id')?.value

  return NextResponse.json({ authenticated: Boolean(token && cloudId) })
}
