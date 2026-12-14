export const roles = [
  ['chair','主持人','整理议程和分歧，公平记录各方理由，不更改票数。',false,'主'],
  ['design','方案设计者','提出可比较的选项，清楚说明假设、亮点和适用范围。',true,'设'],
  ['evidence','证据核验者','核对材料与主张，把事实、推断、冲突、缺证分别标明。',true,'证'],
  ['risk','风险审查者','检查失败条件与反例，按影响列举风险与缓解措施。',true,'风'],
  ['execution','执行规划者','给出依赖、步骤、资源和完成标准，核查可操作性。',true,'行'],
  ['cost','成本评估者','统一成本口径，比较预算、人力、时间和敏感因素。',true,'本'],
  ['value','用户价值代表','依据用户目标和约束权衡方案，指出值得保留的异议。',true,'值'],
  ['review','记录与复核员','核查关键主张与引用，维护尚未解决的问题，保留少数意见。',false,'核'],
].map(([id, name, instructions, voter, avatar]) => ({ id, name, instructions, voter, avatar, enabled:true, fileIds:null, tools:['evidence', 'calculate'], maxTokens:1800, weight:1 }));

const moderator = '先明确本场要做的决定、硬约束和评价标准，再组织各角色独立陈述。区分已知事实、假设和未知。比较方案时说明各自何时适用，保留实质分歧。结论注明引用、证据不足之处、行动负责人、触发条件和验收标准。程序计票结果与主持人建议分开写。';
const evidence = '逐项核对影响决策的数字、单位、时间范围、分母和来源。给出能定位的原文引用，区分原文、推断、材料冲突和缺证。资料不足时列出需要补取的材料或验证动作，禁止编造页码或来源。';
const risk = '选出最可能改变决策的 2–3 项风险或反例。逐项说明触发条件、可观察的预警、影响范围、预防措施和停止或回退条件。证据不足时写清不确定性，避免把猜测写成已发生事实。';
const execution = '把推荐方案拆成可执行的试点和后续步骤。写清顺序、所需资源、角色责任、截止条件和可验证的完成标准。指出必须先核实的依赖，给出暂停、回滚或扩大的条件。';
const proposal = '独立给出 2–3 个实质不同的方案，包含可行时的维持现状方案。按同一目标和约束比较收益、成本与前提，并说明何种证据会改变你的推荐。优先提出可逆、可验证的下一步。';
const budget = '统一成本基准、币种、税费、人数范围、时间范围和单位。明确区分材料给出的数值、计算结果和估算。给出简短算式与敏感因素，指出什么阈值会改变选择。缺数时保留未知。';
const value = '从最终使用者和决策者的目标出发，列出最重要的取舍。区分必须满足与可以妥协的要求。说明对不同用户或利益相关方的影响，以及什么指标可以验证好处。';

const presetRole = (id,name,instructions) => ({ ...(roles.find(role=>role.id===id)??roles[1]), id, name, avatar:name.slice(0,1), instructions, voter:!['chair','review'].includes(id), maxTokens:1250 });
const chair = (task='') => presetRole('chair','主持人',moderator+(task?' '+task:''));
const verify = (extra='') => presetRole('evidence','证据核验者',evidence+(extra?' '+extra:''));

