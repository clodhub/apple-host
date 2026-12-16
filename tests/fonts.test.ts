import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, symlinkSync, unlinkSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { renderApple, SettingsError, writeApple } from "../implementation/apple/render.ts";

const settings = { bundleIdentifier: "app.example.demo", displayName: "Demo", scheme: "Demo", targets: "ios macos tvos" };
const digest = (data: string) => createHash("sha256").update(data).digest("hex");
const licence = { source: "theme/OFL.txt", destination: "fonts/inter/OFL.txt", digest: digest("Font licence") };
const font = { source: "theme/Inter.ttf", destination: "fonts/inter/Inter.ttf", digest: digest("Font bytes"), licence };

function fixture() {
  const root = mkdtempSync(join(realpathSync(tmpdir()), "apple-fonts-"));
  const project = join(root, "apple");
  mkdirSync(join(root, "theme"));
  writeFileSync(join(root, font.source), "Font bytes");
  writeFileSync(join(root, licence.source), "Font licence");
  writeFileSync(join(root, "theme/unlisted.txt"), "Do not copy");
  writeApple(project, renderApple(settings, { fonts: [font] }).files);
  const output = join(root, "build", "Demo.app");
  const run = () => spawnSync("python3", ["-B", join(project, "sync-theme-fonts.py"), "--root", root, "--output", output], { encoding: "utf8" });
  return { root, project, output, run };
}

test("both Apple targets register only fonts and run source validation on every build", () => {
  const { files } = renderApple(settings, { fonts: [font] });
  for (const name of ["Demo/Info.plist", "DemoTV/Info.plist"]) {
    assert.match(files[name], /<key>UIAppFonts<\/key>/);
    assert.match(files[name], /<string>clod-theme-assets\/fonts\/inter\/Inter.ttf<\/string>/);
    assert.doesNotMatch(files[name], /OFL.txt/);
  }
  assert.equal((files["project.yml"].match(/basedOnDependencyAnalysis: false/g) ?? []).length, 2);
  assert.equal((files["project.yml"].match(/sync-theme-fonts.py/g) ?? []).length, 2);
  assert.equal(JSON.parse(files["theme-fonts.json"]).length, 2);
  const plain = renderApple(settings).files;
  assert.doesNotMatch(plain["project.yml"], /sync-theme-fonts/);
  assert.doesNotMatch(plain["Demo/Info.plist"], /UIAppFonts/);
  assert.ok(!("theme-fonts.json" in plain));
});

test("font paths, formats, licences, digests and destination aliases are checked before rendering", () => {
  for (const change of [{ source: "../secret.ttf" }, { source: "/tmp/font.ttf" }, { source: "theme/../font.ttf" },
    { destination: "fonts/../font.ttf" }, { destination: "fonts/font.woff2" }, { source: "theme/CON.ttf" },
    { digest: "A".repeat(64) }, { digest: [font.digest] }, { licence: undefined }]) {
    assert.throws(() => renderApple(settings, { fonts: [{ ...font, ...change } as any] }), SettingsError);
  }
  for (const other of [font, { ...font, destination: "fonts/Inter/Other.ttf" },
    { ...font, destination: font.destination + "/other.ttf" }]) {
    assert.throws(() => renderApple(settings, { fonts: [font, other] }), SettingsError);
  }
  const shared = renderApple(settings, { fonts: [font, { ...font, destination: "fonts/inter/Other.ttf" }] }).files;
  assert.equal(JSON.parse(shared["theme-fonts.json"]).length, 3);
});

