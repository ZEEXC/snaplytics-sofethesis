/** Embed .env into Expo extra (release APK gradle bundle reads this reliably). */
require("dotenv").config();

const appJson = require("./app.json");

module.exports = ({ config }) => ({
    ...appJson.expo,
    ...config,
    extra: {
        ...(config?.extra || {}),
        apiBaseUrl:
            process.env.EXPO_PUBLIC_API_BASE_URL ||
            config?.extra?.apiBaseUrl ||
            "https://thesis.pinoyflex.tv/api",
        smtpHost: process.env.EXPO_PUBLIC_SMTP_HOST || "",
        smtpUser: process.env.EXPO_PUBLIC_SMTP_USER || "",
    },
});
