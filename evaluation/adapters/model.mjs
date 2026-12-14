// 模型适配层：fixture 模式用脚本化固定响应，live 模式经 core/provider.mjs 的 Qwen 连接配置端点。
// 只替换模型本身；业务代码、Store、检索与评分全部走真实实现。
import { Qwen } from '../../core/provider.mjs';

export class MockModel {
  constructor(script = [], name = 'mock-model') {
    this.name = name;
    this.script = script;
    this.calls = [];
    this.usage = { calls: 0, tokens: 0 };
  }
  async chat(messages, options = {}) {
    const text = JSON.stringify(messages ?? []);
    const entry = this.script.find(item => item.match === undefined || item.match.test(text));
    this.calls.push({ at: Date.now(), matched: entry?.name ?? null, options: Object.keys(options), messages: structuredClone(messages) });
    this.usage.calls++;
    if (!entry) {
      const error = new Error('Mock 模型没有匹配脚本：' + text.slice(0, 200));
      error.noScript = true;
      throw error;
    }
    const result = await entry.respond(messages, options, this.calls.length - 1);
    const tools = (result?.toolCalls ?? []).map(call => call.function?.name).filter(Boolean);
    this.calls[this.calls.length - 1].tools = tools;
    if (Number.isFinite(result?.usage?.total_tokens)) this.usage.tokens += result.usage.total_tokens;
    return result ?? { text: '' };
  }
  schedule() { return Promise.resolve(() => {}); }
}

export function liveModel(config, usageSink = []) {
  if (!config.apiKey) throw new Error('缺少 live 模型密钥（环境变量 ' + config.apiKeyEnv + '）');
  return new Qwen(
    () => config.apiKey,
    fetch,
    () => 2,
    () => ({ baseUrl: config.baseUrl, model: config.model }),
    usage => usageSink.push(usage),
  );
}