import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import type { spawn as nodeSpawn } from "node:child_process";
import {
  cleanApiKey,
  dpapiProtect,
  dpapiUnprotect,
  resolvePresetKey,
  validateEnvName,
} from "../server/fingerprint-secrets.ts";

test("validateEnvName 只接受合法环境变量名", () => {
  assert.equal(validateEnvName("OPENAI_API_KEY"), "OPENAI_API_KEY");
  assert.equal(validateEnvName("_A1"), "_A1");
  assert.equal(validateEnvName("a".repeat(128)), "a".repeat(128));
  for (const bad of [
    "",
    "1ABC",
    "A-B",
    "A B",
    "A.B",
    "环境变量",
    "a".repeat(129),
    "KEY\n",
  ]) {
    assert.throws(() => validateEnvName(bad), /环境变量名无效/, bad);
  }
});

test("cleanApiKey 去空白、去 Bearer 前缀、拒绝控制字符与空值", () => {
  assert.equal(cleanApiKey("  sk-abc  "), "sk-abc");
  assert.equal(cleanApiKey("Bearer sk-abc"), "sk-abc");
  assert.equal(cleanApiKey("bearer   sk-abc  "), "sk-abc");
  assert.equal(cleanApiKey("Bearer Bearer sk-abc"), "Bearer sk-abc");
  for (const bad of ["", "   ", "Bearer ", "sk-a\nb", "sk-a\x00b", "sk-a\tb", "sk-a\x7f"]) {
    assert.throws(() => cleanApiKey(bad), /API Key/, JSON.stringify(bad));
  }
});

test("resolvePresetKey 读取 env、报缺失且不泄露值；DPAPI 解密失败归一化报错", async () => {
  assert.equal(
    await resolvePresetKey(
      { kind: "env", name: "MY_API_KEY" },
      { env: { MY_API_KEY: "Bearer real-key" } },
    ),
    "real-key",
  );
  for (const env of [{}, { MY_API_KEY: "" }, { MY_API_KEY: "   " }] as NodeJS.ProcessEnv[]) {
    await assert.rejects(
      resolvePresetKey({ kind: "env", name: "MY_API_KEY" }, { env }),
      (error: Error) => {
        assert.match(error.message, /环境变量 MY_API_KEY 未设置/);
        assert.equal(error.message.includes("real-key"), false);
        return true;
      },
    );
  }

  let receivedBlob = "";
  const resolved = await resolvePresetKey(
    { kind: "dpapi", blob: "BLOB" },
    {
      unprotect: async (blob) => {
        receivedBlob = blob;
        return "Bearer decoded-key";
      },
    },
  );
  assert.equal(receivedBlob, "BLOB");
  assert.equal(resolved, "decoded-key");

  await assert.rejects(
    resolvePresetKey(
      { kind: "dpapi", blob: "BLOB" },
      {
        unprotect: async () => {
          throw new Error("underlying failure");
        },
      },
    ),
    /无法解密已保存的密钥，请重新输入/,
  );
});

test("DPAPI 通过 stdin 传递明文与密文，且脚本使用 CurrentUser 作用域", async () => {
  const calls: { command: string; args: string[]; stdin: string }[] = [];
  const fakeSpawn = ((command: string, args: string[]) => {
    const child = new EventEmitter() as EventEmitter & {
      stdin: { write: (chunk: string, enc?: string) => void; end: () => void };
      stdout: EventEmitter;
      stderr: EventEmitter;
      kill: () => void;
    };
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => {};
    const record = { command, args, stdin: "" };
    calls.push(record);
    child.stdin = {
      write(chunk: string) {
        record.stdin += chunk;
      },
      end() {
        const isProtect = args.join(" ").includes("ProtectedData]::Protect");
        if (isProtect) child.stdout.emit("data", Buffer.from("ENCODED-OUTPUT", "utf8"));
        else child.stdout.emit("data", Buffer.from("DECODED-OUTPUT", "utf8"));
        queueMicrotask(() => child.emit("close", 0));
      },
    };
    return child;
  }) as unknown as typeof nodeSpawn;

  if (process.platform === "win32") {
    const blob = await dpapiProtect("super-secret-plain", { spawn: fakeSpawn });
    assert.equal(blob, "ENCODED-OUTPUT");
    const decoded = await dpapiUnprotect("cipher-input", { spawn: fakeSpawn });
    assert.equal(decoded, "DECODED-OUTPUT");
    assert.equal(calls.length, 2);
    assert.equal(calls[0].command, "powershell.exe");
    for (const call of calls) {
      const argv = call.args.join("\n");
      assert.equal(argv.includes("super-secret-plain"), false);
      assert.equal(argv.includes("cipher-input"), false);
      assert.match(argv, /CurrentUser/);
    }
    assert.equal(calls[0].stdin, "super-secret-plain");
    assert.equal(calls[1].stdin, "cipher-input");
  }
});

test(
  "真实 DPAPI 往返测试（仅 Windows）",
  { skip: process.platform !== "win32" },
  async () => {
    const plain = "sk-test-密钥-🔐-123";
    const blob = await dpapiProtect(plain);
    assert.ok(blob.length > 0);
    assert.notEqual(blob, plain);
    assert.equal(await dpapiUnprotect(blob), plain);
    await assert.rejects(dpapiUnprotect("not-valid-base64"), /无法解密已保存的密钥，请重新输入/);
  },
);
