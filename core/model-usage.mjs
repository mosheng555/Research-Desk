const useFields = ['summary','translation','discussion','comparison','other'];
const count = value => Number.isSafeInteger(value) && value >= 0;

function localDate(date) {
  return [date.getFullYear(),date.getMonth()+1,date.getDate()].map(value=>String(value).padStart(2,'0')).join('-');
}

export function todayUsage(store, date = new Date()) {
  const id = localDate(date);
  const saved=store.get('dailyModelUsage',id);
  if(saved){saved.byKind.comparison??=0;return saved;}
  return {
    id,total:0,reported:0,unreported:0,prompt:0,completion:0,splitReported:0,
    byKind:Object.fromEntries(useFields.map(key=>[key,0])),
  };
}

export function recordUsage(store, kind, usage, date = new Date()) {
  const prompt = usage?.prompt_tokens;
  const completion = usage?.completion_tokens;
  const split = count(prompt) && count(completion) && count(prompt+completion);
  const total = count(usage?.total_tokens) ? usage.total_tokens : split ? prompt+completion : null;
  return store.tx(()=>{
    const record = todayUsage(store,date);
    if (total === null) record.unreported++;
    else {
      record.total+=total;
      record.reported++;
      record.byKind[useFields.includes(kind)?kind:'other']+=total;
      if (split) {
        record.prompt+=prompt;
        record.completion+=completion;
        record.splitReported++;
      }
    }
    return store.put('dailyModelUsage',record);
  });
}
