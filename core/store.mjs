import { DatabaseSync } from 'node:sqlite';
import { randomBytes, createCipheriv, createDecipheriv, scryptSync, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const id = () => randomUUID();
export const now = () => new Date().toISOString();

function seal(key, scope, data) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv).setAAD(Buffer.from(scope));
  const encrypted = Buffer.concat([cipher.update(data), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]);
}

function unseal(key, scope, blob) {
  const data = Buffer.from(blob);
  const cipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12));
  cipher.setAAD(Buffer.from(scope));
  cipher.setAuthTag(data.subarray(12, 28));
  return Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]);
}

export function backupEncode(value, password) {
  if (typeof password !== 'string' || password.length < 8) throw new Error('备份密码至少需要 8 个字符');
  const salt = randomBytes(16);
  const encrypted = seal(scryptSync(password, salt, 32), 'council-backup-v1', Buffer.from(JSON.stringify(value)));
  return Buffer.concat([Buffer.from('CDK1'), salt, encrypted]);
}

export function backupDecode(data, password) {
  if (data.subarray(0, 4).toString() !== 'CDK1') throw new Error('无法识别备份格式');
  try {
    return JSON.parse(unseal(scryptSync(password, data.subarray(4, 20), 32), 'council-backup-v1', data.subarray(20)));
  } catch { throw new Error('备份密码错误或数据损坏'); }
}

export function openStore(directory, protect, reveal) {
  mkdirSync(directory, { recursive: true });
  const keyFile = join(directory, 'vault.key');
  let key;
  try { key = Buffer.from(reveal(readFileSync(keyFile)), 'base64'); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    key = randomBytes(32);
    writeFileSync(keyFile, protect(key.toString('base64')), { flag: 'wx', mode: 0o600 });
  }
  return new Store(join(directory, 'council.sqlite'), key);
}