export const rolePresets = [
  { id:'quick',name:'快速判断',description:'小问题、日常取舍和首次体验，建议一轮。',rounds:1,mode:'roundtable',roles:[chair(),presetRole('design','方案分析者',proposal),presetRole('evidence','事实与风险核验者',evidence+' 最后挑出一个足以推翻结论的风险，给出验证方法。')] },
  { id:'decision',name:'通用方案决策',description:'在多个选项间比较证据、风险与可执行性。',rounds:2,mode:'roundtable',roles:[chair(),presetRole('design','方案设计者',proposal),verify(),presetRole('risk','风险审查者',risk),presetRole('execution','执行规划者',execution)] },
  { id:'research',name:'科研与材料评审',description:'研究计划、论文材料、方法设计和证据质量。',rounds:2,mode:'review',roles:[chair('最终区分现有材料能够支持的结论与待验证假设。'),verify('区分原始研究、二手概述和作者推测。'),presetRole('design','研究方法审查者','检查研究问题、设计、对照、样本选择和可能的混杂。分别说明描述性、关联性与因果主张能获得何种支持；提出最低成本的补充验证。'),presetRole('risk','统计与可复现性审查者','检查样本量、独立重复、效应量、不确定性和统计口径。缺少数据时写清无法复算的原因。给出复现所需材料、质控点与可检验的替代解释。'),presetRole('execution','复核计划者',execution+' 优先排出能区分竞争假设的验证步骤，给出纳入、停止和复核条件。')] },
  { id:'product',name:'产品与用户需求',description:'需求优先级、功能取舍、上线和验证方案。',rounds:2,mode:'roundtable',roles:[chair('输出首要用户问题、版本范围与验证指标。'),presetRole('value','用户研究者',value+' 把已观察的用户行为与未经验证的用户假设分开。'),presetRole('design','产品方案设计者',proposal+' 比较典型任务路径和交互成本。'),presetRole('cost','商业与资源评估者',budget+' 评估机会成本，并注明收入或转化是假设还是实测。'),presetRole('execution','上线和实验规划者',execution+' 设计可比较的指标与最小试验。')] },
  { id:'engineering',name:'技术与架构评审',description:'技术选型、设计评审、交付计划和运行风险。',rounds:2,mode:'review',roles:[chair('明确功能约束、验收方式、暂缓事项与上线门槛。'),presetRole('design','系统架构师',proposal+' 按数据流、依赖、接口兼容性、复杂度与维护成本比较。'),presetRole('evidence','测试与验证工程师',evidence+' 针对正常路径、失败恢复、边界和兼容性列出可实测的验收用例。'),presetRole('risk','可靠性评审者',risk+' 核对可观测性、隔离、备份与恢复演练。'),presetRole('execution','交付负责人',execution+' 提供分阶段迁移、回滚点和上线监控指标。')] },
  { id:'procurement',name:'采购与成本评估',description:'比价、供应商、预算、合同条款和验收。',rounds:2,mode:'roundtable',roles:[chair('用同一基准比较候选，并单列仍需核实的条款。'),presetRole('cost','成本与预算评估者',budget+' 将一次性费用、持续费用和退出成本分开。'),presetRole('evidence','采购证据核验者',evidence+' 查验报价范围、有效期、缺项和交付证据。'),presetRole('risk','供应与履约风险审查者',risk+' 检查替代性、单点依赖和响应承诺。'),presetRole('execution','试点与验收设计者',execution+' 写出试点和合同验收时可客观衡量的门槛。')] },
  { id:'creative',name:'创意构思与筛选',description:'创意发散、选题、内容企划和概念对比。',rounds:2,mode:'contest',roles:[chair('先收集差异化方向，再按目标受众、辨识度和可实现性筛选。'),presetRole('design','创意生成者','独立提交至少两个差异明显的创意。每个给出目标受众、核心概念、具体例子和约束，不把其他角色的设想原样改写。'),presetRole('value','受众与表达评审',value+' 说明信息是否清楚、可信和容易记住，给出一项改写示例。'),presetRole('execution','落地制作评审',execution+' 标清制作成本、交付范围和可复用部分。'),presetRole('risk','反例与差异化评审',risk+' 找出同质化或可能误读的地方，提出保留原目标的替代方向。')] },
  { id:'delivery',name:'执行计划与任务分工',description:'排期、职责、资源、交接与验收。',rounds:2,mode:'delegation',roles:[chair('列出依赖关系、负责人及交接物，分歧保留在报告中。'),presetRole('design','工作拆解者',execution+' 把任务拆成能并行的工作包，标清输入、输出和前置。'),presetRole('cost','资源排期者',budget+' 估算资源冲突与关键路径，提供至少两种排期方式。'),presetRole('risk','验收与风险负责人',risk+' 核对每个工作包的验收条件和升级路径。'),presetRole('value','交接评审者',value+' 从接收人角度核对交接物是否足够接手，给出缺项清单。')] },
];

export const dimensions = [
  { id:'value', name:'目标匹配', weight:35 }, { id:'feasibility', name:'可行性', weight:30 },
  { id:'cost', name:'资源效率', weight:20 }, { id:'risk', name:'风险可控', weight:15 },
];

