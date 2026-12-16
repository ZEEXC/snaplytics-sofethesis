// app/index.js  (Expo Router entry)
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  Image,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
import { StatusBar } from "expo-status-bar";
import { useFocusEffect } from "expo-router";
import * as NavigationBar from "expo-navigation-bar";
import { WebView } from "react-native-webview";

const DEFAULT_KIOSK_URL = "https://thesis.pinoyflex.tv/kiosk/";
const API_BASE_URL = String(
  Constants.expoConfig?.extra?.apiBaseUrl ||
    process.env.EXPO_PUBLIC_API_BASE_URL ||
    "https://snaplytics-sofethesis.onrender.com/api",
).replace(/\/+$/, "");
const SETTINGS_URL = `${API_BASE_URL}/kiosk/settings/`;
const URL_REFRESH_MS = 30_000;
const LAST_KIOSK_URL_KEY = "heigen_kiosk_last_url_v1";

function isAllowedKioskUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}

export default function KioskBrowser() {
  const [kioskUrl, setKioskUrl] = useState(DEFAULT_KIOSK_URL);
  const [configWarning, setConfigWarning] = useState("");
  const [pageError, setPageError] = useState("");
  const [loading, setLoading] = useState(true);
  const requestInFlight = useRef(false);
  const webViewRef = useRef(null);
  const configuredOrigin = useMemo(() => new URL(kioskUrl).origin, [kioskUrl]);

  const refreshKioskUrl = useCallback(async () => {
    if (requestInFlight.current) return;
    requestInFlight.current = true;
    try {
      const response = await fetch(SETTINGS_URL, {
        headers: { Accept: "application/json" },
        cache: "no-store",
      });
      if (!response.ok) {
        throw new Error(`Kiosk settings returned HTTP ${response.status}`);
      }
      const settings = await response.json();
      if (!isAllowedKioskUrl(settings?.url)) {
        throw new Error("The server returned an invalid HTTPS kiosk URL.");
      }
      setKioskUrl((current) => (current === settings.url ? current : settings.url));
      try {
        await AsyncStorage.setItem(LAST_KIOSK_URL_KEY, settings.url);
      } catch (error) {
        console.warn("Could not cache the remote kiosk URL:", error);
      }
      setConfigWarning("");
    } catch (error) {
      setConfigWarning(
        `Could not check for remote kiosk updates. Using the last loaded URL. ${error.message}`,
      );
    } finally {
      requestInFlight.current = false;
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (Platform.OS === "android") {
        Promise.all([
          NavigationBar.setVisibilityAsync("hidden"),
          NavigationBar.setBehaviorAsync("overlay-swipe"),
        ]).catch((error) => {
          console.warn("Could not enable immersive kiosk display:", error);
        });
      }
      return () => {
        if (Platform.OS === "android") {
          NavigationBar.setVisibilityAsync("visible").catch((error) => {
            console.warn("Could not restore Android navigation bar:", error);
          });
        }
      };
    }, []),
  );

  useEffect(() => {
    let active = true;
    const initializeKiosk = async () => {
      try {
        const savedUrl = await AsyncStorage.getItem(LAST_KIOSK_URL_KEY);
        if (active && savedUrl && isAllowedKioskUrl(savedUrl)) {
          setKioskUrl(savedUrl);
        }
      } catch (error) {
        console.warn("Could not read the cached kiosk URL:", error);
      }
      if (active) refreshKioskUrl();
    };
    initializeKiosk();
    const interval = setInterval(refreshKioskUrl, URL_REFRESH_MS);
    const appStateListener = AppState.addEventListener("change", (state) => {
      if (state === "active") refreshKioskUrl();
    });
    return () => {
      active = false;
      clearInterval(interval);
      appStateListener.remove();
    };
  }, [refreshKioskUrl]);

  const reload = () => {
    setPageError("");
    setLoading(true);
    webViewRef.current?.reload();
    refreshKioskUrl();
  };

  const shouldLoadRequest = (request) => {
    if (request.url === "about:blank") return true;
    try {
      const candidate = new URL(request.url);
      return candidate.protocol === "https:" && candidate.origin === configuredOrigin;
    } catch {
      return false;
    }
  };

  return (
    <View style={styles.container}>
      <StatusBar hidden />
      {configWarning ? (
        <View style={styles.warning}>
          <Text style={styles.warningText} numberOfLines={2}>{configWarning}</Text>
          <Pressable onPress={refreshKioskUrl} accessibilityRole="button">
            <Text style={styles.warningAction}>Retry</Text>
          </Pressable>
        </View>
      ) : null}
      <WebView
        ref={webViewRef}
        key={kioskUrl}
        source={{ uri: kioskUrl }}
        style={styles.webview}
        originWhitelist={["https://*"]}
        onShouldStartLoadWithRequest={shouldLoadRequest}
        onLoadStart={() => {
          setLoading(true);
          setPageError("");
        }}
        onLoadEnd={() => setLoading(false)}
        onError={(event) => {
          if (event.nativeEvent?.isForMainFrame === false) return;
          setLoading(false);
          setPageError("Check this device's internet connection, then try again.");
        }}
        onHttpError={(event) => {
          const nativeEvent = event.nativeEvent || {};
          if (nativeEvent.isForMainFrame === false) return;
          setLoading(false);
          setPageError(
            nativeEvent.statusCode
              ? `The kiosk server returned HTTP ${nativeEvent.statusCode}. Try again in a moment.`
              : "The kiosk server is temporarily unavailable. Try again in a moment.",
          );
        }}
        javaScriptEnabled
        domStorageEnabled
        mixedContentMode="never"
        allowFileAccess={false}
        allowFileAccessFromFileURLs={false}
        allowUniversalAccessFromFileURLs={false}
        javaScriptCanOpenWindowsAutomatically={false}
        setSupportMultipleWindows={false}
        pullToRefreshEnabled
      />
      {pageError ? (
        <View style={styles.error}>
          <Image
            source={require("../assets/heigen-studio-logo.png")}
            style={styles.errorLogo}
            resizeMode="contain"
            accessibilityLabel="Heigen Studio"
          />
          <Text style={styles.errorTitle}>We can’t load the kiosk right now</Text>
          <Text style={styles.errorText}>{pageError}</Text>
          <Pressable onPress={reload} style={styles.retryButton} accessibilityRole="button">
            <Text style={styles.retryText}>Try again</Text>
          </Pressable>
        </View>
      ) : null}
      {loading && !pageError ? (
        <View pointerEvents="none" style={styles.loadingOverlay}>
          <Image
            source={require("../assets/heigen-studio-logo.png")}
            style={styles.loadingLogo}
            resizeMode="contain"
            accessibilityLabel="Heigen Studio"
          />
          <ActivityIndicator size="large" color="#668a96" />
          <Text style={styles.loadingText}>Loading kiosk…</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#fff" },
  webview: { flex: 1 },
  warning: {
    backgroundColor: "#fff3cd",
    paddingHorizontal: 12,
    paddingVertical: 8,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  warningText: { color: "#664d03", flex: 1, fontSize: 12 },
  warningAction: { color: "#664d03", fontWeight: "700", padding: 6 },
  loadingOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: "center",
    justifyContent: "center",
    gap: 14,
    backgroundColor: "#f8fafc",
  },
  loadingLogo: { width: 120, height: 120 },
  loadingText: { color: "#52636a", fontSize: 14 },
  error: {
    ...StyleSheet.absoluteFillObject,
    alignItems: "center",
    justifyContent: "center",
    padding: 32,
    backgroundColor: "#f8fafc",
    gap: 12,
  },
  errorLogo: { width: 136, height: 136, marginBottom: 8 },
  errorTitle: {
    color: "#243b45",
    fontSize: 20,
    fontWeight: "700",
    textAlign: "center",
  },
  errorText: { color: "#52636a", textAlign: "center", maxWidth: 320 },
  retryButton: {
    backgroundColor: "#668a96",
    borderRadius: 8,
    marginTop: 8,
    paddingHorizontal: 24,
    paddingVertical: 12,
  },
  retryText: { color: "#fff", fontWeight: "700" },
});
