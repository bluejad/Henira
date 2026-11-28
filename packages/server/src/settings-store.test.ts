// settings-store 首写兜底（R218 活体抓到）：全新 HOME 的 config/ 目录开机时可能尚未创建，
// settings.json / credentials.json 首写曾 ENOENT（模型管理连接与 web 源填 key 同坑）——
// atomicWrite 写前补 mkdir，本文件锁该语义。
import { mkdir, mkdtemp, readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { writeCredential, writeSettings } from "./settings-store.js";

describe("settings-store 首写兜底（全新 HOME 无 config/ 目录）", () => {
  it("writeCredential：config/ 不存在 → 首写落盘 + 二次写合并 + 无 tmp 残留", async () => {
    const home = await mkdtemp(path.join(tmpdir(), "henira-fresh-"));
    const globalDir = path.join(home, "config"); // 故意不创建
    await writeCredential(globalDir, "tavily", "tvly-test-value");
    const file = path.join(globalDir, "credentials.json");
    expect(JSON.parse(await readFile(file, "utf8"))).toEqual({
      providers: { tavily: "tvly-test-value" },
    });
    await writeCredential(globalDir, "deepseek", "sk-test-value");
    expect(JSON.parse(await readFile(file, "utf8"))).toEqual({
      providers: { tavily: "tvly-test-value", deepseek: "sk-test-value" },
    });
    // 原子写不留 tmp 副作用
    await expect(stat(`${file}.tmp`)).rejects.toThrow();
  });

  it("writeCredential：非 POSIX 平台跳过权限断言，POSIX 上 0600", async () => {
    const home = await mkdtemp(path.join(tmpdir(), "henira-perm-"));
    const globalDir = path.join(home, "config");
    await writeCredential(globalDir, "tavily", "tvly-perm-value");
    const mode = (await stat(path.join(globalDir, "credentials.json"))).mode & 0o777;
    if (process.platform !== "win32") {
      expect(mode).toBe(0o600); // Windows 无 chmod 语义（尽力而为），POSIX 必须锁死
    }
  });

  it("writeSettings：config/ 不存在 → 首写落盘（含目录自建）", async () => {
    const home = await mkdtemp(path.join(tmpdir(), "henira-fresh-"));
    const globalDir = path.join(home, "config");
    const next = await writeSettings(globalDir, { model: "mock/mock-1" });
    expect(next.model).toBe("mock/mock-1");
    expect(next.version).toBe(1);
    const raw = await readFile(path.join(globalDir, "settings.json"), "utf8");
    expect(JSON.parse(raw).model).toBe("mock/mock-1");
  });

  it("对照：目录真的被手工建过时行为不变（回归护栏）", async () => {
    const home = await mkdtemp(path.join(tmpdir(), "henira-mkdir-"));
    const globalDir = path.join(home, "config");
    await mkdir(globalDir, { recursive: true });
    await writeCredential(globalDir, "tavily", "tvly-mkdir-value");
    expect(JSON.parse(await readFile(path.join(globalDir, "credentials.json"), "utf8"))).toEqual({
      providers: { tavily: "tvly-mkdir-value" },
    });
  });
});
