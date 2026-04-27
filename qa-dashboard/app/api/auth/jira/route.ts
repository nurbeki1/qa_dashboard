import { NextResponse } from 'next/server'

export async function GET() {
  const callbackUrl = `${process.env.APP_URL}/api/auth/callback`

  const params = new URLSearchParams({
    audience: 'api.atlassian.com',
    client_id: process.env.ATLASSIAN_CLIENT_ID!,
    scope: 'read:jira-work read:jira-user offline_access read:me',
    redirect_uri: callbackUrl,
    response_type: 'code',
    prompt: 'consent',
  })

  return NextResponse.redirect(
    `https://auth.atlassian.com/authorize?${params.toString()}`
  )
}
