import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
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

const context=vm.createContext({GW:{SHEETS:{services:name}},GA:{SHEETS:{}},Date,
  gwFormatDateTime_:v=>v.toISOString()});
vm.runInContext(readFileSync('apps-script-backend/Cloudflare.gs','utf8'),context);
let body='[]', revision=1;
context.cfCall_=(path,data)=>{
  if(path==='/read')return {body,revision};
  assert.equal(data.revision,revision);
  body=data.body;
  return {revision:++revision};
};
const source={getSheetByName:key=>key};
const book=context.cfBook_(source);
assert.equal(book.getSheetByName('Jadwal Triwulan'),'Jadwal Triwulan');
assert.equal(book.getSheetByName('Triwulan IV 2026'),'Triwulan IV 2026');
const table=book.getSheetByName(name);
table.appendRow(['Nama','Waktu']);
table.appendRow(['Contoh',new Date(12345)]);
table.getRange(2,1).setValue('Baru');
const fresh=context.cfTable_(name);
assert.equal(fresh.getRange(2,1).getDisplayValue(),'Baru');
assert.equal(+fresh.getRange(2,2).getValue(),12345);
fresh.deleteRow(2);
assert.equal(fresh.getLastRow(),1);
console.log('OK - routing, typed values, SQL revisions, access checks, multipart and quota.');
