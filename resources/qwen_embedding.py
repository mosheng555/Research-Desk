import base64
import json
import os
import sys
from pathlib import Path


def main():
    model = None
    tokenizer = None
    backend = None
    directory = Path(sys.argv[1])
    if not (directory / 'model.safetensors').is_file() or not (directory / 'tokenizer.json').is_file():
        raise ValueError('目录缺少 model.safetensors 或 tokenizer.json')
    if json.loads((directory / 'config.json').read_text(encoding='utf8')).get('model_type') != 'qwen3':
        raise ValueError('本地模型须使用 Qwen3 架构')

    for line in sys.stdin.buffer:
        try:
            item = json.loads(line)
            rows = item['texts']
            if not isinstance(rows, list) or not 1 <= len(rows) <= 24 or not all(isinstance(row, str) for row in rows):
                raise ValueError('无效的向量输入批次')
            if model is None:
                import torch
                import torch.nn.functional as F
                from transformers import AutoModel, AutoTokenizer

                torch.set_num_threads(min(4, max(1, (os.cpu_count() or 2) // 2)))
                torch.set_num_interop_threads(1)
                # CPU inference preserves GPU memory for the meeting model.
                backend = torch.device('cpu')
                tokenizer = AutoTokenizer.from_pretrained(directory, padding_side='left', local_files_only=True, trust_remote_code=False)
                model = AutoModel.from_pretrained(directory, local_files_only=True, trust_remote_code=False, use_safetensors=True, torch_dtype='auto', attn_implementation='sdpa').eval()

            prefix = 'Instruct: 检索包含参考资料中相关事实、约束或证据的文本片段。\nQuery: ' if item.get('query') else ''
            result = []
            for start in range(0, len(rows), 4):
                tokens = tokenizer([prefix + row[:6000] for row in rows[start:start + 4]], padding=True, truncation=True, max_length=512, return_tensors='pt').to(backend)
                with torch.inference_mode():
                    hidden = model(**tokens).last_hidden_state[:, -1, :]
                    vectors = F.normalize(hidden.float(), p=2, dim=1).cpu().numpy()
                result.extend(base64.b64encode(value.astype('<f4').tobytes()).decode('ascii') for value in vectors)
            output = {'id':item['id'], 'embeddings':result, 'dimension':len(vectors[0]), 'device':str(backend)}
        except Exception as error:
            output = {'id':item.get('id') if 'item' in locals() and isinstance(item, dict) else None, 'error':str(error)[:500]}
        sys.stdout.buffer.write(json.dumps(output, ensure_ascii=False).encode('utf-8') + b'\n')
        sys.stdout.buffer.flush()


if __name__ == '__main__':
    main()
