import { DatabaseSync } from 'node:sqlite';
import { setImmediate } from 'node:timers/promises';

const indexes = new WeakMap();
export const normalizeSearchText = value => String(value ?? '').normalize('NFKC').replace(/\s+/gu, ' ').trim();

class ProjectChunkIndex {
  constructor() {
    this.pending = Promise.resolve();
    this.rows = new Map();
    this.files = new Map();
    this.nextRow = 0;
  }

  reset(projectId) {
    this.db?.close();
    this.db = new DatabaseSync(':memory:');
    this.db.exec(`PRAGMA temp_store=MEMORY;
      CREATE VIRTUAL TABLE fragments USING fts5(text, content='', detail=none, tokenize='trigram case_sensitive 1');`);
    this.insert = this.db.prepare('INSERT INTO fragments(rowid,text) VALUES (?,?)');
    this.remove = this.db.prepare("INSERT INTO fragments(fragments,rowid,text) VALUES ('delete',?,?)");
    this.match = this.db.prepare('SELECT rowid FROM fragments WHERE fragments MATCH ?');
    this.projectId = projectId;
    this.rows.clear();
    this.files.clear();
    this.nextRow = 0;
  }

  removeFile(fileId) {
    for (const rowid of this.files.get(fileId)?.rows ?? []) {
      this.remove.run(rowid, this.rows.get(rowid).lower);
      this.rows.delete(rowid);
    }
    this.files.delete(fileId);
  }

  updateFile(store, fileId, revision) {
    const chunks = store.chunksForFile(this.projectId, fileId);
    this.removeFile(fileId);
    const rows = [];
    for (const [ordinal, chunk] of chunks.entries()) {
      const text = normalizeSearchText(chunk.text);
      if (!text) continue;
      const rowid = ++this.nextRow;
      const lower = text.toLowerCase();
      this.insert.run(rowid, lower);
      this.rows.set(rowid, {
        id:chunk.id, fileId, ordinal, text, lower, location:chunk.location,
        embedding:!chunk.vision && !chunk.location?.startsWith('人工说明') && chunk.embedding
          ? Buffer.from(chunk.embedding, 'base64') : null,
        embeddingVersion:chunk.embeddingVersion,
      });
      rows.push(rowid);
    }
    this.files.set(fileId, { revision, rows });
  }

  async refresh(store, getFiles, yieldBetweenFiles) {
    const files = getFiles();
    const revisions = store.searchChunkRevisions(this.projectId);
    let updated = 0;
    for (const fileId of this.files.keys()) {
      if (!files.has(fileId)) this.removeFile(fileId);
    }
    for (const fileId of files.keys()) {
      const revision = revisions.get(fileId) ?? 0;
      if (this.files.get(fileId)?.revision === revision) continue;
      this.db.exec('BEGIN');
      try {
        this.updateFile(store, fileId, revision);
        this.db.exec('COMMIT');
      } catch (error) {
        this.db.exec('ROLLBACK');
        throw error;
      }
      if (yieldBetweenFiles && ++updated % 8 === 0) await setImmediate();
    }
    return files;
  }

  candidates(forms) {
    const matches = new Map();
    for (const [term, alias] of forms) {
      const characters = Array.from(term);
      const grams = [...new Set(characters.slice(0,-2).map((_,i)=>characters.slice(i,i+3).join('')))];
      const rowids = grams.length && !term.includes('\0')
        ? this.match.iterate(grams.slice(0,32).map(gram=>'"'+gram.replaceAll('"','""')+'"').join(' AND '))
        : this.rows.keys();
      for (const candidate of rowids) {
        const rowid = typeof candidate==='number'?candidate:candidate.rowid;
        if (matches.has(rowid)) continue;
        const row = this.rows.get(rowid);
        const offset = row.lower.indexOf(term);
        if (offset >= 0) matches.set(rowid, {row, term, alias, offset});
      }
    }
    return [...matches.values()];
  }
}

export function withProjectChunkIndex(store, projectId, getFiles, work) {
  if (!indexes.has(store)) indexes.set(store, new ProjectChunkIndex());
  const index = indexes.get(store);
  const result = index.pending.then(async () => {
    if (index.projectId !== projectId) index.reset(projectId);
    try {
      await index.refresh(store, getFiles, true);
      // Check once more after yielding to imports or indexing writes.
      const files = await index.refresh(store, getFiles, false);
      return await work(index, files);
    } catch (error) {
      index.reset(projectId);
      throw error;
    }
  });
  index.pending = result.then(() => {}, () => {});
  return result;
}
