import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { ZodType } from "zod";
import {
  FingerprintStateSchema,
  HistoryFileSchema,
  PresetsFileSchema,
  validatePresetBaseUrl,
  type AlertsEvent,
  type Api,
  type ApiChoice,
  type DetectionRecord,
  type FingerprintState,
  type HistoryFile,
  type PresetView,
  type PresetsFile,
  type StoredPreset,
  type StoredSecret,
  type VerdictCode,
} from "../shared/fingerprint-schema.ts";
import { insertRecord } from "../shared/fingerprint-history.ts";
import { targetKey } from "../shared/fingerprint-target.ts";
import { JsonFile } from "./fingerprint-json-file.ts";

export type { StoredPreset, StoredSecret, FingerprintState };

export interface PresetUpsertInput {
  id?: string;
  name: string;
  baseUrl: string;
  model: string;
  api: ApiChoice;
  claimedModel?: string;
  effort?: string;
}

export class FingerprintStore {
  readonly dataDir: string;
  readonly presets: {
    list(): Promise<StoredPreset[]>;
    get(id: string): Promise<StoredPreset | null>;
    upsert(input: PresetUpsertInput, secret: StoredSecret): Promise<StoredPreset>;
    remove(id: string): Promise<boolean>;
    setDetectedApi(id: string, api: Api, expectedUpdatedAt?: string): Promise<void>;
  };
  readonly history: {
    list(): Promise<{ records: DetectionRecord[]; warning: string | null }>;
    get(id: string): Promise<DetectionRecord | null>;
    insert(record: DetectionRecord): Promise<void>;
    remove(selector: { ids: string[] } | { all: true }): Promise<number>;
  };
  readonly state: {
    get(): Promise<FingerprintState>;
    recordAlert(at: string): Promise<AlertsEvent>;
    ack(): Promise<AlertsEvent>;
    setLastRun(key: string, at: string, verdict: VerdictCode | null): Promise<void>;
    subscribeAlerts(listener: (event: AlertsEvent) => void): () => void;
  };

  private readonly presetsJson: JsonFile<PresetsFile>;
  private readonly historyJson: JsonFile<HistoryFile>;
  private readonly stateJson: JsonFile<FingerprintState>;
  private readonly alertListeners = new Set<(event: AlertsEvent) => void>();

  constructor(dataDir: string) {
    this.dataDir = dataDir;
    this.presetsJson = new JsonFile<PresetsFile>(
      join(dataDir, "presets.json"),
      PresetsFileSchema as unknown as ZodType<PresetsFile>,
      () => ({ version: 1, presets: [] }),
    );
    this.historyJson = new JsonFile<HistoryFile>(
      join(dataDir, "history.json"),
      HistoryFileSchema as unknown as ZodType<HistoryFile>,
      () => ({ version: 1, records: [] }),
    );
    this.stateJson = new JsonFile<FingerprintState>(
      join(dataDir, "state.json"),
      FingerprintStateSchema as unknown as ZodType<FingerprintState>,
      () => ({ version: 1, unread: 0, lastAlertAt: null, lastRuns: {} }),
    );

    this.presets = {
      list: () => this.listPresets(),
      get: (id) => this.getPreset(id),
      upsert: (input, secret) => this.upsertPreset(input, secret),
      remove: (id) => this.removePreset(id),
      setDetectedApi: (id, api, expectedUpdatedAt) => this.setDetectedApi(id, api, expectedUpdatedAt),
    };
    this.history = {
      list: () => this.listHistory(),
      get: (id) => this.getHistory(id),
      insert: (record) => this.insertHistory(record),
      remove: (selector) => this.removeHistory(selector),
    };
    this.state = {
      get: () => this.getState(),
      recordAlert: (at) => this.recordAlert(at),
      ack: () => this.ackAlerts(),
      setLastRun: (key, at, verdict) => this.setLastRun(key, at, verdict),
      subscribeAlerts: (listener) => this.subscribeAlerts(listener),
    };
  }

  async close(): Promise<void> {
    await Promise.allSettled([
      this.presetsJson.whenIdle(),
      this.historyJson.whenIdle(),
      this.stateJson.whenIdle(),
    ]);
    this.alertListeners.clear();
  }

  private async listPresets(): Promise<StoredPreset[]> {
    const { value } = await this.presetsJson.read();
    return value.presets.map(clonePreset);
  }

  private async getPreset(id: string): Promise<StoredPreset | null> {
    const list = await this.listPresets();
    return list.find((preset) => preset.id === id) ?? null;
  }

