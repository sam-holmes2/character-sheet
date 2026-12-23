import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { App as NativeApp } from '@capacitor/app';
import { useSensitiveRedaction } from './ui/sensitiveMode';
import { usePendingOps } from './ui/usePendingOps';
import { LocalDeterministicTriageAdapter } from './adapters/ai';
import { clearDeliveredNotificationsForQuest, listenNotificationTaps } from './adapters/nativeNotify';
import { markTapped, SHEET_MESSAGE_EVENT } from './adapters/outreach';
import { openCheckInTab, reconcileAppNotifications, syncAllQuestReminders } from './adapters/notify';
import { getActiveActivityWindows, getWindowOccurrenceKey } from './domain/activityMenu';
import type { NotificationRoute } from './domain/notificationPlan';
import { isQuestDone } from './domain/questSchedule';
import { OPEN_WORKOUT_EVENT } from './domain/workout';
import { isNativeApp } from './platform';
import type { InboxEntry, SheetOperation } from './domain/types';
import { SheetProvider, useSheetStore } from './state/useSheetStore';
import { JournalChat } from './ui/chat/JournalChat';
import type { JournalCard } from './domain/journalModes';
import { DetailDrawer, type DetailSelection } from './ui/drawers/DetailDrawers';
import { AchievementsModal } from './ui/modals/AchievementsModal';
import { ActivityMenuModal } from './ui/modals/ActivityMenuModal';
import { DataModal, type TriageCadence } from './ui/modals/DataModal';
import { DomainViewModal, type DomainViewKind } from './ui/modals/DomainViewModal';
import { CheckInDrawer } from './ui/workbench/CheckInDrawer';
import { DailyWorkbench } from './ui/workbench/DailyWorkbench';
import { FloatingDock } from './ui/workbench/FloatingDock';
import { DueActions } from './ui/DueActions';
import { HudHeader } from './ui/workbench/HudHeader';
import { useIsPhone } from './ui/mobile/useIsPhone';
import { WelcomeTour } from './ui/welcome/WelcomeTour';

const MobileShell = lazy(() => import('./ui/mobile/MobileShell').then((m) => ({ default: m.MobileShell })));

