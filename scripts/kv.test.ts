import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

// The kv shell function lives in scripts/kv.sh and is copied into the README for
// people who only use the image. These tests keep the two (and the image name) in step.
const file = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const kv = file("scripts/kv.sh");

function hasShell(shell: string) {
  try {
    execFileSync("sh", ["-c", `command -v ${shell}`], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

describe("kv shell function", () => {
  it("is in the README exactly as in scripts/kv.sh", () => {
    expect(file("README.md")).toContain("```sh\n" + kv + "```");
  });

  it("runs the image that the Taskfile publishes", () => {
    const image = /IMAGE: '\{\{\.IMAGE \| default "([^"]+)"\}\}'/.exec(file("Taskfile.yml"))?.[1];
    expect(image).toBeTruthy();
    expect(kv).toContain(`KV_IMAGE:-${image}:latest`);
  });

  it("publishes the port on 127.0.0.1 only", () => {
    expect(kv).toContain('-p "127.0.0.1:$port:3000"');
  });

  it.each(["bash", "zsh"])("is valid %s", (shell) => {
    if (!hasShell(shell)) return; // zsh is not installed on the CI runners
    execFileSync(shell, ["-n", "scripts/kv.sh"]);
  });
});
