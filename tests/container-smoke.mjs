import assert from 'node:assert/strict';
import { executePython } from '../core/tools.mjs';

const runtime=await executePython(`import os, socket
print('UID', os.getuid())
print('SUM', sum([1,2,3]))
try:
 with open('/test-output', 'w') as file: file.write('failure')
except OSError:
 print('READ_ONLY')
print('INTERFACES', ','.join(name for _,name in socket.if_nameindex()))
try:
 with open('/sys/fs/cgroup/memory.max') as file: print('MEMORY_LIMIT',file.read().strip())
except OSError:
 pass
`);
assert.equal(runtime.exitCode,0,runtime.output);
assert.match(runtime.output,/UID 65534/);
assert.match(runtime.output,/SUM 6/);
assert.match(runtime.output,/READ_ONLY/);
assert.match(runtime.output,/INTERFACES lo\r?\n/);
console.log(runtime.output);
const timed=await executePython('import time; time.sleep(22)');
assert.equal(timed.expired,true);
console.log('timeout passed');