  private async upsertPreset(input: PresetUpsertInput, secret: StoredSecret): Promise<StoredPreset> {
    const baseUrl = validatePresetBaseUrl(input.baseUrl);
    let saved: StoredPreset | null = null;
    await this.presetsJson.update((file) => {
      const index = input.id ? file.presets.findIndex((preset) => preset.id === input.id) : -1;
      const existing = index >= 0 ? file.presets[index] : null;
      const keepDetected =
        existing !== null &&
        existing.api === input.api &&
        existing.baseUrl === baseUrl &&
        existing.model === input.model;
      let updatedMs = Date.now();
      if (existing) {
        const previous = Date.parse(existing.updatedAt);
        if (Number.isFinite(previous) && updatedMs <= previous) updatedMs = previous + 1;
      }
      const preset: StoredPreset = {
        id: input.id ?? randomUUID(),
        name: input.name,
        baseUrl,
        model: input.model,
        api: input.api,
        detectedApi: keepDetected ? existing.detectedApi : null,
        claimedModel: input.claimedModel ?? "",
        effort: input.effort ?? "",
        secret,
        updatedAt: new Date(updatedMs).toISOString(),
      };
      const presets =
        index >= 0
          ? file.presets.map((item, itemIndex) => (itemIndex === index ? preset : item))
          : [...file.presets, preset];
      saved = preset;
      return { version: 1, presets };
    });
    return clonePreset(saved as unknown as StoredPreset);
  }

  private async removePreset(id: string): Promise<boolean> {
    let removed = false;
    await this.presetsJson.update((file) => {
      const presets = file.presets.filter((preset) => preset.id !== id);
      removed = presets.length !== file.presets.length;
      return { version: 1, presets };
    });
    return removed;
  }

  private async setDetectedApi(
    id: string,
    api: Api,
    expectedUpdatedAt?: string,
  ): Promise<void> {
    await this.presetsJson.update((file) => ({
      version: 1,
      presets: file.presets.map((preset) =>
        preset.id === id &&
        preset.detectedApi !== api &&
        (expectedUpdatedAt === undefined || preset.updatedAt === expectedUpdatedAt)
          ? { ...preset, detectedApi: api }
          : preset,
      ),
    }));
  }

  private async listHistory(): Promise<{ records: DetectionRecord[]; warning: string | null }> {
    const { value, warning } = await this.historyJson.read();
    return { records: value.records.map(cloneRecord), warning };
  }

  private async getHistory(id: string): Promise<DetectionRecord | null> {
    const { records } = await this.listHistory();
    return records.find((record) => record.id === id) ?? null;
  }

  private async insertHistory(record: DetectionRecord): Promise<void> {
    await this.historyJson.update((file) => ({
      version: 1,
      records: insertRecord(file.records, record),
    }));
  }

  private async removeHistory(
    selector: { ids: string[] } | { all: true },
  ): Promise<number> {
    let removed = 0;
    await this.historyJson.update((file) => {
      if ("all" in selector) {
        removed = file.records.length;
        return { version: 1, records: [] };
      }
      const ids = new Set(selector.ids);
      const records = file.records.filter((record) => {
        if (!ids.has(record.id)) return true;
        removed += 1;
        return false;
      });
      return { version: 1, records };
    });
    return removed;
  }

  private async getState(): Promise<FingerprintState> {
    const { value } = await this.stateJson.read();
    return cloneState(value);
  }

  private async recordAlert(at: string): Promise<AlertsEvent> {
    const next = await this.stateJson.update((state) => ({
      ...state,
      unread: state.unread + 1,
      lastAlertAt: at,
    }));
    const event: AlertsEvent = { unread: next.unread, lastAlertAt: next.lastAlertAt };
    this.pushAlert(event);
    return { ...event };
  }

  private async ackAlerts(): Promise<AlertsEvent> {
    const next = await this.stateJson.update((state) => ({ ...state, unread: 0 }));
    const event: AlertsEvent = { unread: next.unread, lastAlertAt: next.lastAlertAt };
    this.pushAlert(event);
    return { ...event };
  }

  private async setLastRun(key: string, at: string, verdict: VerdictCode | null): Promise<void> {
    await this.stateJson.update((state) => ({
      ...state,
      lastRuns: {
        ...state.lastRuns,
        [key]: { at, verdict },
      },
    }));
  }

  private subscribeAlerts(listener: (event: AlertsEvent) => void): () => void {
    this.alertListeners.add(listener);
    return () => {
      this.alertListeners.delete(listener);
    };
  }

  private pushAlert(event: AlertsEvent): void {
    for (const listener of [...this.alertListeners]) {
      try {
        const result = listener({ ...event }) as unknown;
        if (result && typeof (result as PromiseLike<unknown>).then === "function") {
          Promise.resolve(result).catch((reason) => {
            console.error("fingerprint: alert subscription push failed", reason);
          });
        }
      } catch (reason) {
        console.error("fingerprint: alert subscription push failed", reason);
      }
    }
  }
}

function clonePreset(preset: StoredPreset): StoredPreset {
  return { ...preset, secret: { ...preset.secret } };
}

function cloneRecord(record: DetectionRecord): DetectionRecord {
  return structuredClone(record);
}

function cloneState(state: FingerprintState): FingerprintState {
  return { ...state, lastRuns: structuredClone(state.lastRuns) };
}

export function toPresetView(preset: StoredPreset): PresetView {
  return {
    id: preset.id,
    key: targetKey({ kind: "preset", presetId: preset.id }),
    name: preset.name,
    baseUrl: preset.baseUrl,
    model: preset.model,
    api: preset.api,
    detectedApi: preset.detectedApi,
    claimedModel: preset.claimedModel,
    effort: preset.effort,
    secret:
      preset.secret.kind === "env"
        ? { kind: "env", name: preset.secret.name }
        : { kind: "dpapi" },
    updatedAt: preset.updatedAt,
  };
}
