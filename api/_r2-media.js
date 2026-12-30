import {createHash} from 'node:crypto';

const origin = 'https://galilea-storage.galileabalikpapan.workers.dev';
function fingerprint(value) {
  if (typeof value !== 'string' || !value.startsWith('https://')) return;
  try {
    const url = new URL(value);
    if (!['drive.google.com','drive.usercontent.google.com','lh3.googleusercontent.com'].includes(url.hostname)) return;
    const id = url.searchParams.get('id') || url.pathname.match(/\/d\/([\w-]+)/)?.[1];
    if (id && /^[\w-]{10,128}$/.test(id)) return createHash('sha256').update(id).digest('hex');
  } catch {}
}

// Only resolve media already released by the public viewer. Preserve the source on any failure.
export async function preferR2(data, fetcher=fetch) {
  const targets = new Map();
  function visit(obj) {
    if (!obj || typeof obj !== 'object') return;
    for (const [key,value] of Object.entries(obj)) {
      if (typeof value === 'object') {visit(value); continue;}
      const hash = fingerprint(value);
      if (!hash) continue;
      if (!targets.has(hash)) targets.set(hash,[]);
      targets.get(hash).push({obj,key});
    }
  }
  for (const field of ['activities','gallery','leaders','banners','site']) visit(data[field]);
  if (!targets.size) return true;
  if (targets.size>256) return false;
  try {
    const response = await fetcher(origin+'/resolve', {
      method:'POST', headers:{'Content-Type':'application/json'}, redirect:'error',
      body:JSON.stringify([...targets.keys()]), signal:AbortSignal.timeout(2500)
    });
    if (!response.ok) return false;
    const map = await response.json();
    for (const [hash,refs] of targets) {
      if (typeof map?.[hash] !== 'string' || !/^[a-f0-9]{32}$/.test(map[hash])) continue;
      for (const {obj,key} of refs) obj[key] = origin+'/media/'+map[hash];
    }
    return true;
  } catch { return false; }
}
