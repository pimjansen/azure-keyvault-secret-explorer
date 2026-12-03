import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

// Runs scripts/install.sh with `sh` (dash on the Linux CI runners, so it must be
// POSIX) against a throwaway home folder, with kv.sh "downloaded" from this checkout.
const scripts = path.dirname(fileURLToPath(import.meta.url));
const installer = path.join(scripts, "install.sh");
const kvSource = path.join(scripts, "kv.sh");
const LOAD_LINE = (home: string) => `[ -f "${home}/.config/kv/kv.sh" ] && . "${home}/.config/kv/kv.sh"`;

function hasShell(shell: string) {
  return spawnSync("sh", ["-c", `command -v ${shell}`]).status === 0;
}

function install(home: string, shell: string, args: string[] = [], sourceUrl = `file://${kvSource}`) {
  const result = spawnSync("sh", [installer, ...args], {
    env: { PATH: process.env.PATH, HOME: home, SHELL: `/bin/${shell}`, KV_SOURCE_URL: sourceUrl },
    encoding: "utf8",
  });
  return { status: result.status, out: result.stdout + result.stderr };
}

const newHome = () => mkdtempSync(path.join(tmpdir(), "kv-install-test-"));
const bashRc = process.platform === "darwin" ? ".bash_profile" : ".bashrc";
const count = (text: string, line: string) => text.split("\n").filter((l) => l === line).length;

describe("install.sh", () => {
  it("installs kv.sh and loads it from ~/.zshrc, once, also when run again", () => {
    const home = newHome();
    writeFileSync(path.join(home, ".zshrc"), "export EDITOR=vim\n");
    expect(install(home, "zsh").status).toBe(0);
    const second = install(home, "zsh");
    expect(second.status).toBe(0);
    expect(second.out).toContain("already loads it");

    expect(readFileSync(path.join(home, ".config/kv/kv.sh"), "utf8")).toBe(readFileSync(kvSource, "utf8"));
    const rc = readFileSync(path.join(home, ".zshrc"), "utf8");
    expect(rc.startsWith("export EDITOR=vim\n")).toBe(true);
    expect(count(rc, LOAD_LINE(home))).toBe(1);
  });

  it(`uses ~/${bashRc} for bash`, () => {
    const home = newHome();
    expect(install(home, "bash").status).toBe(0);
    expect(readFileSync(path.join(home, bashRc), "utf8")).toContain(LOAD_LINE(home));
  });

  it.each(["zsh", "bash"])("makes kv a function in a new %s", (shell) => {
    if (!hasShell(shell)) return; // zsh is not installed on the CI runners
    const home = newHome();
    install(home, shell);
    const rc = shell === "zsh" ? ".zshrc" : bashRc;
    const type = execFileSync(shell, ["-c", `. "$HOME/${rc}"; type kv`], {
      env: { PATH: process.env.PATH, HOME: home },
      encoding: "utf8",
    });
    expect(type).toMatch(/kv is a (shell )?function/);
  });

  it("warns about an existing kv alias, which would hide the function", () => {
    const home = newHome();
    writeFileSync(path.join(home, ".zshrc"), 'alias ll="ls -l"\nalias kv="/old/path/kv"\n');
    const result = install(home, "zsh");
    expect(result.status).toBe(0);
    expect(result.out).toMatch(/alias named kv \(line 2\)/);
  });

  it("changes nothing when the download is not the kv function", () => {
    const home = newHome();
    const result = install(home, "zsh", [], `file://${path.join(scripts, "install.sh")}`);
    expect(result.status).toBe(1);
    expect(result.out).toContain("does not contain the kv function");
    expect(existsSync(path.join(home, ".config/kv/kv.sh"))).toBe(false);
    expect(existsSync(path.join(home, ".zshrc"))).toBe(false);
  });

  it("only prints instructions for other shells", () => {
    const home = newHome();
    const result = install(home, "fish");
    expect(result.status).toBe(0);
    expect(result.out).toContain("not zsh or bash");
    expect(existsSync(path.join(home, ".config/kv/kv.sh"))).toBe(true);
  });

  it("--uninstall removes the file and its lines, and keeps the rest", () => {
    const home = newHome();
    writeFileSync(path.join(home, ".zshrc"), "export EDITOR=vim\n");
    install(home, "zsh");
    const result = install(home, "zsh", ["--uninstall"]);
    expect(result.status).toBe(0);
    expect(existsSync(path.join(home, ".config/kv"))).toBe(false);
    const rc = readFileSync(path.join(home, ".zshrc"), "utf8");
    expect(rc).not.toContain("kv");
    expect(rc).toContain("export EDITOR=vim");
  });

  it("downloads from the same repository the README installs from", () => {
    const raw = "https://raw.githubusercontent.com/pimjansen/azure-keyvault-secret-explorer/main/scripts";
    expect(readFileSync(path.join(scripts, "../README.md"), "utf8")).toContain(`curl -fsSL ${raw}/install.sh | sh`);
    expect(readFileSync(installer, "utf8")).toContain(`KV_SOURCE_URL:-${raw}/kv.sh}`);
  });
});
