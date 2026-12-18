// src/constants/api.js
import { Platform } from 'react-native';
import Constants from 'expo-constants';

const DEFAULT_API_PORT = '8000';
const DEFAULT_API_PATH = '/api';

function normalizeBaseUrl(url) {
    return String(url || '').trim().replace(/\/+$/, '');
}

function getExpoHost() {
    if (Platform.OS === 'web') return null; // page hostname (getDefaultHost) is what the device can reach
    const hostUri =
        Constants.expoConfig?.hostUri ||
        Constants.manifest2?.extra?.expoClient?.hostUri ||
        Constants.manifest?.debuggerHost;

    if (!hostUri) return null;
    return hostUri.split(':')[0] || null;
}

function getDefaultHost() {
    if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location?.hostname) {
        return window.location.hostname;
    }

    if (Platform.OS === 'android') {
        // Works for Android emulator; physical devices should use EXPO_PUBLIC_API_HOST.
        return '10.0.2.2';
    }

    return '127.0.0.1';
}

const runtimeBaseUrl =
    Platform.OS === 'web' && typeof window !== 'undefined'
        ? window.HEIGEN_API_BASE_URL
        : '';
const envBaseUrl = runtimeBaseUrl || process.env.EXPO_PUBLIC_API_BASE_URL;
const envHost = process.env.EXPO_PUBLIC_API_HOST;
const envPort = process.env.EXPO_PUBLIC_API_PORT || DEFAULT_API_PORT;
// Same-origin /api only exists behind the export servers (web-server.cjs, web-ngrok.cjs).
// The Metro dev server (__DEV__) has no /api proxy, e.g. phone at http://<lan-ip>:8090.
const isPublicWebKiosk =
    !__DEV__ &&
    Platform.OS === 'web' &&
    typeof window !== 'undefined' &&
    (window.location?.pathname?.startsWith('/kiosk') ||
        !['localhost', '127.0.0.1'].includes(window.location?.hostname));

const computedBaseUrl = envBaseUrl
    ? normalizeBaseUrl(envBaseUrl)
    : isPublicWebKiosk
        ? normalizeBaseUrl(`${window.location.origin}${DEFAULT_API_PATH}`)
    : normalizeBaseUrl(`http://${envHost || getExpoHost() || getDefaultHost()}:${envPort}${DEFAULT_API_PATH}`);

export const API_BASE_URL = computedBaseUrl;

export const ENDPOINTS = {
    // Catalog
    PACKAGES: `${API_BASE_URL}/packages/`,
    ADDONS: `${API_BASE_URL}/addons/`,
    CATEGORIES: `${API_BASE_URL}/packages/`, // filtered by ?category=

    // Booking & Customers
    BOOKINGS: `${API_BASE_URL}/bookings/`,
    CUSTOMERS: `${API_BASE_URL}/customers/`,

    // Recommendations
    RECOMMENDATIONS: (customerId) =>
        `${API_BASE_URL}/recommendations/${customerId}/`,
};

// Booking status values that mirror the Django model
export const BOOKING_STATUS = {
    PENDING: "Pending",
    ONGOING: "Ongoing",
    DONE: "BOOKED",
    CANCELLED: "Cancelled",
};
