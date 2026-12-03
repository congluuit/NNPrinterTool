import { createHash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const version = "26.8.3";
const tauri = fileURLToPath(new URL("../src-tauri/", import.meta.url));
const runtime = join(tauri, "office-runtime");
const archive = `engine-${version}.zip`;
const target = process.argv[2] ?? ({
  "win32-x64": "x86_64-pc-windows-msvc",
  "darwin-arm64": "aarch64-apple-darwin",
  "darwin-x64": "x86_64-apple-darwin",
})[process.platform + "-" + process.arch];
const packages = {
  "x86_64-pc-windows-msvc": ["win/x86_64", "Win_x86-64.msi", "0e6918c273eabbdbbd800ee0dacbbf130a14c13c2e4cec861b06dd59e015bf94"],
  "aarch64-apple-darwin": ["mac/aarch64", "MacOS_aarch64.dmg", "66524a2350123ab7dfd48c76be86f3e8e371fb2e2acb606cd0e734e9aa455454"],
  "x86_64-apple-darwin": ["mac/x86_64", "MacOS_x86-64.dmg", "b9d0061af6f447c2aa3a866a11a77d66e56fe1b7cbd7020442ade7a92a3a6f6b"],
};
const windows = process.platform === "win32";
if (!Object.hasOwn(packages, target) || windows !== target.includes("windows")) {
  throw new Error("Stage the Office converter on the target operating system.");
}
const tar = windows ? join(process.env.SystemRoot, "System32", "tar.exe") : "/usr/bin/tar";
const curl = windows ? join(process.env.SystemRoot, "System32", "curl.exe") : "/usr/bin/curl";

function run(tool, args, quiet = false) {
  const child = spawnSync(tool, args, { stdio: quiet ? "ignore" : "inherit", windowsHide: true });
  if (child.error || child.status !== 0) {
    throw new Error(`${tool} failed (${child.error?.message ?? child.status}).`);
  }
}

async function fetchVerified(urls, file, expected) {
  for (const url of urls) {
    try {
      run(curl, ["--fail", "--location", "--silent", "--show-error", "--retry", "2", "--output", file, url]);
      const hash = createHash("sha256");
      for await (const chunk of createReadStream(file)) hash.update(chunk);
      if (hash.digest("hex") !== expected) throw new Error("SHA-256 differs from the pinned digest.");
      return;
    } catch (error) {
      console.error(`${url} — ${error.message}`);
    }
  }
  throw new Error("Could not fetch the pinned Office converter.");
}

await mkdir(runtime, { recursive: true });
const destination = join(runtime, archive);
const marker = join(runtime, "target.txt");
const existingTarget = await readFile(marker, "utf8").catch(() => "");
if (!existsSync(destination) || existingTarget !== target) {
  const work = await mkdtemp(join(tmpdir(), "nnprintertool-office-"));
  try {
    const [directory, suffix, hash] = packages[target];
    const official = `LibreOffice_${version}_${suffix}`;
    const input = join(work, official);
    await fetchVerified([
      `https://download.documentfoundation.org/libreoffice/stable/${version}/${directory}/${official}`,
      `https://downloadarchive.documentfoundation.org/libreoffice/old/${version}.1/${directory}/LibreOffice_${version}.1_${suffix}`,
    ], input, hash);
    const staged = join(runtime, `staging-${archive}`);
    if (windows) {
      const extractor = join(work, "lessmsi.zip");
      await fetchVerified(["https://github.com/activescott/lessmsi/releases/download/v2.12.9/lessmsi-v2.12.9.zip"],
        extractor, "5b4e187e74b184ad3a63ccf06c3d17dae2b8c4b6c298a996dbd51a9f6db29d21");
      const utility = join(work, "lessmsi");
      const image = join(work, "image");
      await mkdir(utility);
      await mkdir(image);
      run(tar, ["-xf", extractor, "-C", utility]);
      run(join(utility, "lessmsi.exe"), ["x", input, image + "\\"], true);
      const source = join(image, "SourceDir");
      if (!existsSync(join(source, "LibreOffice/program/soffice.com"))) {
        throw new Error("The Windows converter is missing from the extracted LibreOffice package.");
      }
      run(tar, ["-a", "-cf", staged, "-C", source, "LibreOffice"]);
    } else {
      const mounted = join(work, "disk");
      run("/usr/bin/hdiutil", ["attach", input, "-readonly", "-nobrowse", "-mountpoint", mounted]);
      try {
        const macApp = join(mounted, "LibreOffice.app");
        run("/usr/bin/codesign", ["--verify", "--deep", "--strict", macApp]);
        run("/usr/bin/ditto", ["-c", "-k", "--keepParent", macApp, staged]);
      } finally {
        run("/usr/bin/hdiutil", ["detach", mounted]);
      }
    }
    await rename(staged, destination);
    await writeFile(marker, target);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

await writeFile(join(tauri, "office.generated.json"), JSON.stringify({
  bundle: {
    ...(windows ? { windows: { nsis: { compression: "none" } } } : {}),
    resources: {
      [`office-runtime/${archive}`]: `office-runtime/${archive}`,
      "office-notice.txt": "office-runtime/NOTICE.txt",
    },
  },
}, null, 2));
console.log(`Office converter staged for ${target}.`);
