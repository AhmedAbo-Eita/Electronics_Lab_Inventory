import React, { useMemo, useState } from 'react';
import {
  FlatList,
  Modal,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AstraPalette, MONO_FONT } from '../theme/astraTheme';
import { SavedBomProject } from '../types/models';
import { formatAuditDate } from '../utils/componentHelpers';
import { CloseIcon, RefreshIcon, SearchIcon, TrashIcon } from './AstraIcons';

interface SavedBomsModalProps {
  visible: boolean;
  palette: AstraPalette;
  projects: SavedBomProject[];
  canModify: boolean;
  onRefresh: () => void;
  onLoadProject: (project: SavedBomProject) => void;
  onDeleteProject: (project: SavedBomProject) => void;
  onClose: () => void;
}

export const SavedBomsModal: React.FC<SavedBomsModalProps> = ({
  visible,
  palette,
  projects,
  canModify,
  onRefresh,
  onLoadProject,
  onDeleteProject,
  onClose,
}) => {
  const [search, setSearch] = useState('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        (p.createdBy || '').toLowerCase().includes(q)
    );
  }, [projects, search]);

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <SafeAreaView style={[styles.root, { backgroundColor: palette.bgSurface }]}>
        <View style={[styles.header, { borderBottomColor: palette.borderSubtle }]}>
          <View>
            <Text style={[styles.title, { color: palette.textPrimary }]}>Saved BOM Projects</Text>
            <Text style={[styles.subtitle, { color: palette.textSecondary }]}>
              Stored in local SQLite & synced with MySQL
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

        <View style={{ padding: 14 }}>
          <View style={[styles.searchPill, { backgroundColor: palette.modalSurface, borderColor: palette.borderMedium }]}>
            <SearchIcon size={15} color={palette.textMuted} />
            <TextInput
              value={search}
              onChangeText={setSearch}
              placeholder="Search saved BOM projects..."
              placeholderTextColor={palette.textMuted}
              style={[styles.searchInput, { color: palette.textPrimary }]}
            />
          </View>
        </View>

        <FlatList
          data={filtered}
          keyExtractor={(item) => `${item.id || item.name}`}
          contentContainerStyle={{ paddingHorizontal: 14, gap: 10, paddingBottom: 34 }}
          ListEmptyComponent={
            <View style={{ padding: 36, alignItems: 'center' }}>
              <Text style={{ color: palette.textPrimary, fontWeight: '700', fontSize: 15 }}>No Saved BOM Projects</Text>
              <Text style={{ color: palette.textSecondary, fontSize: 12.5, textAlign: 'center', marginTop: 6 }}>
                Import a BOM spreadsheet and tap Save, or sync from your Desktop / MySQL database.
              </Text>
            </View>
          }
          renderItem={({ item }) => (
            <View style={[styles.card, { backgroundColor: palette.modalSurface, borderColor: palette.borderSubtle }]}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <Text style={{ color: palette.textPrimary, fontWeight: '700', fontSize: 15, flex: 1 }} numberOfLines={1}>
                  {item.name}
                </Text>
                <Text style={{ color: palette.textSecondary, fontFamily: MONO_FONT, fontVariant: ['tabular-nums'], fontSize: 11.5, fontWeight: '600' }}>
                  {item.itemsCount || item.items?.length || 0} parts · {item.boardsCount}x
                </Text>
              </View>
              <Text style={{ color: palette.textMuted, fontSize: 11.5 }}>
                By {item.createdBy || 'Admin'} · Updated {formatAuditDate(item.updatedAt)}
              </Text>
              <View style={{ flexDirection: 'row', gap: 8, marginTop: 6 }}>
                <TouchableOpacity
                  onPress={() => onLoadProject(item)}
                  style={[styles.loadBtn, { backgroundColor: palette.primary }]}
                >
                  <Text style={{ color: palette.onPrimary, fontWeight: '700', fontSize: 12.5 }}>Load into Analyzer</Text>
                </TouchableOpacity>
                {canModify && (
                  <TouchableOpacity
                    onPress={() => onDeleteProject(item)}
                    style={[styles.delBtn, { backgroundColor: palette.errBg, borderColor: palette.errBorder }]}
                  >
                    <TrashIcon size={14} color={palette.errText} />
                  </TouchableOpacity>
                )}
              </View>
            </View>
          )}
        />
      </SafeAreaView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 14, borderBottomWidth: StyleSheet.hairlineWidth },
  title: { fontSize: 17, fontWeight: '700', letterSpacing: -0.2 },
  subtitle: { fontSize: 11.5, marginTop: 1 },
  iconBtn: { width: 32, height: 32, borderRadius: 16, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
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
  card: { padding: 14, borderRadius: 12, borderWidth: 1, gap: 6 },
  loadBtn: { flex: 1, paddingVertical: 10, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  delBtn: { width: 40, borderRadius: 10, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
});
