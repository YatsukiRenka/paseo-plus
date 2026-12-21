import { spawn } from "node:child_process";
import type { StoredSecret } from "../shared/fingerprint-schema.ts";

export interface DpapiOptions {
  spawn?: typeof spawn;
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 15_000;

const PROTECT_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  "Add-Type -AssemblyName System.Security",
  "[Console]::InputEncoding = New-Object System.Text.UTF8Encoding($false)",
  "[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)",
  "$plain = [Console]::In.ReadToEnd()",
  "$bytes = [System.Text.Encoding]::UTF8.GetBytes($plain)",
  "$protected = [System.Security.Cryptography.ProtectedData]::Protect($bytes, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)",
  "[Console]::Out.Write([Convert]::ToBase64String($protected))",
].join("; ");

const UNPROTECT_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  "Add-Type -AssemblyName System.Security",
  "[Console]::InputEncoding = New-Object System.Text.UTF8Encoding($false)",
  "[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)",
  "$blob = [Console]::In.ReadToEnd().Trim()",
  "$bytes = [Convert]::FromBase64String($blob)",
  "$plain = [System.Security.Cryptography.ProtectedData]::Unprotect($bytes, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)",
  "[Console]::Out.Write([System.Text.Encoding]::UTF8.GetString($plain))",
].join("; ");

export function validateEnvName(name: string): string {
  if (!/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(name)) {
    throw new Error("环境变量名无效：只能包含字母、数字和下划线，且不能以数字开头");
  }
  return name;
}

export function cleanApiKey(raw: string): string {
  let value = raw.trim();
  if (/^Bearer(?:\s+|$)/i.test(value)) value = value.replace(/^Bearer(?:\s+|$)/i, "").trim();
  if (/[\x00-\x1f\x7f]/.test(value)) {
    throw new Error("API Key 不能包含控制字符");
  }
  if (!value) throw new Error("API Key 不能为空");
  return value;
}

function runPowerShell(
  script: string,
  input: string,
  options: DpapiOptions | undefined,
  timeoutMessage: string,
): Promise<string> {
  const spawnFn = options?.spawn ?? spawn;
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  return new Promise<string>((resolvePromise, rejectPromise) => {
    let settled = false;
    let stdout = "";
    let stderr = "";
    let child: ReturnType<typeof spawn>;
    try {
      child = spawnFn(
        "powershell.exe",
        ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script],
        { stdio: ["pipe", "pipe", "pipe"], windowsHide: true },
      );
    } catch (error) {
      rejectPromise(error);
      return;
    }
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };
    const timer = setTimeout(() => {
      try {
        child.kill?.();
      } catch {
        // Ignore a process that already exited.
      }
      finish(() => rejectPromise(new Error(timeoutMessage)));
    }, timeoutMs);
    child.stdout?.on("data", (chunk: Buffer | string) => {
      stdout += Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk);
    });
    child.stderr?.on("data", (chunk: Buffer | string) => {
      stderr += Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk);
    });
    child.on("error", (error: Error) => {
      finish(() => rejectPromise(error));
    });
    child.on("close", (code: number | null) => {
      if (settled) return;
      if (code === 0) {
        finish(() => resolvePromise(stdout));
      } else {
        finish(() => rejectPromise(new Error(stderr.trim() || `PowerShell 退出码 ${code ?? "null"}`)));
      }
    });
    try {
      child.stdin?.write(input, "utf8");
      child.stdin?.end();
    } catch (error) {
      finish(() => rejectPromise(error as Error));
    }
  });
}

function ensureWindows(): void {
  if (process.platform !== "win32") {
    throw new Error("当前平台不支持 Windows DPAPI 加密，请改用环境变量引用");
  }
}

export async function dpapiProtect(plain: string, options?: DpapiOptions): Promise<string> {
  ensureWindows();
  let output: string;
  try {
    output = await runPowerShell(PROTECT_SCRIPT, plain, options, "DPAPI 加密超时");
  } catch {
    throw new Error("无法使用 Windows DPAPI 加密密钥，请检查 PowerShell 是否可用");
  }
  const encoded = output.trim();
  if (!encoded) throw new Error("无法使用 Windows DPAPI 加密密钥：加密结果为空");
  return encoded;
}

export async function dpapiUnprotect(blob: string, options?: DpapiOptions): Promise<string> {
  ensureWindows();
  try {
    const output = await runPowerShell(UNPROTECT_SCRIPT, blob, options, "DPAPI 解密超时");
    return output;
  } catch {
    throw new Error("无法解密已保存的密钥，请重新输入");
  }
}

export async function resolvePresetKey(
  secret: StoredSecret,
  deps: { env?: NodeJS.ProcessEnv; unprotect?: typeof dpapiUnprotect } = {},
): Promise<string> {
  if (secret.kind === "env") {
    const env = deps.env ?? process.env;
    const raw = env[secret.name];
    if (raw === undefined || raw.trim() === "") {
      throw new Error(`环境变量 ${secret.name} 未设置`);
    }
    return cleanApiKey(raw);
  }
  const unprotect = deps.unprotect ?? dpapiUnprotect;
  let plain: string;
  try {
    plain = await unprotect(secret.blob);
  } catch {
    throw new Error("无法解密已保存的密钥，请重新输入");
  }
  try {
    return cleanApiKey(plain);
  } catch {
    throw new Error("API Key 无效，请重新输入或更新预设密钥");
  }
}