export const modes = {
  roundtable: { name:'圆桌决策', guidance:'综合比较路径，聚焦真实分歧。' },
  debate: { name:'正式辩论', guidance:'提出正反立场，引用对方明确主张，逐项交叉质询与回应。' },
  contest: { name:'提案竞赛', guidance:'独立提出多样方案，比较时使用方案编号，勿依作者身份评价。' },
  anonymous: { name:'匿名分轮评价', guidance:'只依据匿名编号、材料与规则评价，修订时说明分数变化的原因。' },
  review: { name:'审查复核', guidance:'优先查验硬约束、证据和风险，明确现有方案的修改要求。' },
  delegation: { name:'任务分工', guidance:'围绕依赖、交接物和验收标准拆解任务，提出不同的分工组合。' },
};

export const nodeTypes = {
  visual:'查看 PDF 页面', roster:'安排角色', web:'联网查资料', webpage:'生成网页',
  brief:'任务简报', analysis:'独立意见', election:'选举', discussion:'交叉讨论',
  evidence:'资料复核', proposals:'冻结方案', voting:'方案表决', report:'生成报告',
  verify:'核对结论依据', compare:'整理决策变化',
  agent:'角色调用', human:'人工检查', condition:'条件分支', parallel:'角色并行', join:'汇合', loop:'限次循环', export:'生成产物',
};

export function chatFlow(visual,{direct=false,web=false,page=false,workspace=false,focused=false,verify=false,compare=false}={}) {
  const names=[
    ...(web?['web']:[]),...(visual?['visual']:[]),
    ...(workspace?['workspace']:page?['webpage']:direct||focused?['report']:['roster','analysis','discussion','proposals','voting','report']),
    ...(verify?['verify']:[]),
    ...(compare?['compare']:[]),
  ];
  return {start:names[0],nodes:names.map((type,index)=>({id:type,type,next:names[index+1]??null,x:60+(index%4)*160,y:45+Math.floor(index/4)*120}))};
}

export function defaultFlow(election) {
  const kinds = ['brief','analysis', ...(election ? ['election'] : []), 'discussion','evidence','proposals','voting','report'];
  return { start:kinds[0], nodes:kinds.map((type, index) => ({ id:type, type, next:kinds[index + 1] ?? null, x:60 + (index % 4) * 160, y:45 + Math.floor(index / 4) * 120 })) };
}

export function validateWorkflow(flow) {
  if (!flow || !Array.isArray(flow.nodes) || flow.nodes.length < 1 || flow.nodes.length > 50) throw new Error('工作流需要 1 到 50 个节点');
  const nodes = new Map(flow.nodes.map(node => [node.id, node]));
  if (nodes.size !== flow.nodes.length || !nodes.has(flow.start)) throw new Error('节点编号重复或缺少起点');
  const seen = new Set();
  const stack = new Set();
  function visit(key, from) {
    if (!key) return;
    const node = nodes.get(key);
    if (!node || (!Object.hasOwn(nodeTypes, node.type)&&node.type!=='workspace')) throw new Error('存在未知节点或连接');
    if (stack.has(key)) {
      if (from?.type === 'loop' && from.repeat === key && Number.isInteger(from.limit) && from.limit >= 1 && from.limit <= 8) return;
      throw new Error('环路必须经过一个限制次数的循环节点');
    }
    if (seen.has(key)) return;
    seen.add(key);
    stack.add(key);
    if (node.type === 'condition' && (!node.next || !node.otherwise)) throw new Error('条件节点必须设定两个出口');
    if (node.type === 'loop' && (!node.repeat || !node.next || !Number.isInteger(node.limit) || node.limit < 1 || node.limit > 8)) throw new Error('循环需要 1–8 次、重复和退出目标');
    if (node.type === 'parallel' && nodes.get(node.next)?.type !== 'join') throw new Error('并行角色节点必须接入汇合节点');
    visit(node.next, node);
    if (node.type === 'condition') visit(node.otherwise, node);
    if (node.type === 'loop') visit(node.repeat, node);
    stack.delete(key);
  }
  visit(flow.start);
  if (seen.size !== nodes.size || !flow.nodes.some(node => !node.next)) throw new Error('工作流包含不可到达节点或没有结束节点');
  return flow;
}
