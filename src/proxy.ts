import { NextResponse, type NextRequest } from 'next/server';

import { LOCAL_HOSTNAMES } from './proxy-constants';

function isLocalHost(host: string) {
  const hostname = /^(\[[^\]]*\]|[^:[\]]+)(:\d+)?$/.exec(host.trim())?.[1];

  return hostname !== undefined && LOCAL_HOSTNAMES.has(hostname.toLowerCase());
}

export function proxy(request: NextRequest) {
  const forwardedHosts = request.headers.get('x-forwarded-host')?.split(',') ?? [];
  const requestHosts = [request.headers.get('host') ?? '', ...forwardedHosts];

  if (!requestHosts.every(isLocalHost)) {
    return new NextResponse(null, { status: 404 });
  }
}

export const config = {
  matcher: ['/((?!api/webhooks/).*)'],
};