function CharacterSheetShell() {
  const phone = useIsPhone();
  const { sheet, loading, todayIso, applyOperations, undo, syncNow, getLatestSheet, notify } = useSheetStore();
  const autoPoppedWindowsRef = useRef<Set<string>>(new Set());
  const lastTapMs = useRef(0);
  const [detail, setDetail] = useState<DetailSelection>(null);
  const [domainView, setDomainView] = useState<DomainViewKind>(null);
  const [achievementsOpen, setAchievementsOpen] = useState(false);
  const [checkInOpen, setCheckInOpen] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [chatSeedEntry, setChatSeedEntry] = useState<InboxEntry | null>(null);
  const [chatSeedText, setChatSeedText] = useState<string | null>(null);
  const [chatCard, setChatCard] = useState<JournalCard | null>(null);
  const [dataModalOpen, setDataModalOpen] = useState(false);
  const [triageCadence, setTriageCadence] = useState<TriageCadence>('manual');
  const [activityMenuOpen, setActivityMenuOpen] = useState(false);
  const [activityWindowId, setActivityWindowId] = useState<string | null>(null);
  const [activeActivityTitle, setActiveActivityTitle] = useState<string | null>(
    () => getActiveActivityWindows(sheet.activityMenus, new Date())[0]?.title ?? null,
  );

  const openChat = useCallback((
    entry: InboxEntry | null = null,
    text: string | null = null,
    card: JournalCard | null = null,
  ) => {
    setChatSeedEntry(entry);
    setChatSeedText(text);
    setChatCard(card);
    setChatOpen(true);
  }, []);

  const runAutoTriage = useCallback(async () => {
    const pending = sheet.inbox.filter((e) => e.status === 'pending');
    if (pending.length === 0) return;
    const ai = new LocalDeterministicTriageAdapter(() => todayIso);
    const ops: SheetOperation[] = [];

    for (const entry of pending) {
      const proposal = await ai.proposeSheetOperations(entry.text, sheet);
      if (proposal.operations.length > 0) {
        ops.push(...proposal.operations);
        ops.push({
          type: 'markInboxStatus',
          entryId: entry.id,
          status: 'triaged',
          resolutionNote: proposal.summary,
        });
      }
    }

    if (ops.length > 0) {
      applyOperations(ops, todayIso);
    }
  }, [sheet, todayIso, applyOperations]);

  useEffect(() => {
    document.documentElement.dataset.csBackdrop = sheet.headerConfig.backdropTheme ?? 'forest';
  }, [sheet.headerConfig.backdropTheme]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.key.toLowerCase() !== 'z') return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }
      e.preventDefault();
      undo();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [undo]);

  useEffect(() => {
    syncAllQuestReminders(sheet.quests);
  }, [sheet.quests]);

  useEffect(() => {
    if (loading || !isNativeApp()) return;
    void reconcileAppNotifications(sheet);
  }, [loading, sheet]);

  useEffect(() => {
    if (!isNativeApp()) return;
    let disposed = false;
    const pendingHandle = NativeApp.addListener('appStateChange', ({ isActive }) => {
      if (!isActive) return;
      void syncNow();
      void reconcileAppNotifications(getLatestSheet());
    });
    void pendingHandle.catch(() => undefined);
    return () => {
      disposed = true;
      void pendingHandle.then((h) => (disposed ? h.remove() : undefined)).catch(() => undefined);
    };
  }, [syncNow, getLatestSheet]);

  /** Opens the place a notification or home screen shortcut points to. */
  const openRoute = useCallback((route: NotificationRoute) => {
    if (route.kind !== 'activity-menu') {
      // They came for something else, so the mode picker must not cover it.
      lastTapMs.current = Date.now();
      setActivityMenuOpen(false);
    }
    if (route.kind === 'quest') {
      void (async () => {
        await syncNow();
        const latest = getLatestSheet();
        const quest = latest.quests.find((q) => q.id === route.questId);
        if (!quest || isQuestDone(quest, todayIso)) {
          await clearDeliveredNotificationsForQuest(route.questId, todayIso);
          notify(quest ? `"${quest.title}" is already done` : 'Quest already removed');
          return;
        }
        setDetail({ kind: 'quest', id: route.questId });
      })();
    } else if (route.kind === 'quests') {
      void syncNow();
      setDomainView('quests');
    } else if (route.kind === 'checkin') {
      if (phone) openCheckInTab();
      else setCheckInOpen(true);
    } else if (route.kind === 'activity-menu') {
      setActivityWindowId(route.windowId ?? null);
      setActivityMenuOpen(true);
    } else if (route.kind === 'workout') {
      window.dispatchEvent(new Event(OPEN_WORKOUT_EVENT));
    } else if (route.kind === 'sheet-message') {
      void markTapped().finally(() => {
        openChat();
        window.dispatchEvent(new Event(SHEET_MESSAGE_EVENT));
      });
    } else if (route.kind === 'chat') {
      openChat();
    }
  }, [phone, syncNow, getLatestSheet, todayIso, notify, openChat]);

  useEffect(() => {
    // Android holds a tap until someone listens, so wait until there is a sheet to open.
    if (loading || !isNativeApp()) return;
    return listenNotificationTaps(openRoute);
  }, [loading, openRoute]);

  useEffect(() => {
    if (triageCadence === 'manual') return;
    const ms = triageCadence === '15m' ? 15 * 60_000 : 60 * 60_000;
    const id = setInterval(() => {
      void runAutoTriage();
    }, ms);
    return () => clearInterval(id);
  }, [triageCadence, runAutoTriage]);

  useEffect(() => {
    if (loading) return;
    const checkActivityWindows = () => {
      const now = new Date();
      const activeWins = getActiveActivityWindows(sheet.activityMenus, now);
      setActiveActivityTitle(activeWins[0]?.title ?? null);

      const autoWin = activeWins.find((win) => {
        if (!win.autoPopup) return false;
        const sessionKey = getWindowOccurrenceKey(win, now);
        if (autoPoppedWindowsRef.current.has(sessionKey)) return false;
        try {
          return !window.localStorage.getItem(`cs-v2-activity-dismissed-${sessionKey}`);
        } catch {
          return false;
        }
      });

      if (autoWin && !activityMenuOpen && Date.now() - lastTapMs.current > 10 * 60_000) {
        autoPoppedWindowsRef.current.add(getWindowOccurrenceKey(autoWin, now));
        setActivityWindowId(autoWin.id);
        setActivityMenuOpen(true);
      }
    };

    checkActivityWindows();
    const id = setInterval(checkActivityWindows, 30_000);
    return () => clearInterval(id);
  }, [loading, sheet.activityMenus, activityMenuOpen]);

  const handleOpenActivityMenu = useCallback(() => {
    const firstActive = getActiveActivityWindows(sheet.activityMenus, new Date())[0];
    setActivityWindowId(firstActive?.id ?? null);
    setActivityMenuOpen(true);
  }, [sheet.activityMenus]);

  const handleCloseActivityMenu = useCallback(
    (dismissedWindowId?: string) => {
      const win = dismissedWindowId
        ? sheet.activityMenus.find((m) => m.id === dismissedWindowId)
        : undefined;
      if (win) {
        try {
          window.localStorage.setItem(
            `cs-v2-activity-dismissed-${getWindowOccurrenceKey(win, new Date())}`,
            '1',
          );
        } catch {
          // Ignore storage errors
        }
      }
      setActivityMenuOpen(false);
    },
    [sheet.activityMenus],
  );

  return (
    <main className={phone ? 'cs-app is-phone' : 'cs-app'}>
      {phone ? (
        <Suspense fallback={null}>
          <MobileShell
            onDiscussCard={(card) => openChat(null, null, card)}
            onSelect={setDetail}
            onOpenDomain={setDomainView}
            onOpenAchievements={() => setAchievementsOpen(true)}
            onOpenActivityMenu={handleOpenActivityMenu}
            onOpenSettings={() => setDataModalOpen(true)}
            onOpenChat={(text) => openChat(null, text ?? null)}
          />
        </Suspense>
      ) : (
        <>
          <HudHeader
            onOpenCheckIn={() => setCheckInOpen(true)}
            onOpenAchievements={() => setAchievementsOpen(true)}
            onOpenActivityMenu={handleOpenActivityMenu}
            onSelectEnemy={(id) => setDetail({ kind: 'enemy', id })}
            onOpenInventory={() => setDomainView('inventory')}
            onOpenAllies={() => setDomainView('allies')}
          />

          <DueActions onQuest={(id) => setDetail({ kind: 'quest', id })}>
            <button type="button" onClick={() => setCheckInOpen(true)}>Check-in due</button>
          </DueActions>
          <DailyWorkbench
            onOpenMainQuest={() => setDetail({ kind: 'main' })}
            onSelectSkill={(id) => setDetail({ kind: 'skill', id })}
            onSelectEnemy={(id) => setDetail({ kind: 'enemy', id })}
            onSelectQuest={(id) => setDetail({ kind: 'quest', id })}
            onOpenDomain={(domain) => setDomainView(domain)}
            onOpenActivityMenu={handleOpenActivityMenu}
            activeActivityTitle={activeActivityTitle}
            onChatFromEntry={(entry) => openChat(entry, null, null)}
            onChatFromText={(text) => openChat(null, text || null, null)}
            onDiscussCard={(card) => openChat(null, null, card)}
            onOpenAchievements={() => setAchievementsOpen(true)}
          />

          <FloatingDock
            onOpenChat={() => openChat(null, null, null)}
            onOpenCheckIn={() => setCheckInOpen(true)}
            onOpenSettings={() => setDataModalOpen(true)}
          />
        </>
      )}

      <DomainViewModal
        domain={domainView}
        onClose={() => setDomainView(null)}
        onSelectSkill={(id) => setDetail({ kind: 'skill', id })}
        onSelectEnemy={(id) => setDetail({ kind: 'enemy', id })}
        onSelectQuest={(id) => setDetail({ kind: 'quest', id })}
        onOpenDomain={(domain) => setDomainView(domain)}
      />

      <DetailDrawer
        selection={detail}
        onClose={() => setDetail(null)}
      />

      <AchievementsModal
        open={achievementsOpen}
        onClose={() => setAchievementsOpen(false)}
      />

      <CheckInDrawer
        open={checkInOpen}
        onClose={() => setCheckInOpen(false)}
      />

      <JournalChat
        open={chatOpen}
        card={chatCard}
        seedEntry={chatSeedEntry}
        seedText={chatSeedText}
        onOpenSettings={() => setDataModalOpen(true)}
        onClose={() => setChatOpen(false)}
      />

      <DataModal
        open={dataModalOpen}
        triageCadence={triageCadence}
        onChangeTriageCadence={setTriageCadence}
        onClose={() => setDataModalOpen(false)}
      />

      <ActivityMenuModal
        open={activityMenuOpen}
        initialWindowId={activityWindowId}
        onClose={handleCloseActivityMenu}
      />
      <WelcomeTour onOpenSettings={() => setDataModalOpen(true)} />
    </main>
  );
}

function BackgroundEffects() {
  useSensitiveRedaction();
  usePendingOps();
  return null;
}

export default function App() {
  return (
    <SheetProvider>
      <BackgroundEffects />
      <CharacterSheetShell />
    </SheetProvider>
  );
}
