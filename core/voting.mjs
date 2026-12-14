const rules = new Set(['majority', 'approval', 'score', 'ranked', 'weighted']);
const sum = items => items.reduce((total, value) => total + value, 0);

export function openBox({ id, candidates, voters, rule = 'majority', dimensions = [], election = false, round = 1, deadline, tolerance = 0.01 }) {
  if (!rules.has(rule) || !candidates.length || !voters.length) throw new Error('表决缺少合法制度、候选或选民');
  if (new Set(candidates.map(x => x.id)).size !== candidates.length || new Set(voters.map(x => x.id)).size !== voters.length) throw new Error('候选或选民重复');
  const weights = (list, name) => {
    if (!list.length || list.some(item => !Number.isSafeInteger(item.weight) || item.weight < 0 || item.weight > 10000) || !sum(list.map(item => item.weight))) throw new Error(name + '权重须为非负整数，总和大于零');
  };
  if (rule === 'score') weights(dimensions, '维度');
  if (['score', 'weighted'].includes(rule)) weights(voters, '选民');
  return { id, candidates: structuredClone(candidates), voters: structuredClone(voters), rule, dimensions: structuredClone(dimensions), election, round, deadline, tolerance, quorum: Math.ceil(voters.length * 0.8) };
}

export function validateBallot(box, voterId, ballot) {
  if (!box.voters.some(voter => voter.id === voterId)) throw new Error('该选民不在冻结名单中');
  if (!ballot || typeof ballot !== 'object' || typeof ballot.abstain !== 'boolean' || typeof ballot.reason !== 'string' || !ballot.reason.trim()) throw new Error('选票必须包含明确选择与公开理由');
  const reason = ballot.reason.trim().slice(0, 1700);
  if (ballot.abstain) return { voterId, abstain: true, reason };
  const ids = new Set(box.candidates.map(candidate => candidate.id));
  if (box.rule === 'score') {
    const scores = ballot.scores;
    if (!scores || Object.keys(scores).length !== ids.size) throw new Error('评分必须覆盖全部候选');
    for (const candidateId of ids) {
      const values = scores[candidateId];
      if (!values || Object.keys(values).length !== box.dimensions.length || box.dimensions.some(d => !Number.isInteger(values[d.id]) || values[d.id] < 0 || values[d.id] > 5)) throw new Error('评分必须覆盖全部维度，分数为 0 至 5 的整数');
    }
    return { voterId, abstain: false, reason, scores };
  }
  const choices = ballot.choices;
  if (!Array.isArray(choices) || !choices.length || new Set(choices).size !== choices.length || choices.some(choice => !ids.has(choice))) throw new Error('选票包含非法、重复或空候选');
  if (['majority', 'weighted'].includes(box.rule) && choices.length !== 1) throw new Error('该表决仅可选择一个候选');
  if (box.election && choices.includes(voterId)) throw new Error('选举禁止自投');
  return { voterId, abstain: false, reason, choices };
}

function ranked(box, ballots) {
  const active = new Set(box.candidates.map(item => item.id));
  const rounds = [];
  while (active.size) {
    const tallies = Object.fromEntries([...active].map(key => [key, 0]));
    for (const ballot of ballots) {
      const first = ballot.choices.find(choice => active.has(choice));
      if (first) tallies[first]++;
    }
    const remaining = sum(Object.values(tallies));
    rounds.push({ tallies, remaining, exhausted: ballots.length - remaining });
    if (remaining < Math.ceil(box.voters.length / 2)) return { status:'no-decision', reason:'剩余有效排序票不足', rounds };
    const winner = [...active].find(key => tallies[key] * 2 > remaining);
    if (winner) return { status:'passed', winner, rounds, tallies };
    const low = Math.min(...Object.values(tallies));
    const lowest = [...active].filter(key => tallies[key] === low);
    if (lowest.length !== 1) return { status:'no-decision', reason:'最低位并列，交由用户裁定', rounds, tallies };
    active.delete(lowest[0]);
  }
  return { status:'no-decision', reason:'排序票无法形成结果', rounds };
}

export function tally(box, input) {
  const unique = new Map();
  for (const ballot of input) {
    if (unique.has(ballot.voterId)) throw new Error('重复提交的选票不能计票');
    unique.set(ballot.voterId, validateBallot(box, ballot.voterId, ballot));
  }
  const ballots = [...unique.values()];
  const active = ballots.filter(ballot => !ballot.abstain);
  const meta = { submitted: ballots.length, quorum: box.quorum, eligible:box.voters.length, abstained:ballots.length - active.length, ballots };
  if (ballots.length < box.quorum) return { ...meta, status:'no-decision', reason:'有效提交未达出席门槛' };
  if (!active.length) return { ...meta, status:'no-decision', reason:'没有非弃权选票' };
  if (box.rule === 'ranked') return { ...meta, ...ranked(box, active) };
  const weight = new Map(box.voters.map(voter => [voter.id, voter.weight ?? 1]));
  const raw = Object.fromEntries(box.candidates.map(candidate => [candidate.id, 0]));
  let denominator = 1;
  if (box.rule === 'score') {
    denominator = 5 * sum(box.dimensions.map(dimension => dimension.weight)) * sum(active.map(ballot => weight.get(ballot.voterId)));
    if (!denominator) return { ...meta, status:'no-decision', reason:'有效评分票权重为零' };
    for (const ballot of active) for (const key of Object.keys(raw)) {
      raw[key] += weight.get(ballot.voterId) * sum(box.dimensions.map(dimension => dimension.weight * ballot.scores[key][dimension.id]));
    }
  } else {
    for (const ballot of active) for (const key of ballot.choices) raw[key] += box.rule === 'weighted' ? weight.get(ballot.voterId) : 1;
  }
  const ordered = Object.keys(raw).sort((left, right) => raw[right] - raw[left]);
  const tallies = Object.fromEntries(ordered.map(key => [key, raw[key] / denominator]));
  const [first, second] = ordered;
  const absolute = box.rule === 'majority' || box.rule === 'weighted';
  const threshold = box.rule === 'weighted' ? sum([...weight.values()]) / 2 : box.voters.length / 2;
  const close = second !== undefined && (box.rule === 'score' ? tallies[first] - tallies[second] <= box.tolerance : raw[first] === raw[second]);
  if (absolute ? raw[first] > threshold : !close) return { ...meta, status:'passed', winner:first, tallies };
  if (box.round === 1 && second) return { ...meta, status:'runoff', tallies, finalists:ordered.filter(key => raw[key] >= raw[second]), reason: close ? '并列或分差过小' : '没有候选过半' };
  return { ...meta, status:'no-decision', tallies, reason:'决选后仍未形成有效结果' };
}
