import { NextRequest, NextResponse } from 'next/server'

export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get('code')
  const error = req.nextUrl.searchParams.get('error')
  const appUrl = process.env.APP_URL || 'http://localhost:3002'

  if (error || !code) {
    return NextResponse.redirect(`${appUrl}/?auth_error=${error || 'no_code'}`)
  }

  const callbackUrl = `${appUrl}/api/auth/callback`

  // 1. Exchange code for tokens
  const tokenRes = await fetch('https://auth.atlassian.com/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      grant_type: 'authorization_code',
      client_id: process.env.ATLASSIAN_CLIENT_ID!,
      client_secret: process.env.ATLASSIAN_CLIENT_SECRET!,
      code,
      redirect_uri: callbackUrl,
    }),
  })

  const tokens = await tokenRes.json()
  if (!tokens.access_token) {
    console.error('[OAuth callback] token exchange failed:', tokens)
    return NextResponse.redirect(`${appUrl}/?auth_error=token_exchange_failed`)
  }

  // 2. Get accessible resources (cloud ID for juz.atlassian.net)
  const resourcesRes = await fetch(
    'https://api.atlassian.com/oauth/token/accessible-resources',
    {
      headers: {
        Authorization: `Bearer ${tokens.access_token}`,
        Accept: 'application/json',
      },
    }
  )
  const resources = await resourcesRes.json()
  const cloud = (resources as Array<{ id: string; url: string; name: string }>).find(
    (r) => r.url.includes('juz') || r.url.includes('atlassian')
  ) || resources[0]

  if (!cloud?.id) {
    console.error('[OAuth callback] no accessible resources:', resources)
    return NextResponse.redirect(`${appUrl}/?auth_error=no_cloud_id`)
  }

  // 3. Set cookies and redirect home
  const response = NextResponse.redirect(appUrl)

  const secure = appUrl.startsWith('https')

  response.cookies.set('jira_access_token', tokens.access_token, {
    httpOnly: true,
    secure,
    maxAge: tokens.expires_in ?? 3600,
    path: '/',
    sameSite: 'lax',
  })

  if (tokens.refresh_token) {
    response.cookies.set('jira_refresh_token', tokens.refresh_token, {
      httpOnly: true,
      secure,
      maxAge: 60 * 60 * 24 * 30, // 30 days
      path: '/',
      sameSite: 'lax',
    })
  }

  response.cookies.set('jira_cloud_id', cloud.id, {
    httpOnly: true,
    secure,
    maxAge: 60 * 60 * 24 * 30,
    path: '/',
    sameSite: 'lax',
  })

  return response
}
