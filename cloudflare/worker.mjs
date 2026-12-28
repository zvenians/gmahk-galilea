const partSize = 6 * 1024 * 1024;
const limit = 9_000_000_000;
const json = data => Response.json(data, {headers:{'Cache-Control':'no-store'}});
const error = status => new Response(null, {status});

async function serve(request, bucket, key) {
  const obj = request.method === 'HEAD' ? await bucket.head(key)
    : await bucket.get(key, {range:request.headers});
  if (!obj) return error(404);
  const headers = new Headers({
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'X-Content-Type-Options':'nosniff',
    'Cache-Control':'public, max-age=86400',
    'Accept-Ranges':'bytes', ETag:obj.httpEtag
  });
  obj.writeHttpMetadata(headers);
  const range = obj.range;
  const length = range?.length ?? range?.suffix ?? obj.size;
  headers.set('Content-Length', String(length));
  if (range) {
    const start = range.offset ?? (obj.size - length);
    headers.set('Content-Range', 'bytes '+start+'-'+(start+length-1)+'/'+obj.size);
  }
  return new Response(obj.body ?? null, {status:range ? 206 : 200, headers});
}

async function route(request, env) {
  const path = new URL(request.url).pathname;
  if (['GET','HEAD'].includes(request.method) && /^\/media\/[a-f0-9]{32}$/.test(path))
    return serve(request, env.MEDIA, path.slice(1));
  if (!env.SECRET || request.headers.get('Authorization') !== 'Bearer '+env.SECRET) return error(403);
  if (request.method !== 'POST') return error(405);
  const stmt = (sql,...args) => env.DB.prepare(sql).bind(...args);
  const part = path === '/part';
  const data = part ? Object.fromEntries(new URL(request.url).searchParams) : await request.json();
  const {name,body,revision,id,size,mime} = data;
  if (path === '/read') {
    const row = await stmt('SELECT revision,body FROM content WHERE name=?',name).first();
    return row ? json(row) : error(404);
  }
  if (path === '/save') {
    if (typeof body !== 'string' || new TextEncoder().encode(body).length > 1800000) return error(413);
    const result = revision === 0
      ? await stmt('INSERT OR IGNORE INTO content(name,body) VALUES(?,?)',name,body).run()
      : await stmt('UPDATE content SET body=?, revision=revision+1 WHERE name=? AND revision=?',body,name,revision).run();
    return result.meta.changes ? json({revision:revision+1}) : error(409);
  }
  if (path === '/usage') {
    const {used} = await env.DB.prepare('SELECT coalesce(sum(size),0) used FROM media').first();
    return json({used,limit,warning:used>=8000000000});
  }
  if (!/^[a-f0-9]{32}$/.test(id)) return error(400);
  const key = 'media/'+id;
  if (path === '/start') {
    if (!Number.isSafeInteger(size) || size<=0 || !/^(image\/(jpeg|png|gif|webp|avif)|video\/(mp4|webm|quicktime)|audio\/(mpeg|mp4|wav|ogg)|application\/pdf)$/.test(mime)) return error(415);
    // Reserve space atomically, including unfinished uploads.
    const reserved = await stmt('INSERT INTO media(id,size,mime,name,created) SELECT ?,?,?,?,? WHERE (SELECT coalesce(sum(size),0) FROM media)+?<=?',id,size,mime,name,Date.now(),size,limit).run();
    if (!reserved.meta.changes) return error(413);
    const upload = await env.MEDIA.createMultipartUpload(key,{httpMetadata:{contentType:mime}});
    await stmt('UPDATE media SET upload=? WHERE id=?',upload.uploadId,id).run();
    return json({partSize});
  }
  const row = await stmt('SELECT * FROM media WHERE id=?',id).first();
  if (!row) return error(404);
  const info = {id,name:row.name,mimeType:row.mime,size:row.size,created:row.created};
  if (row.ready) return json({...info,completed:true,nextOffset:row.size});
  if (!part || !row.upload) return error(409);
  const parts = JSON.parse(row.parts);
  const offset = parts.length*partSize;
  if (Number(data.offset)!==offset) return json({nextOffset:offset,recovered:true});
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength!==Math.min(partSize,row.size-offset)) return error(400);
  const upload = env.MEDIA.resumeMultipartUpload(key,row.upload);
  parts.push(await upload.uploadPart(parts.length+1,bytes));
  if (offset+bytes.byteLength===row.size) {
    const object = await upload.complete(parts);
    if (object.size!==row.size) return error(502);
    await stmt('UPDATE media SET ready=1, upload=NULL WHERE id=?',id).run();
    return json({...info,completed:true,nextOffset:row.size});
  }
  await stmt('UPDATE media SET parts=? WHERE id=?',JSON.stringify(parts),id).run();
  return json({nextOffset:offset+bytes.byteLength});
}

export default {
  async fetch(request,env) {
    try { return await route(request,env); }
    catch { return error(500); }
  }
};