export class Store {
  constructor(path, key) {
    this.key = key;
    this.path = path;
    this.db = new DatabaseSync(path);
    const version = this.db.prepare('PRAGMA user_version').get().user_version;
    if (version > 2) { this.db.close();throw new Error('数据版本高于当前应用，请使用兼容版本'); }
    this.db.exec('PRAGMA busy_timeout=3000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA secure_delete=ON;');
    if(version<2){
      let backup;
      try {
        if(version>0 && path!==':memory:') {
          backup=path+'.before-v2-'+Date.now()+'-'+id().slice(0,8)+'.bak';
          this.db.prepare('VACUUM INTO ?').run(backup);
        }
        this.tx(()=>this.db.exec(`CREATE TABLE IF NOT EXISTS records (
          type TEXT NOT NULL, id TEXT NOT NULL, project TEXT, data BLOB NOT NULL, PRIMARY KEY(type, id)
        ); CREATE INDEX IF NOT EXISTS records_project ON records(type, project);
        CREATE TABLE IF NOT EXISTS originals (id TEXT PRIMARY KEY, data BLOB NOT NULL);
        CREATE INDEX IF NOT EXISTS records_project_type ON records(project, type);
        PRAGMA user_version=2;`));
      } catch(error) {
        this.db.close();
        throw new Error('无法迁移应用数据库，原数据已保留。'+(backup?'迁移前备份：'+backup+'。':'')+error.message);
      }
    }
    this.db.exec(`CREATE TABLE IF NOT EXISTS pdf_page_cache (
      project TEXT NOT NULL, file TEXT NOT NULL, page INTEGER NOT NULL, data BLOB NOT NULL,
      PRIMARY KEY(project, file, page)
    );
    CREATE TABLE IF NOT EXISTS search_chunk_revisions (
      project TEXT NOT NULL, file TEXT NOT NULL, revision TEXT NOT NULL,
      PRIMARY KEY(project, file)
    );
    CREATE TRIGGER IF NOT EXISTS search_chunk_insert AFTER INSERT ON records
    WHEN NEW.type='chunk' AND NEW.project IS NOT NULL AND instr(NEW.id, ':')>0
    BEGIN
      INSERT INTO search_chunk_revisions VALUES (NEW.project, substr(NEW.id,1,instr(NEW.id,':')-1), 'r-' || hex(randomblob(8)))
      ON CONFLICT(project,file) DO UPDATE SET revision=excluded.revision;
    END;
    CREATE TRIGGER IF NOT EXISTS search_chunk_delete AFTER DELETE ON records
    WHEN OLD.type='chunk' AND OLD.project IS NOT NULL AND instr(OLD.id, ':')>0
    BEGIN
      INSERT INTO search_chunk_revisions VALUES (OLD.project, substr(OLD.id,1,instr(OLD.id,':')-1), 'r-' || hex(randomblob(8)))
      ON CONFLICT(project,file) DO UPDATE SET revision=excluded.revision;
    END;
    CREATE TRIGGER IF NOT EXISTS search_chunk_update AFTER UPDATE ON records
    WHEN NEW.type='chunk' AND instr(NEW.id, ':')>0
    BEGIN
      INSERT INTO search_chunk_revisions
        SELECT OLD.project, substr(OLD.id,1,instr(OLD.id,':')-1), 'r-' || hex(randomblob(8))
        WHERE OLD.project IS NOT NULL AND OLD.project IS NOT NEW.project
      ON CONFLICT(project,file) DO UPDATE SET revision=excluded.revision;
      INSERT INTO search_chunk_revisions
        SELECT NEW.project, substr(NEW.id,1,instr(NEW.id,':')-1), 'r-' || hex(randomblob(8)) WHERE NEW.project IS NOT NULL
      ON CONFLICT(project,file) DO UPDATE SET revision=excluded.revision;
    END;`);
  }
  tx(callback) {
    this.db.exec('BEGIN IMMEDIATE');
    try { const value = callback(); this.db.exec('COMMIT'); return value; }
    catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  put(type, value, project = value.projectId ?? null) {
    const blob = seal(this.key, type + ':' + value.id, Buffer.from(JSON.stringify(value)));
    const sql=type==='chunk'
      ? 'INSERT INTO records VALUES (?,?,?,?) ON CONFLICT(type,id) DO UPDATE SET project=excluded.project,data=excluded.data'
      : 'INSERT OR REPLACE INTO records VALUES (?, ?, ?, ?)';
    this.db.prepare(sql).run(type, value.id, project, blob);
    return value;
  }
  decode(row) { return JSON.parse(unseal(this.key, row.type + ':' + row.id, row.data)); }
  get(type, key) {
    const row = this.db.prepare('SELECT * FROM records WHERE type=? AND id=?').get(type, key);
    return row ? this.decode(row) : null;
  }
  list(type, project) {
    const rows = project === undefined
      ? this.db.prepare('SELECT * FROM records WHERE type=?').all(type)
      : this.db.prepare('SELECT * FROM records WHERE type=? AND project=?').all(type, project);
    return rows.map(row => this.decode(row));
  }
  chunksForFile(project,file){
    return this.db.prepare("SELECT * FROM records WHERE type='chunk' AND project=? AND id>=? AND id<?")
      .all(project,file+':',file+';').sort((a,b)=>Number(a.id.slice(file.length+1))-Number(b.id.slice(file.length+1)))
      .map(row=>this.decode(row));
  }
  searchChunkRevisions(project) {
    const rows=this.db.prepare('SELECT file,revision FROM search_chunk_revisions WHERE project=?').all(project);
    return new Map(rows.map(row=>[row.file,row.revision]));
  }
  keys(type,project) {
    return this.db.prepare('SELECT id FROM records WHERE type=? AND project=?').all(type,project).map(row=>row.id);
  }
  remove(type, key) { this.db.prepare('DELETE FROM records WHERE type=? AND id=?').run(type, key); }
  original(key, bytes) {
    if (bytes) {
      this.db.prepare('INSERT OR REPLACE INTO originals VALUES (?, ?)').run(key, seal(this.key, 'file:' + key, bytes));
      return;
    }
    const row = this.db.prepare('SELECT data FROM originals WHERE id=?').get(key);
    return row ? unseal(this.key, 'file:' + key, row.data) : null;
  }
  removeOriginal(key) { this.db.prepare('DELETE FROM originals WHERE id=?').run(key); }
  pdfPage(project, file, page) {
    const row=this.db.prepare('SELECT data FROM pdf_page_cache WHERE project=? AND file=? AND page=?').get(project,file,page);
    return row?unseal(this.key,`pdf-page:${project}:${file}:${page}`,row.data):null;
  }
  cachePdfPage(project,file,page,bytes) {
    this.db.prepare('INSERT OR IGNORE INTO pdf_page_cache VALUES (?, ?, ?, ?)').run(project,file,page,seal(this.key,`pdf-page:${project}:${file}:${page}`,bytes));
  }
  removePdfPages(project,file) { this.db.prepare('DELETE FROM pdf_page_cache WHERE project=? AND file=?').run(project,file); }
  pdfStorage(){
    const originals=this.db.prepare("SELECT originals.id,length(originals.data) AS bytes FROM originals JOIN records ON records.id=originals.id AND records.type='file'").all();
    const translations=this.db.prepare("SELECT id,length(data) AS bytes FROM records WHERE type='pdfTranslation'").all();
    const cache=this.db.prepare('SELECT COALESCE(SUM(length(data)),0) AS bytes, COUNT(*) AS count FROM pdf_page_cache').get();
    return {originals,translations,cache};
  }
  clearPdfCache(){
    return this.tx(()=>{
      const {bytes,count}=this.db.prepare('SELECT COALESCE(SUM(length(data)),0) AS bytes, COUNT(*) AS count FROM pdf_page_cache').get();
      this.db.exec('DELETE FROM pdf_page_cache');
      return {bytes,count};
    });
  }
  eraseProject(project) {
    this.tx(()=>{
      this.db.prepare("DELETE FROM originals WHERE id IN (SELECT id FROM records WHERE project=? AND type='file')").run(project);
      this.db.prepare('DELETE FROM pdf_page_cache WHERE project=?').run(project);
      this.db.prepare("DELETE FROM records WHERE project=? OR (type='project' AND id=?)").run(project,project);
      this.db.prepare('DELETE FROM search_chunk_revisions WHERE project=?').run(project);
    });
  }
  close() { this.db.close(); }
}
