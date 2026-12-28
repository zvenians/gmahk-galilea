// Only the Apps Script backend holds the Worker secret. No client RPC for imports.
function cfEnabled_() {
  return PropertiesService.getScriptProperties().getProperty('GALILEA_CF_ACTIVE') === '1';
}
function cfOrigin_() {
  const url = PropertiesService.getScriptProperties().getProperty('GALILEA_CF_ORIGIN') || '';
  if (!/^https:\/\/[a-z0-9.-]+$/i.test(url)) throw new Error('Origin Cloudflare belum valid.');
  return url;
}
function cfCall_(path, data, binary) {
  const secret = PropertiesService.getScriptProperties().getProperty('GALILEA_CF_SECRET');
  if (!secret || secret.length < 32) throw new Error('Konfigurasi Cloudflare belum lengkap.');
  const response = UrlFetchApp.fetch(cfOrigin_()+path,{
    method:'post', followRedirects:false, muteHttpExceptions:true,
    headers:{Authorization:'Bearer '+secret},
    contentType:binary ? 'application/octet-stream' : 'application/json',
    payload:binary ? data : JSON.stringify(data)
  });
  const status = response.getResponseCode();
  if (status === 409) throw new Error('Data berubah. Muat ulang sebelum menyimpan.');
  if (status !== 200) throw new Error('Cloudflare '+path.split('?')[0]+' HTTP '+status);
  return JSON.parse(response.getContentText());
}
function cfNames_() { return Object.values(GW.SHEETS).concat(Object.values(GA.SHEETS)); }
function cfCell_(value, display) {
  const date = value instanceof Date;
  const text = display !== undefined ? display : date ? gwFormatDateTime_(value) : String(value);
  return [date ? {ms:value.getTime()} : value,text];
}
function cfValue_(cell) {
  const value = cell[0];
  return value && typeof value === 'object' ? new Date(value.ms) : value;
}

// One revision per logical table. Preserve both typed values and Indonesian display labels.
function cfTable_(name) {
  let {revision,body} = cfCall_('/read',{name});
  const rows = JSON.parse(body);
  function save() {
    const next = JSON.stringify(rows);
    if (next === body) return;
    revision = cfCall_('/save',{name,revision,body:next}).revision;
    body = next;
  }
  const table = {
    cloudflare:true, getName:()=>name, getLastRow:()=>rows.length,
    getLastColumn:()=>rows.reduce((max,row)=>Math.max(max,row.length),0),
    getMaxColumns:()=>Math.max(26,table.getLastColumn()),
    deleteRow(n) { if (n<2 || n>rows.length) throw new Error('Baris tidak valid'); rows.splice(n-1,1); save(); },
    appendRow(values) { rows.push(values.map(v=>cfCell_(v))); save(); },
    getRange(r,c,h=1,w=1) {
      const read = fn=>Array.from({length:h},(_,i)=>Array.from({length:w},(_,j)=>{
        const row = rows[r-1+i] || [];
        return fn(row[c-1+j] || ['','']);
      }));
      const range = {
        getValues:()=>read(cfValue_), getDisplayValues:()=>read(cell=>cell[1]),
        getValue:()=>range.getValues()[0][0], getDisplayValue:()=>range.getDisplayValues()[0][0],
        setValues(values) {
          if (values.length!==h || values.some(row=>row.length!==w)) throw new Error('Ukuran data tidak sesuai.');
          values.forEach((valuesRow,i)=>{
            while (rows.length < r+i) rows.push([]);
            const row = rows[r+i-1];
            while (row.length<c+w-1) row.push(['','']);
            valuesRow.forEach((v,j)=>{
              const old = cfValue_(row[c+j-1]);
              if (old!==v && !(v instanceof Date && old instanceof Date && +v===+old)) row[c+j-1]=cfCell_(v);
            });
          });
          save();
          return range;
        },
        setValue:v=>range.setValues([[v]]),
        clearContent:()=>range.setValues(read(()=>'')),
        setNumberFormat:()=>range
      };
      return range;
    }
  };
  return table;
}
const cfTables_ = Object.create(null);
function cfGet_(name) { return cfTables_[name] || (cfTables_[name]=cfTable_(name)); }
function cfBook_(source) {
  const names = cfNames_();
  return {
    getId:()=>source.getId(),getOwner:()=>source.getOwner(),getName:()=>source.getName(),
    getUrl:()=>source.getUrl(),getSheets:()=>source.getSheets(),
    getSheetByName:name=>names.includes(name) ? cfGet_(name) : source.getSheetByName(name)
  };
}
function cfStart_(name,mime,size) {
  const id = Utilities.getUuid().replace(/-/g,'');
  const {partSize} = cfCall_('/start',{id,name,mime,size});
  return {id,partSize,size,createdAt:Date.now(),cloudflare:true};
}
function cfPart_(id,offset,bytes) {
  return cfCall_('/part?id='+id+'&offset='+offset,bytes,true);
}
function cfInfo_(id) {
  if (!/^[a-f0-9]{32}$/.test(id)) throw new Error('ID media tidak valid.');
  const info = cfCall_('/info',{id});
  const url = cfOrigin_()+'/media/'+id;
  return Object.assign(info,{ok:true,ready:true,url,viewUrl:url,downloadUrl:url,updatedAt:gwFormatDateTime_(new Date(info.created))});
}
function cfUpload_(name,mime,bytes) {
  const session = cfStart_(name,mime,bytes.length);
  for (let offset=0;offset<bytes.length;offset+=session.partSize) {
    cfPart_(session.id,offset,bytes.slice(offset,offset+session.partSize));
  }
  return cfInfo_(session.id);
}
function cfChunk_(session,data) {
  const offset = Number(data.offset);
  if (!Number.isSafeInteger(offset) || offset<0 || Number(data.total)!==session.size ||
      !data.dataBase64 || data.dataBase64.length>8388608) throw new Error('Potongan media tidak valid.');
  const result = cfPart_(session.id,offset,Utilities.base64Decode(data.dataBase64));
  return {ok:true,nextOffset:result.nextOffset,completed:!!result.completed,
    recovered:!!result.recovered,fileId:result.completed ? session.id : ''};
}

