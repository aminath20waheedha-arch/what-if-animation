import React, { useMemo, useState } from 'react';
import { Alert, FlatList, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon, IconName } from './icons';
import { ProjectMeta, formatModified, recent } from './projects';
import { useSession } from './session';
import { TEMPLATES } from './templates';
import { T, TOUCH } from './theme';
import { Thumbnail } from './Thumbnail';
import { makeThumb } from './thumbs';
import { crumb } from './breadcrumbs';
import { useStudio } from './store';

type Section = 'home' | 'experiences' | 'templates' | 'archive';

const NAV: { key: Section; label: string; icon: IconName }[] = [
  { key: 'home', label: 'Home', icon: 'home' },
  { key: 'experiences', label: 'Experiences', icon: 'experiences' },
  { key: 'templates', label: 'Templates', icon: 'templates' },
  { key: 'archive', label: 'Archive', icon: 'archive' },
];

const CARD_W = 160;
const THUMB_H = 120;

function Badge({ text }: { text: string }) {
  return <View style={s.badge}><Text style={s.badgeText}>{text}</Text></View>;
}

function ProjectCard({ p, onMenu }: { p: ProjectMeta; onMenu: (p: ProjectMeta) => void }) {
  const open = useSession((st) => st.open);
  return (
    <Pressable style={({ pressed }) => [s.card, pressed && { opacity: 0.8 }]} onPress={() => open(p.id)} onLongPress={() => onMenu(p)} accessibilityRole="button" accessibilityLabel={`Open ${p.name}`}>
      <View style={s.thumb}><Thumbnail thumb={p.thumb} width={CARD_W - 12} height={THUMB_H} /></View>
      <View style={s.cardBody}>
        <View style={{ flex: 1 }}>
          <Badge text="Private" />
          <Text style={s.cardTitle} numberOfLines={2}>{p.name}</Text>
          <Text style={s.cardMeta} numberOfLines={1}>{formatModified(p.modified)}</Text>
          <Text style={s.cardMeta} numberOfLines={1}>{p.partCount} parts</Text>
        </View>
        <Pressable style={s.kebab} onPress={() => onMenu(p)} accessibilityLabel={`More options for ${p.name}`} hitSlop={6}>
          <Icon name="more" size={18} color={T.text} />
        </Pressable>
      </View>
    </Pressable>
  );
}

function TemplateCard({ k, name }: { k: string; name: string }) {
  const create = useSession((st) => st.createFromTemplate);
  const thumb = useMemo(() => makeThumb(TEMPLATES.find((t) => t.key === k)!.build()), [k]);
  return (
    <Pressable style={({ pressed }) => [s.card, pressed && { opacity: 0.8 }]} onPress={() => create(k)} accessibilityRole="button" accessibilityLabel={`New from ${name} template`}>
      <View style={s.thumb}><Thumbnail thumb={thumb} width={CARD_W - 12} height={THUMB_H} /></View>
      <Text style={[s.cardTitle, { paddingHorizontal: 8, paddingVertical: 10 }]}>{name}</Text>
    </Pressable>
  );
}

function SectionHeader({ title, sub, onSeeAll }: { title: string; sub?: string; onSeeAll?: () => void }) {
  return (
    <View style={s.sectionHead}>
      <View style={{ flex: 1 }}>
        <Text style={s.h1}>{title}</Text>
        {sub ? <Text style={s.sub}>{sub}</Text> : null}
      </View>
      {onSeeAll && <Pressable style={s.seeAll} onPress={onSeeAll}><Text style={s.seeAllText}>See All</Text></Pressable>}
    </View>
  );
}

