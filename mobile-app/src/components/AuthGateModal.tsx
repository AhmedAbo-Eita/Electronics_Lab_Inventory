import React, { useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { AstraPalette } from '../theme/astraTheme';
import { UserAccount } from '../types/models';
import * as authService from '../services/authService';
import { SegmentedControl } from './SegmentedControl';
import { EyeIcon, EyeOffIcon, LockIcon, MailIcon, ShieldIcon, UserIcon } from './AstraIcons';

interface AuthGateModalProps {
  visible: boolean;
  palette: AstraPalette;
  onAuthenticated: (user: UserAccount) => void;
}

type FocusField = 'username' | 'email' | 'password' | 'confirm' | null;

export const AuthGateModal: React.FC<AuthGateModalProps> = ({
  visible,
  palette,
  onAuthenticated,
}) => {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [focused, setFocused] = useState<FocusField>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const shakeAnim = useRef(new Animated.Value(0)).current;

  const triggerShake = () => {
    shakeAnim.setValue(0);
    Animated.sequence([
      Animated.timing(shakeAnim, { toValue: 10, duration: 55, useNativeDriver: true }),
      Animated.timing(shakeAnim, { toValue: -10, duration: 55, useNativeDriver: true }),
      Animated.timing(shakeAnim, { toValue: 7, duration: 55, useNativeDriver: true }),
      Animated.timing(shakeAnim, { toValue: -7, duration: 55, useNativeDriver: true }),
      Animated.timing(shakeAnim, { toValue: 0, duration: 50, useNativeDriver: true }),
    ]).start();
  };

  const handleSubmit = async () => {
    setFeedback(null);
    setLoading(true);
    try {
      if (mode === 'login') {
        const res = await authService.loginUser({ username, password });
        if (res.ok && res.user) {
          setPassword('');
          onAuthenticated(res.user);
        } else {
          setFeedback(res.error || 'Authentication failed.');
          triggerShake();
        }
      } else {
        if (password.length < authService.MIN_PASSWORD_LENGTH) {
          setFeedback(`Password must be at least ${authService.MIN_PASSWORD_LENGTH} characters long.`);
          triggerShake();
          setLoading(false);
          return;
        }
        if (password !== confirmPassword) {
          setFeedback('Passwords do not match.');
          triggerShake();
          setLoading(false);
          return;
        }
        const res = await authService.registerUser({ username, email, password });
        if (res.ok && res.user) {
          setPassword('');
          setConfirmPassword('');
          onAuthenticated(res.user);
        } else {
          setFeedback(res.error || 'Registration failed.');
          triggerShake();
        }
      }
    } finally {
      setLoading(false);
    }
  };

  const logoSource =
    palette.mode === 'dark'
      ? require('../../assets/appLogo_dark.png')
      : require('../../assets/appLogo.png');

  const inputWrapStyle = (field: FocusField) => [
    styles.inputWrap,
    {
      backgroundColor: palette.inputBg,
      borderColor: focused === field ? palette.borderStrong : palette.borderMedium,
    },
  ];

  return (
    <Modal visible={visible} transparent animationType="fade">
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={[
          styles.backdrop,
          { backgroundColor: palette.mode === 'dark' ? 'rgba(0,0,0,0.92)' : 'rgba(247,247,245,0.94)' },
        ]}
      >
        <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
          <Animated.View
            style={[
              styles.card,
              {
                backgroundColor: palette.modalSurface,
                borderColor: palette.borderMedium,
                transform: [{ translateX: shakeAnim }],
              },
            ]}
          >
            <Image source={logoSource} style={styles.logo} resizeMode="contain" />
            <Text style={[styles.title, { color: palette.textPrimary }]}>
              {mode === 'login' ? 'Welcome Back' : 'Create Lab Account'}
            </Text>
            <Text style={[styles.subtitle, { color: palette.textSecondary }]}>
              {mode === 'login'
                ? 'Sign in to manage, scan, and sync your electronics inventory'
                : 'Register an encrypted account synced with your lab database'}
            </Text>

            <View style={{ width: '100%', marginVertical: 12 }}>
              <SegmentedControl
                options={[
                  { key: 'login', label: 'Sign In' },
                  { key: 'register', label: 'Create Account' },
                ]}
                selectedKey={mode}
                onSelect={(k) => {
                  setMode(k as 'login' | 'register');
                  setFeedback(null);
                }}
                palette={palette}
              />
            </View>

            {feedback && (
              <View style={[styles.errorBox, { backgroundColor: palette.errBg, borderColor: palette.errBorder }]}>
                <Text style={[styles.errorText, { color: palette.errText }]}>{feedback}</Text>
              </View>
            )}

            <View style={styles.form}>
              <Text style={[styles.label, { color: palette.textSecondary }]}>
                {mode === 'login' ? 'Username or Email' : 'Username'}
              </Text>
              <View style={inputWrapStyle('username')}>
                <UserIcon size={15} color={palette.textMuted} />
                <TextInput
                  value={username}
                  onChangeText={setUsername}
                  onFocus={() => setFocused('username')}
                  onBlur={() => setFocused(null)}
                  autoCapitalize="none"
                  placeholder={mode === 'login' ? 'admin or email@lab.local' : 'Choose a username'}
                  placeholderTextColor={palette.textMuted}
                  style={[styles.input, { color: palette.textPrimary }]}
                />
              </View>

              {mode === 'register' && (
                <>
                  <Text style={[styles.label, { color: palette.textSecondary }]}>Email Address</Text>
                  <View style={inputWrapStyle('email')}>
                    <MailIcon size={15} color={palette.textMuted} />
                    <TextInput
                      value={email}
                      onChangeText={setEmail}
                      onFocus={() => setFocused('email')}
                      onBlur={() => setFocused(null)}
                      autoCapitalize="none"
                      keyboardType="email-address"
                      placeholder="engineer@example.com"
                      placeholderTextColor={palette.textMuted}
                      style={[styles.input, { color: palette.textPrimary }]}
                    />
                  </View>
                </>
              )}

              <Text style={[styles.label, { color: palette.textSecondary }]}>Password</Text>
              <View style={inputWrapStyle('password')}>
                <LockIcon size={15} color={palette.textMuted} />
                <TextInput
                  value={password}
                  onChangeText={setPassword}
                  onFocus={() => setFocused('password')}
                  onBlur={() => setFocused(null)}
                  secureTextEntry={!showPass}
                  placeholder={mode === 'register' ? `At least ${authService.MIN_PASSWORD_LENGTH} characters` : '••••••••'}
                  placeholderTextColor={palette.textMuted}
                  style={[styles.input, { color: palette.textPrimary }]}
                />
                <TouchableOpacity onPress={() => setShowPass((v) => !v)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                  {showPass ? (
                    <EyeOffIcon size={15} color={palette.textSecondary} />
                  ) : (
                    <EyeIcon size={15} color={palette.textSecondary} />
                  )}
                </TouchableOpacity>
              </View>

              {mode === 'register' && (
                <>
                  <Text style={[styles.label, { color: palette.textSecondary }]}>Confirm Password</Text>
                  <View style={inputWrapStyle('confirm')}>
                    <ShieldIcon size={15} color={palette.textMuted} />
                    <TextInput
                      value={confirmPassword}
                      onChangeText={setConfirmPassword}
                      onFocus={() => setFocused('confirm')}
                      onBlur={() => setFocused(null)}
                      secureTextEntry={!showPass}
                      placeholder="Re-type password"
                      placeholderTextColor={palette.textMuted}
                      style={[styles.input, { color: palette.textPrimary }]}
                    />
                  </View>
                </>
              )}

              <TouchableOpacity
                onPress={handleSubmit}
                disabled={loading}
                style={[styles.submitBtn, { backgroundColor: palette.primary }]}
              >
                {loading ? (
                  <ActivityIndicator color={palette.onPrimary} />
                ) : (
                  <Text style={[styles.submitText, { color: palette.onPrimary }]}>
                    {mode === 'login' ? 'Sign In' : 'Create Account'}
                  </Text>
                )}
              </TouchableOpacity>

              <Text style={[styles.hint, { color: palette.textMuted }]}>
                Default local administrator: admin / 1234
              </Text>
            </View>
          </Animated.View>
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: { flex: 1 },
  scrollContent: { flexGrow: 1, justifyContent: 'center', padding: 20 },
  card: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 22,
    alignItems: 'center',
  },
  logo: { width: 160, height: 46, marginBottom: 10 },
  title: { fontSize: 19.5, fontWeight: '700', letterSpacing: -0.3 },
  subtitle: { fontSize: 12.5, textAlign: 'center', marginTop: 4, lineHeight: 18 },
  errorBox: { width: '100%', padding: 10, borderRadius: 10, borderWidth: 1, marginBottom: 8 },
  errorText: { fontSize: 12.5, fontWeight: '600', textAlign: 'center' },
  form: { width: '100%', gap: 6, marginTop: 4 },
  label: { fontSize: 11.5, fontWeight: '600', marginTop: 4 },
  inputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    height: 44,
  },
  input: { flex: 1, fontSize: 14, paddingVertical: 0 },
  submitBtn: { borderRadius: 10, paddingVertical: 13, alignItems: 'center', marginTop: 14 },
  submitText: { fontSize: 14, fontWeight: '700' },
  hint: { fontSize: 11, textAlign: 'center', marginTop: 8 },
});
