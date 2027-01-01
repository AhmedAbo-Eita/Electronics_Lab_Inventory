import React, { useMemo, useState } from 'react';
import {
  FlatList,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AstraPalette, MONO_FONT } from '../theme/astraTheme';
import { AuditLogEntry } from '../types/models';
import { formatAuditDate } from '../utils/componentHelpers';
import { CloseIcon, RefreshIcon, SearchIcon } from './AstraIcons';

interface AuditHistoryModalProps {
  visible: boolean;
  palette: AstraPalette;
  logs: AuditLogEntry[];
  onRefresh: () => void;
  onClose: () => void;
}

const ACTION_FILTERS = ['', 'ADD', 'EDIT', 'SCAN_IN', 'SCAN_OUT', 'DELETE', 'IMPORT', 'BOM_DEDUCT', 'SAVE'];

export const AuditHistoryModal: React.FC<AuditHistoryModalProps> = ({
  visible,
  palette,
  logs,
  onRefresh,
  onClose,
}) => {
  const [search, setSearch] = useState('');
  const [actionFilter, setActionFilter] = useState('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return logs.filter((l) => {
      if (actionFilter && l.actionType.toUpperCase() !== actionFilter) return false;
      if (q) {
        return (
          l.username.toLowerCase().includes(q) ||
          l.mpn.toLowerCase().includes(q) ||
          l.actionType.toLowerCase().includes(q) ||
          l.changeDetails.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [logs, search, actionFilter]);

  const getBadgeStyle = (action: string) => {
    const a = action.toUpperCase();
    if (a.includes('ADD') || a.includes('SCAN_IN') || a.includes('SAVE')) {
      return { bg: palette.okBg, fg: palette.okText, border: palette.okBorder };
    }
    if (a.includes('DELETE') || a.includes('CLEAR') || a.includes('SCAN_OUT')) {
      return { bg: palette.errBg, fg: palette.errText, border: palette.errBorder };
    }
    return { bg: palette.bgContainerHigh, fg: palette.textPrimary, border: palette.borderMedium };
  };

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <SafeAreaView style={[styles.root, { backgroundColor: palette.bgSurface }]}>
        <View style={[styles.header, { borderBottomColor: palette.borderSubtle }]}>
          <View>
            <Text style={[styles.title, { color: palette.textPrimary }]}>Audit History</Text>
            <Text style={[styles.subtitle, { color: palette.textSecondary }]}>
              {filtered.length} entries
            </Text>
          </View>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <TouchableOpacity
              onPress={onRefresh}
              style={[styles.iconBtn, { backgroundColor: palette.bgContainerHigh, borderColor: palette.borderSubtle }]}
            >
              <RefreshIcon size={15} color={palette.textPrimary} />
            </TouchableOpacity>
            <TouchableOpacity
              onPress={onClose}
              style={[styles.iconBtn, { backgroundColor: palette.bgContainerHigh, borderColor: palette.borderSubtle }]}
            >
              <CloseIcon size={15} color={palette.textPrimary} />
            </TouchableOpacity>
          </View>
        </View>

        <View style={styles.toolbar}>
          <View style={[styles.searchPill, { backgroundColor: palette.modalSurface, borderColor: palette.borderMedium }]}>
            <SearchIcon size={15} color={palette.textMuted} />
            <TextInput
              value={search}
              onChangeText={setSearch}
              placeholder="Filter by user, MPN, action, or detail..."
              placeholderTextColor={palette.textMuted}
              style={[styles.searchInput, { color: palette.textPrimary }]}
            />
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
            {ACTION_FILTERS.map((act) => (
              <TouchableOpacity
                key={act || 'ALL'}
                onPress={() => setActionFilter(act)}
                style={[
                  styles.chip,
                  { borderColor: palette.borderMedium, backgroundColor: palette.bgContainerHigh },
                  actionFilter === act && { backgroundColor: palette.primary, borderColor: palette.primary },
                ]}
              >
                <Text style={{ fontSize: 11.5, fontWeight: '600', color: actionFilter === act ? palette.onPrimary : palette.textSecondary }}>
                  {act || 'All'}
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </View>

        <FlatList
          data={filtered}
          keyExtractor={(item, idx) => `${item.id || idx}-${item.changedAt}`}
          contentContainerStyle={{ padding: 14, gap: 8, paddingBottom: 32 }}
          ListEmptyComponent={
            <Text style={{ color: palette.textMuted, textAlign: 'center', marginTop: 40 }}>
              No audit log entries match your filter.
            </Text>
          }
          renderItem={({ item }) => {
            const st = getBadgeStyle(item.actionType);
            return (
              <View style={[styles.logCard, { backgroundColor: palette.modalSurface, borderColor: palette.borderSubtle }]}>
                <View style={styles.logTop}>
                  <View style={[styles.actionBadge, { backgroundColor: st.bg, borderColor: st.border }]}>
                    <Text style={{ color: st.fg, fontFamily: MONO_FONT, fontSize: 10, fontWeight: '700' }}>
                      {item.actionType}
                    </Text>
                  </View>
                  <Text style={{ color: palette.textPrimary, fontWeight: '700', fontSize: 13, flex: 1 }} numberOfLines={1}>
                    {item.mpn || 'Batch / System'}
                  </Text>
                  <Text style={{ color: palette.textMuted, fontSize: 11 }}>{item.username}</Text>
                </View>
                <Text style={{ color: palette.textSecondary, fontSize: 12.5, lineHeight: 17 }}>{item.changeDetails}</Text>
                <Text style={{ color: palette.textMuted, fontFamily: MONO_FONT, fontVariant: ['tabular-nums'], fontSize: 10.5 }}>
                  {formatAuditDate(item.changedAt)}
                </Text>
              </View>
            );
          }}
        />
      </SafeAreaView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 14, borderBottomWidth: StyleSheet.hairlineWidth },
  title: { fontSize: 17, fontWeight: '700', letterSpacing: -0.2 },
  subtitle: { fontFamily: MONO_FONT, fontVariant: ['tabular-nums'], fontSize: 11.5, marginTop: 1 },
  iconBtn: { width: 32, height: 32, borderRadius: 16, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  toolbar: { padding: 14, gap: 8 },
  searchPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 13,
    height: 40,
  },
  searchInput: { flex: 1, fontSize: 13.5, paddingVertical: 0 },
  chip: { paddingHorizontal: 11, paddingVertical: 6, borderRadius: 999, borderWidth: 1 },
  logCard: { padding: 12, borderRadius: 12, borderWidth: 1, gap: 5 },
  logTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  actionBadge: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6, borderWidth: 1 },
});