export function StartPage() {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const wide = width >= 640;
  const [section, setSection] = useState<Section>('home');
  const [menuFor, setMenuFor] = useState<ProjectMeta | null>(null);
  const [renaming, setRenaming] = useState<ProjectMeta | null>(null);
  const [newName, setNewName] = useState('');
  const index = useSession((st) => st.index);
  const loaded = useSession((st) => st.loaded);
  const { createFromTemplate, rename, duplicate, setArchived, remove, open } = useSession.getState();
  const active = recent(index, false);
  const archived = recent(index, true);
  const safeMode = useStudio((st) => st.safeMode);
  const lastCrash = useStudio((st) => st.lastCrash);
  React.useEffect(() => { crumb('home'); }, []);
  const cols = Math.max(2, Math.floor((width - (wide ? 200 : 0) - insets.left - insets.right - 24) / (CARD_W + 12)));

  const grid = (items: ProjectMeta[], empty: string) =>
    items.length ? (
      <FlatList
        key={cols}
        data={items}
        numColumns={cols}
        scrollEnabled={false}
        keyExtractor={(p) => p.id}
        renderItem={({ item }) => <ProjectCard p={item} onMenu={setMenuFor} />}
      />
    ) : <Text style={s.empty}>{empty}</Text>;

  const body = (
    <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 24 }}>
      {lastCrash && (
        <View style={s.crash}>
          <Text style={s.crashTitle}>BlockStudio closed unexpectedly last time</Text>
          <Text style={s.crashSub}>Last steps before it closed (please screenshot this and send it):</Text>
          <Text style={s.crashLog} selectable>{lastCrash.slice(-8).join('\n')}</Text>
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
            {!safeMode && <Pressable style={[s.btn, { backgroundColor: T.accent }]} onPress={() => useStudio.getState().setSafeMode(true)}><Text style={s.btnText}>Turn on safe mode</Text></Pressable>}
            <Pressable style={s.btn} onPress={() => useStudio.getState().dismissCrash()}><Text style={s.btnText}>Dismiss</Text></Pressable>
          </View>
        </View>
      )}
      <Pressable style={s.safeRow} onPress={() => useStudio.getState().setSafeMode(!safeMode)} accessibilityRole="switch" accessibilityState={{ checked: safeMode }}>
        <View style={[s.safeBox, safeMode && { backgroundColor: T.accent, borderColor: T.accent }]}>{safeMode ? <Text style={s.safeMark}>✓</Text> : null}</View>
        <Text style={s.safeText}>Safe mode: open experiences without the 3D view</Text>
      </Pressable>
      {section === 'home' && (
        <>
          <SectionHeader title="My Recent Experiences" onSeeAll={active.length ? () => setSection('experiences') : undefined} />
          {active.length ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              {active.slice(0, 12).map((p) => <ProjectCard key={p.id} p={p} onMenu={setMenuFor} />)}
            </ScrollView>
          ) : (
            <Text style={s.empty}>{loaded ? 'No experiences yet. Pick a template below or tap New File.' : 'Loading...'}</Text>
          )}
          <SectionHeader title="Open a Template" sub="Start from a ready-made world, or from scratch." onSeeAll={() => setSection('templates')} />
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            {TEMPLATES.map((t) => <TemplateCard key={t.key} k={t.key} name={t.name} />)}
          </ScrollView>
        </>
      )}
      {section === 'experiences' && (<><SectionHeader title="Experiences" />{grid(active, 'No experiences yet.')}</>)}
      {section === 'templates' && (
        <>
          <SectionHeader title="Templates" />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>{TEMPLATES.map((t) => <TemplateCard key={t.key} k={t.key} name={t.name} />)}</View>
        </>
      )}
      {section === 'archive' && (<><SectionHeader title="Archive" sub="Archived experiences are hidden from Home. Open the menu to restore." />{grid(archived, 'Nothing archived.')}</>)}
    </ScrollView>
  );

  const navItems = NAV.map((n) => (
    <Pressable key={n.key} onPress={() => setSection(n.key)} style={[wide ? s.navItem : s.navTab, section === n.key && s.navOn]} accessibilityRole="tab" accessibilityState={{ selected: section === n.key }}>
      <Icon name={n.icon} size={18} color={T.text} />
      <Text style={s.navText}>{n.label}</Text>
    </Pressable>
  ));
  const newFile = (
    <Pressable style={s.newFile} onPress={() => createFromTemplate('baseplate')} accessibilityRole="button" accessibilityLabel="New File">
      <View style={s.newFileIcon}><Icon name="plus" size={16} color="#fff" /></View>
      <Text style={s.newFileText}>New File</Text>
    </Pressable>
  );

  return (
    <View style={[s.root, { paddingTop: insets.top }]}>
      <View style={[s.topBar, { paddingLeft: insets.left + 12, paddingRight: insets.right + 12 }]}>
        <Text style={s.topBrand}>BlockStudio</Text>
      </View>
      {wide ? (
        <View style={{ flex: 1, flexDirection: 'row', paddingLeft: insets.left, paddingRight: insets.right }}>
          <View style={s.sidebar}>{newFile}<View style={{ height: 16 }} />{navItems}</View>
          <View style={{ flex: 1 }}>{body}</View>
        </View>
      ) : (
        <View style={{ flex: 1 }}>
          <View style={[s.mobileNav, { paddingLeft: insets.left + 8, paddingRight: insets.right + 8 }]}>
            {newFile}
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>{navItems}</ScrollView>
          </View>
          {body}
        </View>
      )}

      {/* ⋮ menu */}
      <Modal visible={!!menuFor} transparent animationType="fade" onRequestClose={() => setMenuFor(null)} supportedOrientations={['portrait', 'landscape']}>
        <Pressable style={s.backdrop} onPress={() => setMenuFor(null)}>
          <View style={s.menu}>
            <Text style={s.menuTitle} numberOfLines={1}>{menuFor?.name}</Text>
            {[
              { label: 'Open', run: (p: ProjectMeta) => open(p.id) },
              { label: 'Rename', run: (p: ProjectMeta) => { setNewName(p.name); setRenaming(p); } },
              { label: 'Duplicate', run: (p: ProjectMeta) => duplicate(p.id) },
              { label: menuFor?.archived ? 'Restore' : 'Archive', run: (p: ProjectMeta) => setArchived(p.id, !p.archived) },
              {
                label: 'Delete', danger: true,
                run: (p: ProjectMeta) => Alert.alert('Delete experience?', `"${p.name}" will be removed from this phone. This can't be undone.`, [
                  { text: 'Cancel', style: 'cancel' },
                  { text: 'Delete', style: 'destructive', onPress: () => remove(p.id) },
                ]),
              },
            ].map((it) => (
              <Pressable key={it.label} style={({ pressed }) => [s.menuItem, pressed && { backgroundColor: T.tabOn }]} onPress={() => { const p = menuFor!; setMenuFor(null); it.run(p); }}>
                <Text style={[s.menuText, (it as any).danger && { color: T.danger }]}>{it.label}</Text>
              </Pressable>
            ))}
          </View>
        </Pressable>
      </Modal>

      {/* rename */}
      <Modal visible={!!renaming} transparent animationType="fade" onRequestClose={() => setRenaming(null)} supportedOrientations={['portrait', 'landscape']}>
        <View style={s.backdrop}>
          <View style={s.menu}>
            <Text style={s.menuTitle}>Rename experience</Text>
            <TextInput style={s.input} value={newName} onChangeText={setNewName} autoFocus selectTextOnFocus maxLength={60} returnKeyType="done"
              onSubmitEditing={() => { if (renaming) rename(renaming.id, newName); setRenaming(null); }} />
            <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 12 }}>
              <Pressable style={s.btn} onPress={() => setRenaming(null)}><Text style={s.btnText}>Cancel</Text></Pressable>
              <Pressable style={[s.btn, { backgroundColor: T.accent }]} onPress={() => { if (renaming) rename(renaming.id, newName); setRenaming(null); }}><Text style={s.btnText}>Save</Text></Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: T.bg },
  topBar: { height: 32, backgroundColor: T.bar, flexDirection: 'row', alignItems: 'center', borderBottomWidth: 1, borderBottomColor: T.border },
  topBrand: { color: T.dim, fontSize: 12, fontWeight: '700', letterSpacing: 0.5 },
  sidebar: { width: 200, backgroundColor: T.bg, borderRightWidth: 1, borderRightColor: T.divider, paddingHorizontal: 10, paddingTop: 16 },
  newFile: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: TOUCH, paddingHorizontal: 8 },
  newFileIcon: { width: 24, height: 24, borderRadius: 4, backgroundColor: T.accent, alignItems: 'center', justifyContent: 'center' },
  newFileText: { color: T.text, fontWeight: '700', fontSize: 14 },
  navItem: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: TOUCH, paddingHorizontal: 10, borderRadius: 6, marginBottom: 2 },
  navTab: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: TOUCH, paddingHorizontal: 12, borderRadius: 6, marginRight: 4 },
  navOn: { backgroundColor: T.tabOn },
  navText: { color: T.text, fontSize: 14, fontWeight: '600' },
  mobileNav: { flexDirection: 'row', alignItems: 'center', borderBottomWidth: 1, borderBottomColor: T.divider, paddingVertical: 4, gap: 4 },
  sectionHead: { flexDirection: 'row', alignItems: 'center', marginTop: 12, marginBottom: 10 },
  h1: { color: T.text, fontSize: 22, fontWeight: '800' },
  sub: { color: T.dim, fontSize: 13, marginTop: 4 },
  seeAll: { minHeight: 36, paddingHorizontal: 14, borderRadius: 6, borderWidth: 1, borderColor: T.divider, justifyContent: 'center', backgroundColor: T.card },
  seeAllText: { color: T.text, fontWeight: '700', fontSize: 13 },
  card: { width: CARD_W, backgroundColor: T.card, borderRadius: 6, padding: 6, marginRight: 12, marginBottom: 12 },
  thumb: { width: CARD_W - 12, height: THUMB_H, borderRadius: 4, overflow: 'hidden', backgroundColor: '#3a3a3a' },
  cardBody: { flexDirection: 'row', paddingTop: 8, paddingHorizontal: 2 },
  badge: { alignSelf: 'flex-start', backgroundColor: '#0e0e0e', borderRadius: 4, paddingHorizontal: 6, paddingVertical: 2, marginBottom: 6 },
  badgeText: { color: '#fff', fontSize: 10, fontWeight: '700' },
  cardTitle: { color: T.text, fontSize: 13, fontWeight: '700' },
  cardMeta: { color: T.dim, fontSize: 10, marginTop: 3 },
  kebab: { width: TOUCH, height: TOUCH, alignItems: 'center', justifyContent: 'flex-start', paddingTop: 4, marginRight: -10 },
  empty: { color: T.dim, marginVertical: 12 },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', alignItems: 'center', justifyContent: 'center', padding: 24 },
  menu: { width: 280, maxWidth: '100%', backgroundColor: T.panel, borderRadius: 8, paddingVertical: 8, paddingHorizontal: 8, borderWidth: 1, borderColor: T.divider },
  menuTitle: { color: T.dim, fontSize: 12, fontWeight: '700', paddingHorizontal: 8, paddingVertical: 8 },
  menuItem: { minHeight: TOUCH, justifyContent: 'center', paddingHorizontal: 12, borderRadius: 6 },
  menuText: { color: T.text, fontSize: 15 },
  input: { minHeight: TOUCH, backgroundColor: T.panelAlt, color: T.text, borderRadius: 6, paddingHorizontal: 10, borderWidth: 1, borderColor: T.divider, marginHorizontal: 8 },
  btn: { minHeight: TOUCH, minWidth: 80, paddingHorizontal: 14, borderRadius: 6, backgroundColor: T.tabOn, alignItems: 'center', justifyContent: 'center' },
  btnText: { color: '#fff', fontWeight: '700' },
  crash: { backgroundColor: '#3a1f1f', borderColor: '#7a3434', borderWidth: 1, borderRadius: 8, padding: 12, marginBottom: 12 },
  crashTitle: { color: '#ffb3b3', fontWeight: '800', fontSize: 14 },
  crashSub: { color: '#e6c9c9', fontSize: 12, marginTop: 4 },
  crashLog: { color: '#fff', fontFamily: 'monospace', fontSize: 11, marginTop: 6 },
  safeRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 36, marginBottom: 4 },
  safeBox: { width: 20, height: 20, borderRadius: 4, borderWidth: 1.5, borderColor: T.dim, alignItems: 'center', justifyContent: 'center' },
  safeMark: { color: '#fff', fontWeight: '900', fontSize: 12 },
  safeText: { color: T.dim, fontSize: 13 },
});
