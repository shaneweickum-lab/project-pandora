import type { Dtype, ModelInfo, OnnxVariant } from './types';

const HF = 'https://huggingface.co';
const SUFFIX: Record<string, Dtype> = { '': 'fp32', _fp16: 'fp16', _quantized: 'q8', _int8: 'int8', _uint8: 'uint8', _q4: 'q4', _q4f16: 'q4f16', _bnb4: 'bnb4' };
export const DTYPE_BYTES: Record<Dtype, number> = { fp32: 4, fp16: 2, q8: 1, int8: 1, uint8: 1, q4: 0.5, q4f16: 0.5, bnb4: 0.5 };
const SIDECAR = ['config.json', 'generation_config.json', 'tokenizer.json', 'tokenizer_config.json', 'special_tokens_map.json', 'vocab.json', 'merges.txt'];

interface RawModel {
  id: string; sha?: string; pipeline_tag?: string; tags?: string[]; downloads?: number; gated?: boolean | string;
  safetensors?: { total?: number }; siblings?: { rfilename: string; size?: number }[];
  config?: { architectures?: string[]; model_type?: string; tokenizer_config?: { chat_template?: unknown } };
  cardData?: { license?: string };
}

/** Pure: turn a Hub API record (fetched with ?blobs=true) into a ModelInfo. */
export function parseModel(raw: RawModel, configJson?: { max_position_embeddings?: number; max_seq_len?: number }): ModelInfo {
  const files = (raw.siblings ?? []).map(s => ({ name: s.rfilename, size: s.size ?? 0 }));
  const names = new Set(files.map(f => f.name));
  const variants: OnnxVariant[] = [];
  for (const [suf, dtype] of Object.entries(SUFFIX)) {
    const base = `onnx/model${suf}.onnx`;
    if (!names.has(base)) continue;
    const group = files.filter(f => f.name === base || f.name.startsWith(`${base}_data`));
    variants.push({ dtype, modelBytes: group.reduce((a, f) => a + f.size, 0), files: group.map(f => f.name) });
  }
  const tags = raw.tags ?? [];
  const lic = tags.find(t => t.startsWith('license:'))?.slice(8) ?? raw.cardData?.license ?? null;
  const idl = raw.id.toLowerCase();
  const chat = !!raw.config?.tokenizer_config?.chat_template;
  const tuning = /instruct|[-_]chat|[-_]it\b|[-_]sft/.test(idl) ? 'instruct' : chat && !/base/.test(idl) ? 'instruct' : /base/.test(idl) ? 'base' : 'unknown';
  return {
    id: raw.id, revision: raw.sha ?? '', params: raw.safetensors?.total ?? null,
    architectures: raw.config?.architectures ?? [], modelType: raw.config?.model_type ?? null, license: lic, tags,
    downloads: raw.downloads ?? 0, pipeline: raw.pipeline_tag ?? null, hasTokenizer: names.has('tokenizer.json') || names.has('tokenizer.model'),
    hasChatTemplate: chat, tuning, files, variants, sidecarBytes: files.filter(f => SIDECAR.includes(f.name)).reduce((a, f) => a + f.size, 0),
    formats: {
      onnx: variants.length > 0, safetensors: files.some(f => f.name.endsWith('.safetensors')), gguf: files.some(f => f.name.endsWith('.gguf')),
      pytorch: files.some(f => /pytorch_model.*\.bin$/.test(f.name)), mlc: names.has('mlc-chat-config.json'),
    },
    contextWindow: configJson?.max_position_embeddings ?? configJson?.max_seq_len ?? null, gated: !!raw.gated,
  };
}

const j = async <T>(url: string, signal?: AbortSignal): Promise<T> => {
  const r = await fetch(url, { signal }); if (!r.ok) throw new Error(`Hugging Face responded ${r.status} for ${url.replace(HF, '')}`); return r.json();
};

/** Look up one repository by id, optionally pinned to a revision (commit sha). */
export async function fetchModel(id: string, revision?: string, signal?: AbortSignal): Promise<ModelInfo> {
  if (!/^[\w.-]+\/[\w.-]+$/.test(id)) throw new Error('Repository id must look like owner/name');
  const raw = await j<RawModel>(`${HF}/api/models/${id}${revision ? `/revision/${revision}` : ''}?blobs=true`, signal);
  let cfg: { max_position_embeddings?: number } | undefined;
  try { cfg = await j(`${HF}/${id}/resolve/${raw.sha ?? 'main'}/config.json`, signal); } catch { cfg = undefined; }
  return parseModel(raw, cfg);
}

export interface SearchOpts { query?: string; limit?: number; onnxOnly?: boolean }
/** Discover candidate text-generation repositories. Results are NOT validated; call assessModel on details. */
export async function searchModels(o: SearchOpts, signal?: AbortSignal): Promise<{ id: string; downloads: number; likes: number; sha: string; tags: string[] }[]> {
  const p = new URLSearchParams({ pipeline_tag: 'text-generation', sort: 'downloads', limit: String(o.limit ?? 30) });
  if (o.onnxOnly !== false) p.set('filter', 'transformers.js');
  if (o.query) p.set('search', o.query);
  const r = await j<{ id: string; downloads: number; likes: number; sha: string; tags: string[] }[]>(`${HF}/api/models?${p}`, signal);
  return r.map(m => ({ id: m.id, downloads: m.downloads, likes: m.likes, sha: m.sha, tags: m.tags }));
}
