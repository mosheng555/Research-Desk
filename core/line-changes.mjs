const lines = text => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];

export function lineChanges(before, after) {
  if (before === null) return [{id:0, before:[], after:lines(after)}];
  const original = lines(before), updated = lines(after);
  const groups = [];
  function append(changed, left, right) {
    let group = groups.at(-1);
    if (!group || (group.id !== null) !== changed) {
      group = {id:changed?groups.length:null,before:[],after:[]};
      groups.push(group);
    }
    if (left !== undefined) group.before.push(left);
    if (right !== undefined) group.after.push(right);
  }
  let start=0, end=original.length, newEnd=updated.length;
  while (start<end && start<newEnd && original[start]===updated[start]) {
    append(false,original[start],updated[start]);
    start++;
  }
  while (end>start && newEnd>start && original[end-1]===updated[newEnd-1]) {end--;newEnd--;}
  const columns = newEnd-start+1;
  if ((end-start+1)*columns > 1_000_000) {
    for(let i=start;i<end;i++)append(true,original[i],undefined);
    for(let j=start;j<newEnd;j++)append(true,undefined,updated[j]);
  } else {
    const table = new Uint32Array((end-start+1)*columns);
    const index = (i,j) => (i-start)*columns+j-start;
    for (let i=end-1;i>=start;i--) for(let j=newEnd-1;j>=start;j--) {
      table[index(i,j)] = original[i]===updated[j] ? 1+table[index(i+1,j+1)] : Math.max(table[index(i+1,j)],table[index(i,j+1)]);
    }
    let i=start, j=start;
    while(i<end||j<newEnd) {
      if (i<end&&j<newEnd&&original[i]===updated[j]) append(false,original[i++],updated[j++]);
      else if (i<end&&(j===newEnd||table[index(i+1,j)]>=table[index(i,j+1)])) append(true,original[i++],undefined);
      else append(true,undefined,updated[j++]);
    }
  }
  for(let i=end,j=newEnd;i<original.length;i++,j++)append(false,original[i],updated[j]);
  return groups;
}

export function selectedChangeText(before, after, selected) {
  if (selected===undefined) return after;
  const groups=lineChanges(before,after);
  if (!Array.isArray(selected)||!selected.length) throw new Error('请至少选择一处改动');
  const enabled=new Set(selected);
  if ([...enabled].some(id=>!Number.isInteger(id)||groups[id]?.id!==id)) throw new Error('找不到选中的改动');
  return groups.flatMap(group=>enabled.has(group.id)?group.after:group.before).join('');
}
