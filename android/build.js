#!/usr/bin/env node
// Builds the Android app with the Android SDK's own tools. No Gradle, nothing to download.
//   npm run apk             dist/mergeday.apk
//   npm run apk -- --debug  the same, open to chrome://inspect

import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = dirname(here);
const out = join(here, "build");
const debug = process.argv.includes("--debug");
const MIN = "29";
const TARGET = "35";

const sdk = [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT, process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, "Android/Sdk"),
  join(homedir(), "Library/Android/sdk"), join(homedir(), "Android/Sdk")].find((d) => d && existsSync(join(d, "build-tools")));
if (!sdk) { console.error("No Android SDK found. Install it with Android Studio, or set ANDROID_HOME."); process.exit(1); }
const versions = readdirSync(join(sdk, "build-tools")).filter((v) => /^[\d.]+$/.test(v) && parseInt(v, 10) >= Number(TARGET))
  .sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
const platform = join(sdk, `platforms/android-${TARGET}/android.jar`);
if (!versions.length || !existsSync(platform)) { console.error(`Install Android ${TARGET} and its build tools in Android Studio's SDK manager.`); process.exit(1); }
const tools = join(sdk, "build-tools", versions.at(-1));

const exe = process.platform === "win32" ? ".exe" : "";
const run = (cmd, args) => execFileSync(cmd, args, { stdio: ["ignore", "inherit", "inherit"], cwd: root });
const tool = (name, ...args) => run(join(tools, name + exe), args);
const find = (dir, end) => readdirSync(dir, { recursive: true }).filter((f) => f.endsWith(end)).map((f) => join(dir, f));

rmSync(out, { recursive: true, force: true });
for (const d of ["assets", "gen", "classes", "dex"]) mkdirSync(join(out, d), { recursive: true });
mkdirSync(join(root, "dist"), { recursive: true });
for (const f of ["index.html", "manifest.webmanifest", "app", "src"]) cpSync(join(root, f), join(out, "assets", f), { recursive: true });

const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const code = version.split(".").reduce((n, part) => n * 100 + Number(part), 0);
const base = join(out, "base.apk");
tool("aapt2", "compile", "--dir", join(here, "res"), "-o", join(out, "res.zip"));
tool("aapt2", "link", "-o", base, "-I", platform, "--manifest", join(here, "AndroidManifest.xml"), "--java", join(out, "gen"),
  "--min-sdk-version", MIN, "--target-sdk-version", TARGET, "--version-code", String(code), "--version-name", version, ...(debug ? ["--debug-mode"] : []), join(out, "res.zip"));
run("javac", ["-nowarn", "-Xlint:-options", "-Xlint:-deprecation", "-encoding", "utf8", "-source", "11", "-target", "11", "-classpath", platform,
  "-d", join(out, "classes"), ...find(join(here, "java"), ".java"), ...find(join(out, "gen"), ".java")]);
run("java", ["-cp", join(tools, "lib/d8.jar"), "com.android.tools.r8.D8", debug ? "--debug" : "--release", "--min-api", MIN, "--lib", platform,
  "--output", join(out, "dex"), ...find(join(out, "classes"), ".class")]);
// aapt2 would add the web files too, but on Windows it names them with backslashes, which Android can't find.
run("jar", ["uf", base, "-C", join(out, "dex"), "classes.dex", "-C", out, "assets"]);
const aligned = join(out, "aligned.apk");
tool("zipalign", "-f", "4", base, aligned);

// The same key every time, or Android refuses to install an update over the old app.
const key = process.env.MERGEDAY_KEYSTORE;
const store = key || join(homedir(), ".android/debug.keystore");
if (!existsSync(store)) { console.error(`No signing key at ${store}. Run any app once from Android Studio, or set MERGEDAY_KEYSTORE.`); process.exit(1); }
const apk = join(root, "dist", debug ? "mergeday-debug.apk" : "mergeday.apk");
run("java", ["-jar", join(tools, "lib/apksigner.jar"), "sign", "--ks", store, ...(key ? [] : ["--ks-pass", "pass:android"]), "--v4-signing-enabled", "false", "--out", apk, aligned]);
rmSync(out, { recursive: true, force: true });
console.log(`dist/${basename(apk)}, version ${version}`);
