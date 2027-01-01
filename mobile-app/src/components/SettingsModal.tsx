import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AstraPalette } from '../theme/astraTheme';
import {
  AppPreferences,
  InventoryComponent,
  MySqlSyncConfig,
  ScannerModePreference,
  ThemePreference,
  UserAccount,
} from '../types/models';
import * as authService from '../services/authService';
import * as syncService from '../services/syncService';
import * as sqliteService from '../database/sqliteService';
import {
  CloseIcon,
  CloudIcon,
  DownloadIcon,
  EyeIcon,
  EyeOffIcon,
  RefreshIcon,
  UploadIcon,
} from './AstraIcons';

type SettingsTabKey = 'account' | 'preferences' | 'database' | 'permissions' | 'about';

interface SettingsModalProps {
  visible: boolean;
  initialTab?: SettingsTabKey;
  palette: AstraPalette;
  currentUser: UserAccount | null;
  preferences: AppPreferences;
  mysqlConfig: MySqlSyncConfig;
  components: InventoryComponent[];
  onClose: () => void;
  onUserUpdated: (user: UserAccount) => void;
  onSignOut: () => void;
  onOpenAuditLog: () => void;
  onPreferencesChange: (next: AppPreferences) => void;
  onMysqlConfigChange: (next: MySqlSyncConfig) => void;
  onSyncComplete: (result: {
    mergedComponents?: InventoryComponent[];
    message: string;
    ok: boolean;
    lastSyncTime?: string;
  }) => void;
  onShowToast: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  visible,
  initialTab = 'account',
  palette,
  currentUser,
  preferences,
  mysqlConfig,
  components,
  onClose,
  onUserUpdated,
  onSignOut,
  onOpenAuditLog,
  onPreferencesChange,
  onMysqlConfigChange,
  onSyncComplete,
  onShowToast,
}) => {
  const isAdmin = Boolean(
    currentUser && (currentUser.role === 'admin' || currentUser.username.toLowerCase() === 'admin')
  );
  const canManageDb = Boolean(currentUser && (isAdmin || currentUser.canManageDatabase));

  const [tab, setTab] = useState<SettingsTabKey>(initialTab);

  // Account forms
  const [newEmail, setNewEmail] = useState('');
  const [emailPassword, setEmailPassword] = useState('');
  const [curPassword, setCurPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPass, setConfirmPass] = useState('');

  // Preferences form
  const [geminiKey, setGeminiKey] = useState(preferences.geminiApiKey);

  // Database form
  const [dbEnabled, setDbEnabled] = useState(mysqlConfig.enabled);
  const [bridgeUrl, setBridgeUrl] = useState(mysqlConfig.bridgeUrl);
  const [bridgeToken, setBridgeToken] = useState(mysqlConfig.bridgeToken || '');
  const [showBridgeToken, setShowBridgeToken] = useState(false);
  const [dbHost, setDbHost] = useState(mysqlConfig.host);
  const [dbPort, setDbPort] = useState(String(mysqlConfig.port || 3306));
  const [dbName, setDbName] = useState(mysqlConfig.database);
  const [dbUser, setDbUser] = useState(mysqlConfig.user);
  const [dbPass, setDbPass] = useState(mysqlConfig.password);
  const [showDbPass, setShowDbPass] = useState(false);
  const [dbFeedback, setDbFeedback] = useState<{ ok: boolean; msg: string } | null>(null);
  const [dbBusy, setDbBusy] = useState(false);

  // Permissions list
  const [allUsers, setAllUsers] = useState<UserAccount[]>([]);

  useEffect(() => {
    if (!visible) return;
    let nextTab = initialTab;
    if (nextTab === 'database' && !canManageDb) nextTab = 'account';
    if (nextTab === 'permissions' && !isAdmin) nextTab = 'account';
    setTab(nextTab);

    setGeminiKey(preferences.geminiApiKey);
    setDbEnabled(mysqlConfig.enabled);
    setBridgeUrl(mysqlConfig.bridgeUrl);
    setBridgeToken(mysqlConfig.bridgeToken || '');
    setShowBridgeToken(false);
    setDbHost(mysqlConfig.host);
    setDbPort(String(mysqlConfig.port || 3306));
    setDbName(mysqlConfig.database);
    setDbUser(mysqlConfig.user);
    setDbPass(mysqlConfig.password);
    setDbFeedback(null);

    if (isAdmin) {
      sqliteService.getAllUsers(false).then(setAllUsers).catch(() => {});
    }
  }, [visible, initialTab, canManageDb, isAdmin, preferences, mysqlConfig]);

  const handleUpdateEmail = async () => {
    const res = await authService.changeUserEmail({ newEmail, currentPassword: emailPassword });
    if (res.ok && res.user) {
      onUserUpdated(res.user);
      setNewEmail('');
      setEmailPassword('');
      onShowToast('Email updated!', 'success');
    } else {
      onShowToast(res.error || 'Could not update email.', 'error');
    }
  };

  const handleUpdatePassword = async () => {
    if (newPassword !== confirmPass) {
      onShowToast('New passwords do not match.', 'error');
      return;
    }
    const res = await authService.changeUserPassword({ currentPassword: curPassword, newPassword });
    if (res.ok) {
      setCurPassword('');
      setNewPassword('');
      setConfirmPass('');
      onShowToast('Password updated!', 'success');
    } else {
      onShowToast(res.error || 'Could not update password.', 'error');
    }
  };

  const buildFormConfig = (): MySqlSyncConfig => ({
    enabled: dbEnabled,
    bridgeUrl: syncService.normalizeBridgeUrl(bridgeUrl),
    bridgeToken: bridgeToken.trim(),
    host: dbHost.trim() || 'localhost',
    port: parseInt(dbPort, 10) || 3306,
    database: dbName.trim() || 'lab_inventory_db',
    user: dbUser.trim() || 'root',
    password: dbPass,
    lastSyncTime: mysqlConfig.lastSyncTime,
  });

  const handleTestBridge = async () => {
    setDbBusy(true);
    const res = await syncService.checkBridgeHealth(bridgeUrl);
    setDbBusy(false);
    setDbFeedback({ ok: res.ok, msg: res.message });
  };

  const handleTestMysql = async () => {
    setDbBusy(true);
    const res = await syncService.testMySqlConnection(buildFormConfig());
    setDbBusy(false);
    setDbFeedback({ ok: res.online, msg: res.message });
  };

  const handleSaveAndConnect = async () => {
    setDbBusy(true);
    const saved = await syncService.saveMySqlConfig(buildFormConfig());
    onMysqlConfigChange(saved);
    setDbBusy(false);
    onShowToast(saved.enabled ? 'Saved database configuration' : 'Sync disabled (Working offline)', 'info');
    if (saved.enabled) {
      await handleSync('merge');
    }
  };

  const handleSync = async (mode: 'merge' | 'push' | 'pull') => {
    setDbBusy(true);
    const saved = await syncService.saveMySqlConfig(buildFormConfig());
    onMysqlConfigChange(saved);
    const res = await syncService.syncWithRemote(components, mode);
    setDbBusy(false);
    setDbFeedback({ ok: res.ok, msg: res.message });
    onSyncComplete(res);
  };

  const handleToggleUserPerm = async (
    targetUsername: string,
    key: 'canDeleteAll' | 'canModifyInventory' | 'canManageDatabase',
    val: boolean
  ) => {
    const target = allUsers.find((u) => u.username === targetUsername);
    if (!target) return;
    const nextPerms = {
      canDeleteAll: key === 'canDeleteAll' ? val : target.canDeleteAll,
      canModifyInventory: key === 'canModifyInventory' ? val : target.canModifyInventory,
      canManageDatabase: key === 'canManageDatabase' ? val : target.canManageDatabase,
    };
    const res = await authService.updateUserPermissions(targetUsername, nextPerms);
    if (!res.ok) {
      onShowToast(res.error || 'Unauthorized.', 'error');
      return;
    }
    const refreshed = await sqliteService.getAllUsers(false);
    setAllUsers(refreshed);
    onShowToast(`Updated permissions for ${targetUsername}`, 'success');
  };

  const tabs: Array<{ key: SettingsTabKey; label: string; visible: boolean }> = [
    { key: 'account', label: 'Account', visible: true },
    { key: 'preferences', label: 'App & AI', visible: true },
    { key: 'database', label: 'Database', visible: canManageDb },
    { key: 'permissions', label: 'Permissions', visible: isAdmin },
    { key: 'about', label: 'About', visible: true },
  ];

  const switchProps = (val: boolean) => ({
    trackColor: { false: palette.bgContainerHighest, true: palette.primary },
    thumbColor: val ? palette.onPrimary : palette.textSecondary,
    ios_backgroundColor: palette.bgContainerHighest,
  });

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <SafeAreaView style={[styles.root, { backgroundColor: palette.bgSurface }]}>
        <View style={[styles.header, { borderBottomColor: palette.borderSubtle }]}>
          <View>
            <Text style={[styles.title, { color: palette.textPrimary }]}>Settings</Text>
            <Text style={[styles.subtitle, { color: palette.textSecondary }]}>
              Account, Theme, AI Scanner & Shared Sync
            </Text>
          </View>
          <TouchableOpacity
            onPress={onClose}
            style={[styles.closeBtn, { backgroundColor: palette.bgContainerHigh, borderColor: palette.borderSubtle }]}
          >
            <CloseIcon size={15} color={palette.textPrimary} />
          </TouchableOpacity>
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={[styles.tabBar, { borderBottomColor: palette.borderSubtle }]}
          contentContainerStyle={{ gap: 6, paddingHorizontal: 14, alignItems: 'center' }}
        >
          {tabs.filter((t) => t.visible).map((t) => (
            <TouchableOpacity
              key={t.key}
              onPress={() => setTab(t.key)}
              style={[
                styles.tabPill,
                { borderColor: palette.borderSubtle, backgroundColor: palette.bgContainerHigh },
                tab === t.key && { backgroundColor: palette.primary, borderColor: palette.primary },
              ]}
            >
              <Text style={{ fontSize: 12.5, fontWeight: '600', color: tab === t.key ? palette.onPrimary : palette.textSecondary }}>
                {t.label}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>

        <ScrollView style={styles.body} contentContainerStyle={styles.bodyContent} keyboardShouldPersistTaps="handled">
          {/* TAB 1: ACCOUNT */}
          {tab === 'account' && (
            <View style={styles.stack}>
              <View style={[styles.card, { backgroundColor: palette.modalSurface, borderColor: palette.borderSubtle }]}>
                <Text style={[styles.sectionTitle, { color: palette.textPrimary }]}>Account Profile</Text>
                <Text style={[styles.rowText, { color: palette.textSecondary }]}>
                  Username: <Text style={{ color: palette.textPrimary, fontWeight: '700' }}>{currentUser?.username || '—'}</Text>
                </Text>
                <Text style={[styles.rowText, { color: palette.textSecondary }]}>
                  Email: <Text style={{ color: palette.textPrimary }}>{currentUser?.email || '—'}</Text>
                </Text>
                <Text style={[styles.rowText, { color: palette.textSecondary }]}>
                  Role: <Text style={{ color: palette.textPrimary, fontWeight: '600' }}>{isAdmin ? 'Administrator' : 'Lab User'}</Text>
                </Text>
                <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
                  <TouchableOpacity
                    onPress={() => { onClose(); onOpenAuditLog(); }}
                    style={[styles.outlineBtn, { backgroundColor: palette.bgContainerHigh, borderColor: palette.borderMedium }]}
                  >
                    <Text style={{ color: palette.textPrimary, fontWeight: '600', fontSize: 12.5 }}>Audit Log</Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={onSignOut} style={[styles.outlineBtn, { borderColor: palette.errBorder, backgroundColor: palette.errBg }]}>
                    <Text style={{ color: palette.errText, fontWeight: '600', fontSize: 12.5 }}>Sign Out</Text>
                  </TouchableOpacity>
                </View>
              </View>

              <View style={[styles.card, { backgroundColor: palette.modalSurface, borderColor: palette.borderSubtle }]}>
                <Text style={[styles.sectionTitle, { color: palette.textPrimary }]}>Change Email</Text>
                <TextInput
                  value={newEmail}
                  onChangeText={setNewEmail}
                  placeholder="New email address"
                  placeholderTextColor={palette.textMuted}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  style={[styles.input, { color: palette.textPrimary, borderColor: palette.borderMedium, backgroundColor: palette.inputBg }]}
                />
                <TextInput
                  value={emailPassword}
                  onChangeText={setEmailPassword}
                  placeholder="Current password"
                  placeholderTextColor={palette.textMuted}
                  secureTextEntry
                  style={[styles.input, { color: palette.textPrimary, borderColor: palette.borderMedium, backgroundColor: palette.inputBg }]}
                />
                <TouchableOpacity onPress={handleUpdateEmail} style={[styles.primaryBtn, { backgroundColor: palette.primary }]}>
                  <Text style={{ color: palette.onPrimary, fontWeight: '700' }}>Update Email</Text>
                </TouchableOpacity>
              </View>

              <View style={[styles.card, { backgroundColor: palette.modalSurface, borderColor: palette.borderSubtle }]}>
                <Text style={[styles.sectionTitle, { color: palette.textPrimary }]}>Change Password</Text>
                <TextInput
                  value={curPassword}
                  onChangeText={setCurPassword}
                  placeholder="Current password"
                  placeholderTextColor={palette.textMuted}
                  secureTextEntry
                  style={[styles.input, { color: palette.textPrimary, borderColor: palette.borderMedium, backgroundColor: palette.inputBg }]}
                />
                <TextInput
                  value={newPassword}
                  onChangeText={setNewPassword}
                  placeholder="New password (min 8 chars)"
                  placeholderTextColor={palette.textMuted}
                  secureTextEntry
                  style={[styles.input, { color: palette.textPrimary, borderColor: palette.borderMedium, backgroundColor: palette.inputBg }]}
                />
                <TextInput
                  value={confirmPass}
                  onChangeText={setConfirmPass}
                  placeholder="Confirm new password"
                  placeholderTextColor={palette.textMuted}
                  secureTextEntry
                  style={[styles.input, { color: palette.textPrimary, borderColor: palette.borderMedium, backgroundColor: palette.inputBg }]}
                />
                <TouchableOpacity onPress={handleUpdatePassword} style={[styles.primaryBtn, { backgroundColor: palette.primary }]}>
                  <Text style={{ color: palette.onPrimary, fontWeight: '700' }}>Change Password</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}

          {/* TAB 2: APPLICATION & AI SCANNER */}
          {tab === 'preferences' && (
            <View style={styles.stack}>
              <View style={[styles.card, { backgroundColor: palette.modalSurface, borderColor: palette.borderSubtle }]}>
                <Text style={[styles.sectionTitle, { color: palette.textPrimary }]}>Color Mode (GPT-6 Astra)</Text>
                <View style={{ flexDirection: 'row', gap: 8, marginTop: 4 }}>
                  {(['system', 'dark', 'light'] as ThemePreference[]).map((mode) => (
                    <TouchableOpacity
                      key={mode}
                      onPress={() => onPreferencesChange({ ...preferences, theme: mode })}
                      style={[
                        styles.choicePill,
                        { borderColor: palette.borderMedium, backgroundColor: palette.bgContainerHigh },
                        preferences.theme === mode && { backgroundColor: palette.primary, borderColor: palette.primary },
                      ]}
                    >
                      <Text style={{ fontWeight: '600', fontSize: 12.5, color: preferences.theme === mode ? palette.onPrimary : palette.textPrimary }}>
                        {mode === 'system' ? 'System' : mode === 'dark' ? 'Dark Space' : 'Light'}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>

                <View style={styles.switchRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: palette.textPrimary, fontWeight: '600' }}>Keep me signed in (Auto Login)</Text>
                    <Text style={{ color: palette.textSecondary, fontSize: 11.5 }}>Restores your session automatically on launch.</Text>
                  </View>
                  <Switch
                    value={preferences.autoLogin}
                    {...switchProps(preferences.autoLogin)}
                    onValueChange={(v) =>
                      onPreferencesChange({
                        ...preferences,
                        autoLogin: v,
                        autoLoginUsername: v ? currentUser?.username || '' : '',
                      })
                    }
                  />
                </View>
              </View>

              <View style={[styles.card, { backgroundColor: palette.modalSurface, borderColor: palette.borderSubtle }]}>
                <Text style={[styles.sectionTitle, { color: palette.textPrimary }]}>Camera Scanner & AI Label Analysis</Text>
                <Text style={[styles.desc, { color: palette.textSecondary }]}>
                  Choose your default scan mode and optionally configure a Gemini API key for photo-based IC & reel label analysis (`gemini-3.5-flash-lite`).
                </Text>
                <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
                  {(['hybrid', 'offline', 'ai'] as ScannerModePreference[]).map((sm) => (
                    <TouchableOpacity
                      key={sm}
                      onPress={() => onPreferencesChange({ ...preferences, scannerMode: sm })}
                      style={[
                        styles.choicePill,
                        { borderColor: palette.borderMedium, backgroundColor: palette.bgContainerHigh },
                        preferences.scannerMode === sm && { backgroundColor: palette.primary, borderColor: palette.primary },
                      ]}
                    >
                      <Text style={{ fontWeight: '600', fontSize: 12, color: preferences.scannerMode === sm ? palette.onPrimary : palette.textPrimary }}>
                        {sm === 'hybrid' ? 'Hybrid (Both)' : sm === 'offline' ? 'Offline Barcode' : 'AI Vision'}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
                <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>Gemini API Key (Optional for AI Photo Scan)</Text>
                <TextInput
                  value={geminiKey}
                  onChangeText={setGeminiKey}
                  secureTextEntry
                  placeholder="AIza..."
                  placeholderTextColor={palette.textMuted}
                  style={[styles.input, { color: palette.textPrimary, borderColor: palette.borderMedium, backgroundColor: palette.inputBg }]}
                />
                <TouchableOpacity
                  onPress={() => {
                    onPreferencesChange({ ...preferences, geminiApiKey: geminiKey.trim() });
                    onShowToast('Saved scanner & AI preferences', 'success');
                  }}
                  style={[styles.primaryBtn, { backgroundColor: palette.primary }]}
                >
                  <Text style={{ color: palette.onPrimary, fontWeight: '700' }}>Save Scanner Settings</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}

          {/* TAB 3: DATABASE & SHARED MYSQL SYNC */}
          {tab === 'database' && canManageDb && (
            <View style={styles.stack}>
              <View style={[styles.card, { backgroundColor: palette.modalSurface, borderColor: palette.borderSubtle }]}>
                <View style={styles.switchRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.sectionTitle, { color: palette.textPrimary }]}>Enable Shared Database Sync</Text>
                    <Text style={[styles.desc, { color: palette.textSecondary }]}>
                      Connects to the same MySQL server & Desktop Sync Bridge. Last sync: {mysqlConfig.lastSyncTime || 'Never'}
                    </Text>
                  </View>
                  <Switch value={dbEnabled} {...switchProps(dbEnabled)} onValueChange={setDbEnabled} />
                </View>

                <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>Sync Bridge URL (Desktop LAN IP or Railway URL)</Text>
                <TextInput
                  value={bridgeUrl}
                  onChangeText={setBridgeUrl}
                  autoCapitalize="none"
                  placeholder="http://192.168.1.100:47820"
                  placeholderTextColor={palette.textMuted}
                  style={[styles.input, { color: palette.textPrimary, borderColor: palette.borderMedium, backgroundColor: palette.inputBg }]}
                />
                {syncService.isInsecureRemoteHttpUrl(bridgeUrl) && (
                  <Text style={{ color: '#F59E0B', fontSize: 11, marginTop: 4 }}>
                    Warning: Using unencrypted http:// to a remote host exposes your Bearer token in transit. Use https://.
                  </Text>
                )}

                <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>Bridge Pairing Token (from Desktop Settings &rarr; Database)</Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <TextInput
                    value={bridgeToken}
                    onChangeText={setBridgeToken}
                    autoCapitalize="none"
                    autoCorrect={false}
                    secureTextEntry={!showBridgeToken}
                    placeholder="Paste Bearer token"
                    placeholderTextColor={palette.textMuted}
                    style={[styles.input, { flex: 1, color: palette.textPrimary, borderColor: palette.borderMedium, backgroundColor: palette.inputBg }]}
                  />
                  <TouchableOpacity
                    onPress={() => setShowBridgeToken((v) => !v)}
                    style={[styles.eyeBtn, { backgroundColor: palette.bgContainerHigh, borderColor: palette.borderSubtle }]}
                  >
                    {showBridgeToken ? (
                      <EyeOffIcon size={15} color={palette.textSecondary} />
                    ) : (
                      <EyeIcon size={15} color={palette.textSecondary} />
                    )}
                  </TouchableOpacity>
                </View>

                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <View style={{ flex: 2 }}>
                    <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>MySQL Host / IP</Text>
                    <TextInput
                      value={dbHost}
                      onChangeText={setDbHost}
                      autoCapitalize="none"
                      placeholder="localhost or proxy.rlwy.net"
                      placeholderTextColor={palette.textMuted}
                      style={[styles.input, { color: palette.textPrimary, borderColor: palette.borderMedium, backgroundColor: palette.inputBg }]}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>Port</Text>
                    <TextInput
                      value={dbPort}
                      onChangeText={setDbPort}
                      keyboardType="number-pad"
                      placeholder="3306"
                      placeholderTextColor={palette.textMuted}
                      style={[styles.input, { color: palette.textPrimary, borderColor: palette.borderMedium, backgroundColor: palette.inputBg }]}
                    />
                  </View>
                </View>

                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>Database Name</Text>
                    <TextInput
                      value={dbName}
                      onChangeText={setDbName}
                      autoCapitalize="none"
                      placeholder="lab_inventory_db"
                      placeholderTextColor={palette.textMuted}
                      style={[styles.input, { color: palette.textPrimary, borderColor: palette.borderMedium, backgroundColor: palette.inputBg }]}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>Username</Text>
                    <TextInput
                      value={dbUser}
                      onChangeText={setDbUser}
                      autoCapitalize="none"
                      placeholder="root"
                      placeholderTextColor={palette.textMuted}
                      style={[styles.input, { color: palette.textPrimary, borderColor: palette.borderMedium, backgroundColor: palette.inputBg }]}
                    />
                  </View>
                </View>

                <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>Password</Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <TextInput
                    value={dbPass}
                    onChangeText={setDbPass}
                    secureTextEntry={!showDbPass}
                    placeholder="••••••••"
                    placeholderTextColor={palette.textMuted}
                    style={[styles.input, { flex: 1, color: palette.textPrimary, borderColor: palette.borderMedium, backgroundColor: palette.inputBg }]}
                  />
                  <TouchableOpacity
                    onPress={() => setShowDbPass((v) => !v)}
                    style={[styles.eyeBtn, { backgroundColor: palette.bgContainerHigh, borderColor: palette.borderSubtle }]}
                  >
                    {showDbPass ? (
                      <EyeOffIcon size={15} color={palette.textSecondary} />
                    ) : (
                      <EyeIcon size={15} color={palette.textSecondary} />
                    )}
                  </TouchableOpacity>
                </View>

                {dbFeedback && (
                  <View
                    style={[
                      styles.feedbackBox,
                      {
                        backgroundColor: dbFeedback.ok ? palette.okBg : palette.errBg,
                        borderColor: dbFeedback.ok ? palette.okBorder : palette.errBorder,
                      },
                    ]}
                  >
                    <Text style={{ color: dbFeedback.ok ? palette.okText : palette.errText, fontSize: 12.5, fontWeight: '600' }}>
                      {dbFeedback.msg}
                    </Text>
                  </View>
                )}

                {dbBusy && <ActivityIndicator color={palette.primary} style={{ marginVertical: 6 }} />}

                <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', marginTop: 6 }}>
                  <TouchableOpacity
                    disabled={dbBusy}
                    onPress={handleTestBridge}
                    style={[styles.outlineBtn, { backgroundColor: palette.bgContainerHigh, borderColor: palette.borderMedium }]}
                  >
                    <Text style={{ color: palette.textPrimary, fontWeight: '600', fontSize: 12 }}>Check Bridge</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    disabled={dbBusy}
                    onPress={handleTestMysql}
                    style={[styles.outlineBtn, { backgroundColor: palette.bgContainerHigh, borderColor: palette.borderMedium }]}
                  >
                    <Text style={{ color: palette.textPrimary, fontWeight: '600', fontSize: 12 }}>Test MySQL</Text>
                  </TouchableOpacity>
                  <TouchableOpacity disabled={dbBusy} onPress={handleSaveAndConnect} style={[styles.primaryBtn, { flex: 1, backgroundColor: palette.primary }]}>
                    <Text style={{ color: palette.onPrimary, fontWeight: '700', fontSize: 12.5 }}>Save & Connect</Text>
                  </TouchableOpacity>
                </View>

                <View style={{ gap: 8, marginTop: 10, paddingTop: 10, borderTopWidth: 1, borderTopColor: palette.borderSubtle }}>
                  <TouchableOpacity
                    disabled={dbBusy}
                    onPress={() => handleSync('merge')}
                    style={[styles.primaryBtnIcon, { backgroundColor: palette.primary }]}
                  >
                    <RefreshIcon size={14} color={palette.onPrimary} />
                    <Text style={{ color: palette.onPrimary, fontWeight: '700', fontSize: 13 }}>Sync Now (Smart Merge)</Text>
                  </TouchableOpacity>
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <TouchableOpacity
                      disabled={dbBusy}
                      onPress={() => handleSync('push')}
                      style={[styles.outlineBtnIcon, { flex: 1, backgroundColor: palette.bgContainerHigh, borderColor: palette.borderMedium }]}
                    >
                      <UploadIcon size={13} color={palette.textPrimary} />
                      <Text style={{ color: palette.textPrimary, fontWeight: '600', fontSize: 11.5 }}>Upload Local</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      disabled={dbBusy}
                      onPress={() => handleSync('pull')}
                      style={[styles.outlineBtnIcon, { flex: 1, backgroundColor: palette.bgContainerHigh, borderColor: palette.borderMedium }]}
                    >
                      <DownloadIcon size={13} color={palette.textPrimary} />
                      <Text style={{ color: palette.textPrimary, fontWeight: '600', fontSize: 11.5 }}>Download Cloud</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              </View>
            </View>
          )}

          {/* TAB 4: ADMIN USER PERMISSIONS */}
          {tab === 'permissions' && isAdmin && (
            <View style={styles.stack}>
              {allUsers.map((u) => {
                const isRoot = u.username.toLowerCase() === 'admin';
                return (
                  <View key={u.username} style={[styles.card, { backgroundColor: palette.modalSurface, borderColor: palette.borderSubtle }]}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                      <View>
                        <Text style={{ color: palette.textPrimary, fontWeight: '700', fontSize: 14 }}>{u.username}</Text>
                        <Text style={{ color: palette.textSecondary, fontSize: 11.5 }}>{u.email}</Text>
                      </View>
                      <Text style={{ color: isRoot ? palette.textPrimary : palette.textSecondary, fontSize: 11.5, fontWeight: '600' }}>
                        {isRoot ? 'Root Admin' : u.role}
                      </Text>
                    </View>
                    {!isRoot && (
                      <View style={{ gap: 6, marginTop: 6 }}>
                        <View style={styles.switchRow}>
                          <Text style={{ color: palette.textPrimary, fontSize: 12.5 }}>Modify Inventory</Text>
                          <Switch
                            value={u.canModifyInventory}
                            {...switchProps(u.canModifyInventory)}
                            onValueChange={(v) => handleToggleUserPerm(u.username, 'canModifyInventory', v)}
                          />
                        </View>
                        <View style={styles.switchRow}>
                          <Text style={{ color: palette.textPrimary, fontSize: 12.5 }}>Delete All Data</Text>
                          <Switch
                            value={u.canDeleteAll}
                            {...switchProps(u.canDeleteAll)}
                            onValueChange={(v) => handleToggleUserPerm(u.username, 'canDeleteAll', v)}
                          />
                        </View>
                        <View style={styles.switchRow}>
                          <Text style={{ color: palette.textPrimary, fontSize: 12.5 }}>Manage Database</Text>
                          <Switch
                            value={u.canManageDatabase}
                            {...switchProps(u.canManageDatabase)}
                            onValueChange={(v) => handleToggleUserPerm(u.username, 'canManageDatabase', v)}
                          />
                        </View>
                      </View>
                    )}
                  </View>
                );
              })}
            </View>
          )}

          {/* TAB 5: ABOUT */}
          {tab === 'about' && (
            <View style={[styles.card, { backgroundColor: palette.modalSurface, borderColor: palette.borderSubtle }]}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <CloudIcon size={17} color={palette.textPrimary} />
                <Text style={[styles.sectionTitle, { color: palette.textPrimary }]}>Lab Inventory Mobile</Text>
              </View>
              <Text style={[styles.rowText, { color: palette.textSecondary }]}>Version: v2.2.0 (GPT-6 Astra Edition)</Text>
              <Text style={[styles.rowText, { color: palette.textSecondary }]}>Developer: Ahmed Aboeita</Text>
              <Text style={[styles.rowText, { color: palette.textSecondary }]}>Platform: React Native / Expo ({Platform.OS})</Text>
              <Text style={[styles.desc, { color: palette.textMuted, marginTop: 6 }]}>
                Offline-first SQLite inventory & BOM analyzer with dual-engine camera scanning (ECIA/LCSC barcode parser + Gemini Vision) and shared MySQL synchronization with the Electron Desktop App.
              </Text>
            </View>
          )}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth },
  title: { fontSize: 17.5, fontWeight: '700', letterSpacing: -0.2 },
  subtitle: { fontSize: 11.5, marginTop: 2 },
  closeBtn: { width: 32, height: 32, borderRadius: 16, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  tabBar: { maxHeight: 50, borderBottomWidth: StyleSheet.hairlineWidth },
  tabPill: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 999, borderWidth: 1 },
  body: { flex: 1 },
  bodyContent: { padding: 14, paddingBottom: 40 },
  stack: { gap: 12 },
  card: { borderRadius: 12, borderWidth: 1, padding: 14, gap: 8 },
  sectionTitle: { fontSize: 15, fontWeight: '700' },
  desc: { fontSize: 12, lineHeight: 17 },
  rowText: { fontSize: 13 },
  fieldLabel: { fontSize: 11.5, fontWeight: '600', marginTop: 4 },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 11, paddingVertical: 9, fontSize: 13.5 },
  eyeBtn: { width: 40, height: 40, borderRadius: 10, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  primaryBtn: { paddingVertical: 11, paddingHorizontal: 14, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  primaryBtnIcon: { flexDirection: 'row', gap: 7, paddingVertical: 11, paddingHorizontal: 14, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  outlineBtn: { paddingVertical: 9, paddingHorizontal: 12, borderRadius: 10, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  outlineBtnIcon: { flexDirection: 'row', gap: 6, paddingVertical: 10, paddingHorizontal: 12, borderRadius: 10, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  choicePill: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, borderWidth: 1 },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginTop: 4 },
  feedbackBox: { padding: 10, borderRadius: 10, borderWidth: 1 },
});