test("native copy preserves declared bytes, removes stale generated assets and never copies neighbours", () => {
  const { root, output, run } = fixture();
  assert.equal(run().status, 0);
  const target = join(output, "clod-theme-assets");
  assert.equal(readFileSync(join(target, font.destination), "utf8"), "Font bytes");
  assert.equal(readFileSync(join(target, licence.destination), "utf8"), "Font licence");
  assert.ok(!existsSync(join(target, "fonts/inter/unlisted.txt")));
  writeFileSync(join(target, "stale.txt"), "old");
  writeFileSync(join(output, "application.txt"), "Keep");
  assert.equal(run().status, 0);
  assert.ok(!existsSync(join(target, "stale.txt")));
  assert.equal(readFileSync(join(output, "application.txt"), "utf8"), "Keep");
  assert.equal(readFileSync(join(root, "theme/unlisted.txt"), "utf8"), "Do not copy");
});

test("changed bytes, source links and parent links are refused without replacing existing assets", () => {
  const { root, output, run } = fixture();
  assert.equal(run().status, 0);
  const source = join(root, font.source);
  writeFileSync(source, "Changed");
  const changed = run();
  assert.notEqual(changed.status, 0);
  assert.match(changed.stderr, /Font source digest differs/);
  assert.equal(readFileSync(join(output, "clod-theme-assets", font.destination), "utf8"), "Font bytes");
  writeFileSync(source, "Font bytes");
  renameSync(source, source + ".held");
  symlinkSync(source + ".held", source);
  const linked = run();
  assert.notEqual(linked.status, 0);
  assert.match(linked.stderr, /Font sources must be ordinary files/);
  unlinkSync(source);
  renameSync(source + ".held", source);
  renameSync(join(root, "theme"), join(root, "theme-held"));
  symlinkSync(join(root, "theme-held"), join(root, "theme"), "dir");
  const parent = run();
  assert.notEqual(parent.status, 0);
  assert.match(parent.stderr, /Font directories must be ordinary directories/);
  assert.equal(readFileSync(join(output, "clod-theme-assets", font.destination), "utf8"), "Font bytes");
});

test("redirected output and forged copy records are refused", () => {
  const { root, project, output, run } = fixture();
  assert.equal(run().status, 0);
  const target = join(output, "clod-theme-assets");
  renameSync(target, join(root, "saved"));
  symlinkSync(join(root, "saved"), target, "dir");
  const linked = run();
  assert.notEqual(linked.status, 0);
  assert.match(linked.stderr, /Font output must be an ordinary directory/);
  unlinkSync(target);
  const records = JSON.parse(readFileSync(join(project, "theme-fonts.json"), "utf8"));
  records[0].destination = "../escape.ttf";
  writeFileSync(join(project, "theme-fonts.json"), JSON.stringify(records));
  const forged = run();
  assert.notEqual(forged.status, 0);
  assert.match(forged.stderr, /Invalid font paths or digest/);
  assert.ok(!existsSync(join(output, "escape.ttf")));
  assert.equal(readFileSync(join(root, "saved", font.destination), "utf8"), "Font bytes");
});

test("nested generated projects resolve host sources and fonts from an explicit application root", () => {
  const { root } = fixture();
  const project = join(root, "apple", "generated");
  const build = join(root, "native build");
  mkdirSync(build);
  const { files } = renderApple(settings, { fonts: [font], applicationRoot: "../.." });
  writeApple(project, files);
  assert.match(files["project.yml"], /- \.\.\/\.\.\/components\/apple-host\/apple\/Sources/);
  const script = /        script: (.+)/.exec(files["project.yml"])![1];
  const result = spawnSync("sh", ["-c", script], { encoding: "utf8", env: {
    ...process.env, PROJECT_DIR: project, TARGET_BUILD_DIR: build, UNLOCALIZED_RESOURCES_FOLDER_PATH: "Demo.app",
  } });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(join(build, "Demo.app", "clod-theme-assets", font.destination), "utf8"), "Font bytes");
  assert.equal(readFileSync(join(build, "Demo.app", "clod-theme-assets", licence.destination), "utf8"), "Font licence");
  for (const applicationRoot of ["/", "../elsewhere", "..;exit", "", "a/..", 1]) {
    assert.throws(() => renderApple(settings, { applicationRoot: applicationRoot as string }), SettingsError);
  }
});
