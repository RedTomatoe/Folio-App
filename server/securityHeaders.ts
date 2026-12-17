import type { NextFunction, Request, Response } from 'express';

export interface SecurityHeadersOptions {
  isProd: boolean;
}

const AI_STUDIO_PREVIEW_HOST_RE = /^ais-(?:dev|pre)-[a-z0-9-]+\.[a-z0-9.-]+\.run\.app$/i;

export function isAiStudioPreviewRequest(req: Request): boolean {
  const rawHost = String(req.headers['x-forwarded-host'] || req.headers.host || '')
    .split(',')[0]
    .trim()
    .split(':')[0]
    .toLowerCase();

  if (rawHost && AI_STUDIO_PREVIEW_HOST_RE.test(rawHost)) {
    return true;
  }

  const referer = String(req.headers.referer || '').toLowerCase();
  if (referer.startsWith('https://aistudio.google.com/')) {
    return true;
  }

  return false;
}

export function isHttpsRequest(req: Request): boolean {
  if (req.secure) return true;
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  if (forwardedProto === 'https') return true;
  if (req.headers['tailscale-funnel-request']) return true;
  return false;
}

export function buildContentSecurityPolicy({
  isProd,
  isPreview,
}: {
  isProd: boolean;
  isPreview: boolean;
}): string {
  const scriptSrc = isProd
    ? "'self' https://apis.google.com"
    : "'self' 'unsafe-inline' https://apis.google.com";

  const styleSrc = isProd ? "'self'" : "'self' 'unsafe-inline'";

  const connectSrc = isProd
    ? "'self' https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://www.googleapis.com https://firebaseinstallations.googleapis.com"
    : "'self' ws: wss: https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://www.googleapis.com https://firebaseinstallations.googleapis.com";

  const frameAncestors = isPreview
    ? "'self' https://aistudio.google.com https://*.google.com https://*.googleusercontent.com"
    : "'none'";

  return [
    "default-src 'self'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
    `frame-ancestors ${frameAncestors}`,
    `script-src ${scriptSrc}`,
    `style-src ${styleSrc}`,
    "font-src 'self' data:",
    "img-src 'self' data: blob:",
    "worker-src 'self' blob:",
    `connect-src ${connectSrc}`,
    "frame-src 'self' https://*.firebaseapp.com https://accounts.google.com",
  ].join('; ');
}

export function createSecurityHeadersMiddleware(options: SecurityHeadersOptions) {
  return function securityHeadersMiddleware(
    req: Request,
    res: Response,
    next: NextFunction
  ): void {
    res.removeHeader('X-Powered-By');

    const isPreview = isAiStudioPreviewRequest(req);
    const isHttps = isHttpsRequest(req);

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader(
      'Permissions-Policy',
      'camera=(), microphone=(), geolocation=(), payment=()'
    );

    if (!isPreview) {
      res.setHeader('X-Frame-Options', 'DENY');
    }

    if (isHttps) {
      res.setHeader(
        'Strict-Transport-Security',
        'max-age=31536000; includeSubDomains'
      );
    }

    res.setHeader(
      'Content-Security-Policy',
      buildContentSecurityPolicy({
        isProd: options.isProd,
        isPreview,
      })
    );

    next();
  };
}
