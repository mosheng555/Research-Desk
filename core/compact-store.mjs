import { DatabaseSync } from 'node:sqlite';
import { workerData,parentPort } from 'node:worker_threads';

let db;
try{
  db=new DatabaseSync(workerData);
  db.exec('PRAGMA busy_timeout=3000; PRAGMA synchronous=FULL; VACUUM;');
  const result=db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get();
  parentPort.postMessage(!result.busy);
}catch{
  parentPort.postMessage(false);
}finally{
  db?.close();
}
