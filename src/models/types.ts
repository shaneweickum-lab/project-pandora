export type Dtype = 'fp32' | 'fp16' | 'q8' | 'int8' | 'uint8' | 'q4' | 'q4f16' | 'bnb4';

export interface OnnxVariant { dtype: Dtype; modelBytes: number; files: string[] }

export interface ModelInfo {
  id: string; revision: string; params: number | null; architectures: string[]; modelType: string | null;
  license: string | null; tags: string[]; downloads: number; pipeline: string | null;
  hasTokenizer: boolean; hasChatTemplate: boolean; tuning: 'instruct' | 'base' | 'unknown';
  files: { name: string; size: number }[]; variants: OnnxVariant[]; sidecarBytes: number;
  formats: { onnx: boolean; safetensors: boolean; gguf: boolean; pytorch: boolean; mlc: boolean };
  contextWindow: number | null; gated: boolean;
}

export type Runtime = 'transformers.js' | 'webllm' | 'none';
export interface DeviceCaps { webgpu: boolean; wasm: boolean; deviceMemoryGB?: number; maxBufferSize?: number }

export interface Assessment {
  status: 'compatible' | 'conditional' | 'incompatible';
  runtime: Runtime; reasons: string[]; guidance: string[];
  inRange: boolean;
  options: { dtype: Dtype; downloadBytes: number; runtimeMemoryBytes: number; fit: 'ok' | 'tight' | 'too-large' | 'unknown' }[];
  structuredOutput: 'untested';
}
