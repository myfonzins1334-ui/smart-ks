const { execFileSync } = require("child_process");
const path = require("path");

/**
 * When no paid Apple Developer ID certificate (CSC_LINK) is configured,
 * re-signs the macOS .app bundle with a valid ad-hoc deep signature after
 * electron-builder customizes Info.plist & resources, preventing the
 * "code has no resources but signature indicates they must be present" error.
 */
exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== "darwin") return;
  if (process.env.CSC_LINK) {
    console.log("[Smart KS] Official Apple Developer ID certificate detected; skipping ad-hoc sign.");
    return;
  }
  const appName = context.packager.appInfo.productFilename;
  const appPath = path.join(context.appOutDir, `${appName}.app`);

  console.log(`[Smart KS] Deep ad-hoc signing macOS bundle: ${appPath}`);
  execFileSync("codesign", ["--force", "--deep", "--sign", "-", appPath], {
    stdio: "inherit",
  });
  execFileSync("codesign", ["--verify", "--deep", "--strict", "--verbose=2", appPath], {
    stdio: "inherit",
  });
};