// Editor-only import. Never overwrite an existing destination, even during retries.
function cfSources_() {
  if (cfEnabled_()) throw new Error('Impor dinonaktifkan saat Cloudflare aktif.');
  const source = gwOriginalSpreadsheet_();
  gaRequireSetupOwner_(source);
  const props = PropertiesService.getScriptProperties();
  const service = SpreadsheetApp.openById(props.getProperty(GW.SERVICE_SPREADSHEET_PROPERTY));
  return cfNames_().map(name=>{
    const sheet = (name===GW.SHEETS.services ? service : source).getSheetByName(name);
    if (!sheet || !sheet.getLastRow()) throw new Error('Tabel belum tersedia: '+name);
    const range = sheet.getDataRange();
    if (range.getFormulas().some(row=>row.some(Boolean))) throw new Error('Periksa formula di '+name);
    const labels = range.getDisplayValues();
    if (name===GW.SHEETS.announcements && !['berakhir tampil','kategori tampilan'].every(h=>labels[0].map(gwNormalize_).includes(h)))
      throw new Error('Perbarui skema pengumuman sebelum impor.');
    const rows = range.getValues().map((row,i)=>row.map((v,j)=>cfCell_(v,labels[i][j])));
    const bytes = Utilities.newBlob(JSON.stringify(rows)).getBytes().length;
    if (bytes>1800000) throw new Error('Tabel perlu dipecah: '+name);
    return {name,rows,bytes};
  });
}
function cfInventory_() {
  const tables = cfSources_();
  const folder = DriveApp.getFolderById(PropertiesService.getScriptProperties().getProperty(GA.IMAGE_FOLDER_PROPERTY));
  const files = folder.getFiles();
  let total=0, count=0, large=0, restricted=0;
  while(files.hasNext()) {
    const file=files.next();
    total+=file.getSize(); count++;
    if(file.getSize()>25000000) large++;
    if(!cfPublic_(file)) restricted++;
  }
  console.log(JSON.stringify({tables:tables.map(({name,rows,bytes})=>({name,count:rows.length-1,bytes})),count,total,large,restricted}));
}
function cfPublic_(file) {
  return [DriveApp.Access.ANYONE_WITH_LINK,DriveApp.Access.ANYONE].includes(file.getSharingAccess());
}
function cfCopyFile_(file) {
  if (!cfPublic_(file) || file.isTrashed()) throw new Error('Media nonpublik ditolak.');
  const props=PropertiesService.getScriptProperties();
  const key='CF_COPY_'+file.getId();
  const size=file.getSize();
  const stamp=file.getLastUpdated().getTime();
  const previous=props.getProperty(key);
  const state=previous ? JSON.parse(previous) : {
    stamp,size,session:cfStart_(file.getName(),file.getMimeType(),size),offset:0,checked:0
  };
  if (state.stamp!==stamp || state.size!==size) throw new Error('Media sumber berubah. Periksa salinan.');
  const {id,partSize}=state.session;
  const checkpoint=()=>props.setProperty(key,JSON.stringify(state));
  if (!previous) checkpoint();
  const source=(start,end)=>{
    if (size<=partSize) return file.getBlob().getBytes();
    const res=UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/'+file.getId()+'?alt=media&supportsAllDrives=true',{
      headers:{Authorization:'Bearer '+ScriptApp.getOAuthToken(),Range:'bytes='+start+'-'+end},
      muteHttpExceptions:true
    });
    if (res.getResponseCode()!==206 || res.getContent().length!==end-start+1) throw new Error('Rentang Drive tidak valid.');
    return res.getContent();
  };
  while (state.offset<size) {
    const end=Math.min(size,state.offset+partSize)-1;
    state.offset=cfPart_(id,state.offset,source(state.offset,end)).nextOffset;
    checkpoint();
  }
  const url=cfOrigin_()+'/media/'+id;
  const hash=bytes=>Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,bytes));
  while (state.checked<size) {
    const end=Math.min(size,state.checked+partSize)-1;
    const copy=UrlFetchApp.fetch(url,{headers:{Range:'bytes='+state.checked+'-'+end},followRedirects:false});
    if (![200,206].includes(copy.getResponseCode()) || hash(copy.getContent())!==hash(source(state.checked,end)))
      throw new Error('Verifikasi R2 gagal.');
    state.checked=end+1;
    checkpoint();
  }
  return {id,url};
}
function cfImport_() {
  const tables=cfSources_();
  const props=PropertiesService.getScriptProperties();
  const files=DriveApp.getFolderById(props.getProperty(GA.IMAGE_FOLDER_PROPERTY)).getFiles();
  const urls=Object.create(null);
  while(files.hasNext()) {
    const file=files.next();
    if (cfPublic_(file)) urls[file.getId()]=cfCopyFile_(file).url;
  }
  ['GALILEA_BIBLE_PDF_ID','GALILEA_HYMNAL_PDF_ID'].forEach(key=>{
    const id=props.getProperty(key);
    if (id) props.setProperty('CF_'+key,cfCopyFile_(DriveApp.getFileById(id)).id);
  });
  for (const {name,rows} of tables) {
    if (![GW.SHEETS.services,GA.SHEETS.admins,GA.SHEETS.audit].includes(name)) {
      rows.forEach(row=>row.forEach(cell=>cell.forEach((v,i)=>{
        if (typeof v==='string') cell[i]=v.replace(/https:\/\/(?:drive\.google\.com|drive\.usercontent\.google\.com|lh3\.googleusercontent\.com)\/[^\s"\\<>,;]+/g,url=>{
          const match=url.match(/(?:[?&]id=|\/d\/)([\w-]+)/);
          return match && urls[match[1]] || url;
        });
      })));
    }
    const body=JSON.stringify(rows);
    try { cfCall_('/save',{name,body,revision:0}); }
    catch (e) { if (!String(e).includes('Data berubah')) throw e; }
    if (cfCall_('/read',{name}).body!==body) throw new Error('Tujuan berbeda: '+name);
    console.log(name+' terverifikasi, '+(rows.length-1)+' baris.');
  }
}
