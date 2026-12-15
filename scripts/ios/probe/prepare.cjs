// Reuse the production icon set without checking in a second copy.
const { copyFileSync, cpSync } = require("node:fs");
const { join } = require("node:path");

const source = join(__dirname, "../../../src-tauri/icons");
cpSync(join(source, "ios"), join(__dirname, "src-tauri/icons/ios"), { recursive: true });
copyFileSync(join(source, "128x128.png"), join(__dirname, "ui/icon.png"));
