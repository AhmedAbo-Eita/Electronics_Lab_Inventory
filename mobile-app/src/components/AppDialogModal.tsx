import React from 'react';
import { Modal, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { AstraPalette } from '../theme/astraTheme';

export interface DialogButton {
  label: string;
  variant?: 'primary' | 'danger' | 'secondary';
  onPress: () => void;
}

export interface DialogRequest {
  title: string;
  message: string;
  buttons: DialogButton[];
}

interface AppDialogModalProps {
  dialog: DialogRequest | null;
  palette: AstraPalette;
  onDismiss: () => void;
}

export const AppDialogModal: React.FC<AppDialogModalProps> = ({ dialog, palette, onDismiss }) => {
  if (!dialog) return null;

  return (
    <Modal visible={Boolean(dialog)} transparent animationType="fade" onRequestClose={onDismiss}>
      <View style={styles.backdrop}>
        <View
          style={[
            styles.card,
            { backgroundColor: palette.modalSurface, borderColor: palette.borderMedium },
          ]}
        >
          <Text style={[styles.title, { color: palette.textPrimary }]}>{dialog.title}</Text>
          <Text style={[styles.message, { color: palette.textSecondary }]}>{dialog.message}</Text>
          <View style={styles.actions}>
            {dialog.buttons.map((b, idx) => {
              const bg =
                b.variant === 'primary'
                  ? palette.primary
                  : b.variant === 'danger'
                  ? palette.errBg
                  : palette.bgContainerHigh;
              const fg =
                b.variant === 'primary'
                  ? palette.onPrimary
                  : b.variant === 'danger'
                  ? palette.errText
                  : palette.textPrimary;
              const border =
                b.variant === 'primary'
                  ? palette.primary
                  : b.variant === 'danger'
                  ? palette.errBorder
                  : palette.borderMedium;
              return (
                <TouchableOpacity
                  key={idx}
                  activeOpacity={0.8}
                  onPress={() => {
                    onDismiss();
                    b.onPress();
                  }}
                  style={[styles.btn, { backgroundColor: bg, borderColor: border }]}
                >
                  <Text style={[styles.btnText, { color: fg }]}>{b.label}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.72)',
    justifyContent: 'center',
    padding: 24,
  },
  card: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 20,
    gap: 10,
  },
  title: { fontSize: 16.5, fontWeight: '700', letterSpacing: -0.2 },
  message: { fontSize: 13.5, lineHeight: 19.5 },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    gap: 8,
    marginTop: 8,
  },
  btn: {
    paddingHorizontal: 15,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
  },
  btnText: { fontSize: 13, fontWeight: '600' },
});
