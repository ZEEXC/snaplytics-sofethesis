const { contextBridge, ipcRenderer } = require("electron");

const apiBaseArgument = process.argv.find((argument) =>
    argument.startsWith("--heigen-api-base="),
);
const apiBaseUrl = apiBaseArgument?.slice("--heigen-api-base=".length) || "";

contextBridge.exposeInMainWorld("HEIGEN_API_BASE", apiBaseUrl);

contextBridge.exposeInMainWorld("heigenElectron", {
    getNgrokUrl: () => ipcRenderer.invoke("heigen:get-ngrok-url"),
});