import type {
  Api,
  RunView,
  SampleProgress,
  SampleRecord,
  SampleState,
} from "../shared/fingerprint-schema.ts";

export interface SdkDiagnostic {
  index: number;
  parsed_numbers: number;
  minimum_numbers: number;
  accepted: boolean;
  raw_out_of_range_count: number;
}

export interface SdkAnalysisResult {
  model: string;
  display_name: string;
  family: string;
  family_name: string;
  score: number;
  probability: number | null;
}

export interface SdkAnalysis {
  decision: "scored" | "partial" | "unscorable" | "not_model";
  prediction: string;
  prediction_name: string;
  family_prediction: string;
  family_prediction_name: string;
  results: SdkAnalysisResult[];
  ranking_score: number | null;
  probability: number | null;
  probability_status: "unavailable" | "reference_calibrated";
  probability_scope: string | null;
  calibration: {
    method: string;
    run: string;
    tau: number;
    sha256: string | null;
  } | null;
  used_outputs: number;
  diagnostics: SdkDiagnostic[];
  sequence: {
    autocorrelation: number;
    small_step_share: number;
    model_like: boolean;
  } | null;
  method: string;
  model_version: { base_sha256: string };
  evidence: {
    insufficient: boolean;
    label: string;
    reason: string;
    threshold: null;
    method: string;
  };
}

export interface SdkOutput {
  text: string;
  expected_count: number;
}

export interface SdkChallenge {
  id: string;
  expected_count: number;
  prompt: string;
}

export interface SdkSample {
  state: SampleState;
  text: string;
  raw_text: string;
  count: number;
  expected_count: number;
  first_byte_ms: number | null;
  response_model: string | null;
  response_id: string | null;
  error: string | null;
}

export interface DetectConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  api?: Api;
  effort?: string;
  stream?: boolean;
  count?: number;
  parallel?: number;
  timeout?: number;
  strict?: boolean;
}

export interface DetectOptions {
  signal?: AbortSignal;
  onSample?: (index: number, sample: SdkSample) => void;
}

export interface DetectResult {
  challenges: SdkChallenge[];
  samples: SdkSample[];
  analysis: SdkAnalysis | null;
  error: string | null;
}

export interface LoadOptions {
  source?: string | readonly string[];
  cache?: string;
  ttl?: number;
}

export interface DetectorLike {
  readonly builtAt: string;
  analyze(outputs: SdkOutput[], options?: { strict?: boolean }): SdkAnalysis;
  detect(config: DetectConfig, options?: DetectOptions): Promise<DetectResult>;
}

export type BuildRequestResult =
  | { url: string; headers: Record<string, string>; body: Record<string, unknown> }
  | { error: string };

export interface FingerprintSdk {
  loadDetector(options: LoadOptions): Promise<DetectorLike>;
  generateChallenges(count: number): SdkChallenge[];
  parseNumbers(text: string): number[];
  buildRequest(config: DetectConfig, prompt: string): BuildRequestResult;
  DEFAULT_DATA_URLS: readonly string[];
}

export interface ExecutorContext {
  detector: DetectorLike;
  sdk: FingerprintSdk;
  signal: AbortSignal;
  onSample(index: number, sample: SampleProgress): void;
  setPhase(phase: RunView["phase"]): void;
}

export interface ExecutorResult {
  samples: SampleRecord[];
  analysis: SdkAnalysis | null;
  error: string | null;
  resolvedApi?: Api;
}

let cachedSdk: Promise<FingerprintSdk> | null = null;

export function loadSdk(): Promise<FingerprintSdk> {
  if (!cachedSdk) {
    cachedSdk = import("lmfpd-sdk").then(
      (module) => module as unknown as FingerprintSdk,
      (error) => {
        cachedSdk = null;
        throw error;
      },
    );
  }
  return cachedSdk;
}
