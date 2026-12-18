const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const appRoot = path.resolve(__dirname, "..");
const npmCommand = process.platform === "win32" ? "npm.cmd" : "npm";
const npmCli = process.env.npm_execpath;

function run(command, args, shell = false) {
    const result = spawnSync(command, args, {
        cwd: appRoot,
        stdio: "inherit",
        windowsHide: true,
        shell,
    });

    if (result.error) {
        console.error(result.error);
        process.exit(1);
    }
    if (result.status !== 0) {
        process.exit(result.status ?? 1);
    }
}

function runNpm(args) {
    if (npmCli && fs.existsSync(npmCli)) {
        run(process.execPath, [npmCli, ...args]);
        return;
    }
    run(npmCommand, args, process.platform === "win32");
}

runNpm(["run", "build:assets"]);
runNpm(["run", "build:kiosk"]);
run(process.execPath, [
    path.join(__dirname, "electron-dist.cjs"),
    ...process.argv.slice(2),
]);
