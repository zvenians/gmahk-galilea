import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import worker from '../cloudflare/worker.mjs';

const db=new DatabaseSync(':memory:');
db.exec(readFileSync('cloudflare/schema.sql','utf8'));
const parts=[];
const env={
  SECRET:'test-only',
  DB:{prepare(sql){
    const query=db.prepare(sql);
    const bind=(...args)=>({
      first:()=>query.get(...args),
      run:()=>({meta:query.run(...args)})
    });
    return {bind,...bind()};
  }},
  MEDIA:{
    createMultipartUpload:async()=>({uploadId:'sample'}),
    resumeMultipartUpload:()=>({
      uploadPart(n,bytes){parts[n-1]=bytes.byteLength;return {partNumber:n,etag:String(n)};},
      complete(){return {size:parts.reduce((a,b)=>a+b,0)};}
    })
  }
};
const post=(path,data)=>worker.fetch(new Request('https://test'+path,{
  method:'POST',headers:{Authorization:'Bearer test-only'},
  body:data instanceof Uint8Array ? data : JSON.stringify(data)
}),env);
assert.equal((await worker.fetch(new Request('https://test/read'),env)).status,403);
const name='Website Layanan';
const input={name,body:'[]',revision:0};
assert.equal((await post('/save',input)).status,200);
assert.equal((await post('/save',input)).status,409);
assert.equal((await post('/save',{...input,revision:1})).status,200);
assert.equal((await (await post('/read',{name})).json()).revision,2);
const id='a'.repeat(32), size=6*1024*1024+1;
const media={id,size,name:'photo.jpg',mime:'image/jpeg'};
assert.equal((await post('/start',{...media,mime:'text/html'})).status,415);
assert.equal((await post('/start',{...media,size:9000000001})).status,413);
assert.equal((await post('/start',media)).status,200);
const part='/part?id='+id+'&offset=';
assert.equal((await post(part+0,new Uint8Array(1))).status,400);
assert.equal((await post(part+0,new Uint8Array(size-1))).status,200);
assert.equal((await (await post(part+0,new Uint8Array(1))).json()).nextOffset,size-1);
assert.equal((await (await post(part+(size-1),new Uint8Array(1))).json()).completed,true);
assert.equal((await (await post('/usage',{})).json()).used,size);

const restricted='p'+id;
assert.equal((await post('/start',{...media,id:restricted,size:1})).status,200);
let storedKey;
env.MEDIA.resumeMultipartUpload=key=>{
  storedKey=key;
  return {uploadPart:()=>({partNumber:1,etag:'test'}),complete:()=>({size:1})};
};
assert.equal((await post('/part?id='+restricted+'&offset=0',new Uint8Array(1))).status,200);
assert.equal(storedKey,'private/'+restricted);
env.MEDIA.get=async key=>key===storedKey?{size:1,body:'x',httpEtag:'test',writeHttpMetadata(){}}:null;
for(const path of ['/media/'+restricted,'/private/'+restricted,'/media/'+id]){
  assert.ok([403,404].includes((await worker.fetch(new Request('https://test'+path),env)).status));
}
const readPrivate=await worker.fetch(new Request('https://test/'+storedKey,{headers:{Authorization:'Bearer test-only'}}),env);
assert.equal(readPrivate.status,200);
assert.equal(readPrivate.headers.get('Cache-Control'),'private, no-store');
console.log('OK - private R2 isolation and no-store');

env.MEDIA.get=async (key,options)=>({size:2,body:options.range?'x':'xy',range:{offset:0,length:options.range?1:2},httpEtag:'test',writeHttpMetadata(){}});
const readImage=headers=>worker.fetch(new Request('https://test/media/'+id,{headers}),env);
const full=await readImage({});
assert.equal(full.status,200);
assert.equal(full.headers.get('Content-Range'),null);
const partial=await readImage({Range:'bytes=0-0'});
assert.equal(partial.status,206);
assert.equal(partial.headers.get('Content-Range'),'bytes 0-0/2');

const {preferR2}=await import('../api/_r2-media.js');
const {createHash}=await import('node:crypto');
const drive='sampleDriveId001', src='https://drive.google.com/file/d/'+drive+'/view';
const keyHash=x=>createHash('sha256').update(x).digest('hex');
const aliases={[keyHash(drive)]:id,[keyHash(drive+'p')]:restricted};
await post('/save',{name:'public-media-index',body:JSON.stringify(aliases),revision:0});
const data={leaders:[{photoUrl:src}],sections:[{url:src}],activities:[{photos:[src,src.replace(drive,drive+'p')]}]};
await preferR2(data,async(url,options)=>{
  assert.ok(!options.body.includes(drive));
  const req=new Request(url,options);
  req.headers.set('Content-Length',String(options.body.length));
  return worker.fetch(req,env);
});
assert.equal(data.leaders[0].photoUrl,'https://galilea-storage.galileabalikpapan.workers.dev/media/'+id);
assert.equal(data.sections[0].url,src);
assert.equal(data.activities[0].photos[0],data.leaders[0].photoUrl);
assert.equal(data.activities[0].photos[1],src.replace(drive,drive+'p'));
const fallback={gallery:[{imageUrl:src}]};
await preferR2(fallback,()=>{throw Error('offline')});
assert.equal(fallback.gallery[0].imageUrl,src);
console.log('OK - public viewer mapping, restricted records, schedules and fallback');
assert.equal(await preferR2({cacheRevision:'1'}),true);
assert.equal(await preferR2(fallback,async()=>new Response('',{status:502})),false);
