import { appsScriptApiUrl } from './_apps-script.js';

const BUILD = 'GALILEA-VERCEL-ADMIN-21.0.0';

function resolveAdminUrl() {
  const raw = process.env.GALILEA_APPS_SCRIPT_ADMIN_URL || '';
  if (!raw) {
    throw new Error(
      'GALILEA_APPS_SCRIPT_ADMIN_URL belum dikonfigurasi. ' +
      'Set environment variable ini ke URL Apps Script Admin atau deployment ID-nya.'
    );
  }

  // Accept either a full URL or a bare deployment ID (AKfycb...)
  let url;
  if (/^https?:\/\//.test(raw)) {
    url = raw;
  } else if (/^AKfycb/.test(raw)) {
    url = 'https://script.google.com/macros/s/' + raw + '/exec';
  } else {
    throw new Error(
      'GALILEA_APPS_SCRIPT_ADMIN_URL format tidak dikenali: harus berupa full URL atau deployment ID (AKfycb...). Nilai saat ini: ' +
      raw.slice(0, 30) + '...'
    );
  }

  let target;
  try {
    target = new URL(url);
  } catch (_) {
    throw new Error('GALILEA_APPS_SCRIPT_ADMIN_URL bukan URL valid: ' + url.slice(0, 60));
  }

  const validHost = target.protocol === 'https:' && target.hostname === 'script.google.com';
  const validPath = /^\/macros\/s\/[^/]+\/exec$/.test(target.pathname);
  if (!validHost || !validPath) {
    throw new Error(
      'GALILEA_APPS_SCRIPT_ADMIN_URL tidak mengarah ke Apps Script deployment. ' +
      'Harus: https://script.google.com/macros/s/<DEPLOYMENT_ID>/exec'
    );
  }

  target.searchParams.set('page', 'admin');
  return target;
}

function parseBody(request) {
  if (request.body && typeof request.body === 'object') return request.body;
  if (typeof request.body === 'string' && request.body.trim()) {
    try { return JSON.parse(request.body); } catch (_) { return {}; }
  }
  return {};
}

function reply(response, status, body) {
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.setHeader('Cache-Control', 'no-store, max-age=0');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('X-Galilea-Admin-Build', BUILD);
  return response.status(status).json(body);
}

async function callGoogleAppsScript(method, args) {
  const apiUrl = process.env.GALILEA_APPS_SCRIPT_API_URL || appsScriptApiUrl();
  const secret = String(process.env.GALILEA_API_SECRET || '');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45000);
  try {
    const upstream = await fetch(apiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Accept': 'application/json',
        'User-Agent': BUILD
      },
      body: JSON.stringify({ secret, method, args }),
      redirect: 'follow',
      signal: controller.signal
    });
    
    const text = await upstream.text();
    if (!upstream.ok) {
      return { ok: false, error: 'Backend Apps Script merespons dengan HTTP ' + upstream.status + '.' };
    }
    
    const contentType = upstream.headers.get('content-type') || '';
    if (contentType.includes('text/html')) {
      return { ok: false, error: 'Respons backend Apps Script tidak sesuai format JSON.' };
    }
    
    try {
      return JSON.parse(text);
    } catch (_) {
      return { ok: false, error: 'Gagal membaca response backend sebagai JSON.' };
    }
  } catch (err) {
    return { ok: false, error: 'Tidak dapat menghubungi backend Apps Script.' };
  } finally {
    clearTimeout(timer);
  }
}

export default async function handler(request, response) {
  response.setHeader('Cache-Control', 'no-store, max-age=0');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('X-Galilea-Admin-Build', BUILD);

  // Redirect to the authenticated Apps Script portal.
  if (request.method === 'GET' || request.method === 'HEAD') {
    try {
      const target = resolveAdminUrl();
      const deploymentId = target.pathname.split('/')[3] || 'unknown';
      console.info('[api/admin] redirecting to authenticated Apps Script Admin UI:', deploymentId.slice(0, 12) + '...');
      response.setHeader('X-Galilea-Admin-Deployment', deploymentId.slice(0, 12) + '...');
      return response.redirect(307, target.toString());
    } catch (err) {
      console.error('[api/admin] Konfigurasi Admin tidak tersedia:', err?.name || 'Error');
      return response.status(503).send('Konfigurasi Admin belum siap. Hubungi pengelola website.');
    }
  }

  // Admin operations must stay in the authenticated Apps Script portal.
  if (request.method === 'POST') {
    const body = parseBody(request);
    const method = String(body.method || '');
    const args = Array.isArray(body.args) ? body.args : [];

    if (!method) {
      return reply(response, 400, { ok: false, error: 'Nama method tidak boleh kosong.' });
    }

    if (method.startsWith('admin')) {
      return reply(response, 403, { ok: false, error: 'FORBIDDEN: Endpoint ini telah dikunci untuk mencegah akses anonim. Silakan akses portal dari environment yang terautentikasi (Apps Script).' });
    }

    try {
      const upstreamResult = await callGoogleAppsScript(method, args);
      if (upstreamResult && upstreamResult.ok === true) {
        return reply(response, 200, upstreamResult);
      }

      return reply(response, 502, {
        ok: false,
        error: (upstreamResult && upstreamResult.error) ? 'Apps Script Error: ' + upstreamResult.error : 'Operasi ' + method + ' belum dapat diselesaikan oleh backend Apps Script.'
      });
    } catch (err) {
      console.error('[api/admin] Gagal memproses permintaan:', err?.name || 'Error');
      return reply(response, 500, {
        ok: false,
        error: 'Gangguan server admin. Silakan coba kembali.'
      });
    }
  }

  response.setHeader('Allow', 'GET, POST, HEAD');
  return reply(response, 405, { ok: false, error: 'Metode tidak didukung.' });
}
