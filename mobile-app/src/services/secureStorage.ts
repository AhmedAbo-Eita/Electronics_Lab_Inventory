/**
 * ============================================================================
 * Platform-Aware Secure Storage Wrapper
 * ============================================================================
 * Stores sensitive credentials (Sync Bridge pairing token, MySQL password,
 * Gemini API key) inside the OS hardware-backed keystore:
 *   - Android: Android Keystore via `expo-secure-store`
 *   - iOS: Keychain via `expo-secure-store`
 *   - Web: Falls back to `AsyncStorage` (since native SecureStore is unavailable
 *     on web browsers).
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

/**
 * Reads a secret string from secure OS storage.
 *
 * @param key Storage key (alphanumeric, `.`, `-`, `_` only for SecureStore compatibility).
 * @returns Stored string value or `null` if absent.
 */
export async function getSecureItem(key: string): Promise<string | null> {
  try {
    if (Platform.OS === 'web') {
      return await AsyncStorage.getItem(key);
    }
    return await SecureStore.getItemAsync(key);
  } catch {
    return null;
  }
}

/**
 * Writes a secret string to secure OS storage (or removes it when empty).
 *
 * @param key Storage key.
 * @param value Plaintext secret to protect at rest.
 */
export async function setSecureItem(key: string, value: string): Promise<void> {
  const clean = String(value ?? '');
  try {
    if (!clean) {
      await deleteSecureItem(key);
      return;
    }
    if (Platform.OS === 'web') {
      await AsyncStorage.setItem(key, clean);
      return;
    }
    await SecureStore.setItemAsync(key, clean, {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    });
  } catch {
    // Do not fall back to plaintext AsyncStorage on native Android/iOS
  }
}

/**
 * Deletes a secret entry from secure OS storage.
 *
 * @param key Storage key to remove.
 */
export async function deleteSecureItem(key: string): Promise<void> {
  try {
    if (Platform.OS === 'web') {
      await AsyncStorage.removeItem(key);
      return;
    }
    await SecureStore.deleteItemAsync(key);
  } catch {}
}
