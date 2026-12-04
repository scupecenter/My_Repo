import { transformSync } from 'rolldown/utils';
import fs from 'fs';
let bad=0;
for (const f of process.argv.slice(2)) {
  try { transformSync(f, fs.readFileSync(f,'utf8'), { lang: f.endsWith('x')?'tsx':'ts' }); }
  catch (e) { bad++; console.log('BAD', f, String(e.message).split('\n').slice(0,3).join(' ').slice(0,200)); }
}
console.log('checked', process.argv.length-2, 'bad', bad);
