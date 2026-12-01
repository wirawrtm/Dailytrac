import React, { useState, useEffect, useMemo, useRef } from 'react';
import { 
  TaskEvent, 
  FilterState, 
  ViewMode, 
  UserProfile,
  DepartmentItem,
  WorkOutline,
  EventColorTheme,
  RecurringTaskTemplate
} from './types';
import { 
  INITIAL_FILTERS, 
  CURRENT_USER,
  DEFAULT_DEPARTMENTS,
  getEventOutline,
  getInitialEvents
} from './data/initialData';
import { NavigationRail } from './components/NavigationRail';
import { TopHeader, MobileTopBar } from './components/TopHeader';
import { Sidebar } from './components/Sidebar';
import { WeeklyScheduleView } from './components/WeeklyScheduleView';
import { DailyScheduleView } from './components/DailyScheduleView';
import { MonthlyScheduleView } from './components/MonthlyScheduleView';
import { TaskBoardView } from './components/TaskBoardView';
import { SettingsView } from './components/SettingsView';
import { DatabaseView } from './components/DatabaseView';
import { RecurringTasksView } from './components/RecurringTasksView';
import { EventModal } from './components/EventModal';
import { EventDetailDrawer } from './components/EventDetailDrawer';
import { NotificationModal } from './components/NotificationModal';
import { SettingsModal } from './components/SettingsModal';
import { formatDateToISO, parseISODate } from './utils/dateUtils';
import {
  subscribeWorkspaceProfile,
  subscribeTasks,
  subscribeDepartments,
  subscribeRecurringTasks,
  updateWorkspaceProfileInFirestore,
  saveTaskToFirestore,
  updateTaskStatusInFirestore,
  updateTaskSubtasksInFirestore,
  deleteTaskFromFirestore,
  saveDepartmentToFirestore,
  updateDepartmentAndTasksInFirestore,
  deleteDepartmentAndTasksFromFirestore,
  saveRecurringTaskToFirestore,
  toggleRecurringTaskActiveInFirestore,
  deleteRecurringTaskFromFirestore,
  syncRecurringTasksForMonthInFirestore,
  buildRecurringDeterministicTaskId,
  expandRecurringTasksForMonths,
  collapseRecurringTasksForBoard,
  resetWorkspaceDataInFirestore,
  sanitizeFirestoreId,
  deduplicateTasks,
} from './services/firebaseDbService';
import { isTransientOfflineError } from './firebase';

const STORAGE_KEY_FILTERS = 'tasklio_filters_firebase';

export default function App() {
  // Purge legacy spreadsheet/appscript localStorage keys on mount
  useEffect(() => {
    try {
      Object.keys(localStorage).forEach((key) => {
        if (
          key.startsWith('tasklio_') &&
          key !== STORAGE_KEY_FILTERS &&
          key !== 'tasklio_workspace_email'
        ) {
          localStorage.removeItem(key);
        }
      });
    } catch (e) {
      console.error(e);
    }
  }, []);

  const [firestoreError, setFirestoreError] = useState<Error | null>(null);
  if (firestoreError) {
    throw firestoreError;
  }

  // Initial State: populated from permanent Firestore real-time listeners
  const [events, setEvents] = useState<TaskEvent[]>([]);
  const [isLoadingData, setIsLoadingData] = useState<boolean>(true);
  const [departments, setDepartments] = useState<DepartmentItem[]>(DEFAULT_DEPARTMENTS);
  const [recurringTasks, setRecurringTasks] = useState<RecurringTaskTemplate[]>([]);
  const [isRecurringLoaded, setIsRecurringLoaded] = useState<boolean>(false);
  const [dismissedRecurringTaskIds, setDismissedRecurringTaskIds] = useState<string[]>([]);
  const syncedRecurringKeysRef = useRef<Set<string>>(new Set());

  const [filters, setFilters] = useState<FilterState>(INITIAL_FILTERS);

  const [user, setUser] = useState<UserProfile>(CURRENT_USER);

  const [selectedDate, setSelectedDate] = useState<Date>(() => new Date());
  const [viewMode, setViewMode] = useState<ViewMode>('daily');
  const [searchQuery] = useState<string>('');
  const [outlineFilter, setOutlineFilter] = useState<'all' | 'Work' | 'Improvement' | 'Buy'>('all');

  const [isSidebarOpen, setIsSidebarOpen] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      return window.innerWidth >= 768;
    }
    return true;
  });
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Modals & Drawers state
  const [isEventModalOpen, setIsEventModalOpen] = useState(false);
  const [eventToEdit, setEventToEdit] = useState<Partial<TaskEvent> | undefined>(undefined);
  const [selectedEventDetails, setSelectedEventDetails] = useState<TaskEvent | null>(null);
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isProfileMenuOpen, setIsProfileMenuOpen] = useState(false);

  // Toast banner for actions
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage((curr) => (curr === msg ? null : curr));
    }, 3000);
  };

  // Initialize permanent Firestore workspace + real-time subscriptions on mount
  useEffect(() => {
    let cancelled = false;
    let unsubWorkspace: (() => void) | undefined;
    let unsubTasks: (() => void) | undefined;
    let unsubDepts: (() => void) | undefined;
    let unsubRecurring: (() => void) | undefined;

    let savedLocalEmail = CURRENT_USER.email;
    try {
      const storedEmail = localStorage.getItem('tasklio_workspace_email');
      if (storedEmail) savedLocalEmail = storedEmail;
    } catch {
      // ignore
    }

    const fallbackProfile: UserProfile = {
      ...CURRENT_USER,
      email: savedLocalEmail,
    };
    setUser(fallbackProfile);

    const handleListenerError = (err: Error) => {
      if (cancelled) return;
      setIsLoadingData(false);
      if (isTransientOfflineError(err)) {
        showToast('Koneksi Firebase sedang offline, menunggu sambungan pulih...');
      } else {
        setFirestoreError(err);
      }
    };

    // Attach real-time listeners immediately so onSnapshot handles connection/reconnection cleanly
    try {
      unsubWorkspace = subscribeWorkspaceProfile(
        fallbackProfile,
        (profile) => {
          if (!cancelled) {
            setUser((prev) => ({
              ...profile,
              email: prev.email || savedLocalEmail,
            }));
          }
        },
        handleListenerError
      );
      unsubTasks = subscribeTasks(
        (liveTasks) => {
          if (!cancelled) {
            setEvents(liveTasks);
            setIsLoadingData(false);
          }
        },
        handleListenerError
      );
      unsubDepts = subscribeDepartments(
        (liveDepts) => {
          if (!cancelled && liveDepts.length > 0) setDepartments(liveDepts);
        },
        handleListenerError
      );
      unsubRecurring = subscribeRecurringTasks(
        (liveRecurring) => {
          if (!cancelled) {
            setRecurringTasks(liveRecurring);
            setIsRecurringLoaded(true);
          }
        },
        handleListenerError
      );
    } catch (err: any) {
      handleListenerError(err instanceof Error ? err : new Error(String(err)));
    }

    const offlineFallbackTimer = window.setTimeout(() => {
      if (!cancelled) {
        setIsLoadingData((stillLoading) => {
          if (stillLoading) {
            showToast('Menghubungkan ke Firebase... Pastikan koneksi internet aktif.');
          }
          return false;
        });
      }
    }, 11000);

    return () => {
      cancelled = true;
      window.clearTimeout(offlineFallbackTimer);
      unsubWorkspace?.();
      unsubTasks?.();
      unsubDepts?.();
      unsubRecurring?.();
    };
  }, []);

  // Auto-generate active monthly recurring tasks for the current month when not yet created
  useEffect(() => {
    if (isLoadingData || !isRecurringLoaded || recurringTasks.length === 0) return;

    const currentYearMonth = formatDateToISO(new Date()).slice(0, 7);
    const pendingTemplates = recurringTasks.filter((tmpl) => {
      if (!tmpl.isActive) return false;
      const syncKey = `${currentYearMonth}:${tmpl.id}`;
      if (syncedRecurringKeysRef.current.has(syncKey)) return false;
      if (tmpl.lastGeneratedMonth === currentYearMonth) return false;
      const expectedTaskId = buildRecurringDeterministicTaskId(tmpl.id, currentYearMonth);
      return !events.some((e) => e.id === expectedTaskId);
    });

    if (pendingTemplates.length === 0) return;

    pendingTemplates.forEach((t) => {
      syncedRecurringKeysRef.current.add(`${currentYearMonth}:${t.id}`);
    });

    syncRecurringTasksForMonthInFirestore(
      pendingTemplates,
      events,
      departments,
      currentYearMonth
    )
      .then((created) => {
        if (created.length > 0) {
          showToast(
            `${created.length} task rutin bulanan otomatis dijadwalkan untuk bulan ini.`
          );
        }
      })
      .catch((err) => {
        setFirestoreError(err instanceof Error ? err : new Error(String(err)));
      });
  }, [isLoadingData, isRecurringLoaded, recurringTasks, events, departments]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_FILTERS, JSON.stringify(filters));
    } catch (e) {
      console.error('Failed to save filters to localStorage', e);
    }
  }, [filters]);

  // Expand active recurring tasks across viewed month (plus adjacent & current months) so they always appear in the main calendar
  const calendarEvents = useMemo(() => {
    const baseYear = selectedDate.getFullYear();
    const baseMonth = selectedDate.getMonth();
    const prevMonthDate = new Date(baseYear, baseMonth - 1, 1);
    const nextMonthDate = new Date(baseYear, baseMonth + 1, 1);
    const visibleMonths = [
      formatDateToISO(prevMonthDate).slice(0, 7),
      formatDateToISO(selectedDate).slice(0, 7),
      formatDateToISO(nextMonthDate).slice(0, 7),
      formatDateToISO(new Date()).slice(0, 7),
    ];
    const dismissedSet = new Set(dismissedRecurringTaskIds);
    return expandRecurringTasksForMonths(
      recurringTasks,
      events,
      visibleMonths,
      dismissedSet
    );
  }, [recurringTasks, events, selectedDate, dismissedRecurringTaskIds]);

  const boardEvents = useMemo(() => {
    const currentYearMonth = formatDateToISO(new Date()).slice(0, 7);
    const dismissedSet = new Set(dismissedRecurringTaskIds);
    return collapseRecurringTasksForBoard(
      recurringTasks,
      events,
      currentYearMonth,
      dismissedSet
    );
  }, [recurringTasks, events, dismissedRecurringTaskIds]);

  const applyEventFilters = (sourceEvents: TaskEvent[]) => {
    return sourceEvents.filter((ev) => {
      // 1. Search Query filter
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchesTitle = ev.title.toLowerCase().includes(q);
        const matchesDept = ev.department?.toLowerCase().includes(q);
        const matchesSubtitle = ev.subtitle?.toLowerCase().includes(q);
        const matchesDesc = ev.description?.toLowerCase().includes(q);
        const matchesAttendee = ev.attendees?.some((a) => a.name.toLowerCase().includes(q));
        if (!matchesTitle && !matchesDept && !matchesSubtitle && !matchesDesc && !matchesAttendee) {
          return false;
        }
      }

      // 2. Main Outline filter ('Work' | 'Improvement' | 'Buy') from TopHeader dropdown
      if (outlineFilter !== 'all') {
        const evOutline = getEventOutline(ev, departments);
        if (evOutline !== outlineFilter) {
          return false;
        }
      }

      // 3. Department Checkbox filter (if any active)
      const activeKeys = Object.keys(filters).filter((k) => filters[k]);
      if (activeKeys.length > 0) {
        const evOutline = getEventOutline(ev, departments);
        const evDept = (ev.department || ev.subtitle || 'Engineering').toLowerCase();

        const matchesOutline = activeKeys.some(
          (k) => k === evOutline
        );
        const matchesDept = activeKeys.some(
          (k) => k.toLowerCase() === evDept
        );

        if (!matchesOutline && !matchesDept) {
          return false;
        }
      }

      return true;
    });
  };

  // Filtered events based on Top Header Outline Dropdown, Department checkboxes & search query
  const filteredCalendarEvents = useMemo(
    () => applyEventFilters(calendarEvents),
    [calendarEvents, filters, searchQuery, departments, outlineFilter]
  );

  const filteredBoardEvents = useMemo(
    () => applyEventFilters(boardEvents),
    [boardEvents, filters, searchQuery, departments, outlineFilter]
  );

  // Handlers
  const handleToggleFilter = (key: string) => {
    setFilters((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleResetFilters = () => {
    const resetState: FilterState = {
      Work: false,
      Improvement: false,
      Buy: false,
    };
    departments.forEach((d) => {
      resetState[d.name] = false;
    });
    setFilters(resetState);
  };

  const handleAddDepartment = (newDept: DepartmentItem) => {
    const safeDept: DepartmentItem = {
      ...newDept,
      id: sanitizeFirestoreId(newDept.id || newDept.name, 'dept'),
    };
    setDepartments((prev) => [...prev, safeDept]);
    setFilters((prev) => ({ ...prev, [safeDept.name]: false }));

    saveDepartmentToFirestore(safeDept).catch((err) => {
      setFirestoreError(err instanceof Error ? err : new Error(String(err)));
    });
    showToast(`Departemen "${safeDept.name}" berhasil disimpan ke Firebase Firestore!`);
  };

  const handleUpdateDepartment = (
    deptId: string,
    updates: {
      name: string;
      outline: WorkOutline;
      colorTheme: EventColorTheme;
      dotColor: string;
    }
  ) => {
    const targetDept = departments.find((d) => d.id === deptId || d.name === deptId);
    if (!targetDept) return;

    const oldName = targetDept.name;
    const updatedDept: DepartmentItem = {
      ...targetDept,
      name: updates.name.trim() || targetDept.name,
      outline: updates.outline,
      colorTheme: updates.colorTheme,
      dotColor: updates.dotColor,
    };

    const normalizedOldName = oldName.toLowerCase().trim();
    const relatedTasks = events.filter(
      (e) => (e.department || e.subtitle || '').toLowerCase().trim() === normalizedOldName
    );

    setDepartments((prev) =>
      prev.map((d) => (d.id === targetDept.id ? updatedDept : d))
    );

    if (oldName !== updatedDept.name) {
      setFilters((prev) => {
        const next = { ...prev };
        const wasChecked = Boolean(next[oldName]);
        delete next[oldName];
        next[updatedDept.name] = wasChecked;
        return next;
      });
    }

    setEvents((prev) =>
      prev.map((e) => {
        if ((e.department || e.subtitle || '').toLowerCase().trim() !== normalizedOldName) {
          return e;
        }
        return {
          ...e,
          department: updatedDept.name,
          subtitle: updatedDept.name,
          outline: updatedDept.outline,
          colorTheme: updatedDept.colorTheme,
        };
      })
    );

    if (
      selectedEventDetails &&
      (selectedEventDetails.department || selectedEventDetails.subtitle || '').toLowerCase().trim() === normalizedOldName
    ) {
      setSelectedEventDetails({
        ...selectedEventDetails,
        department: updatedDept.name,
        subtitle: updatedDept.name,
        outline: updatedDept.outline,
        colorTheme: updatedDept.colorTheme,
      });
    }

    updateDepartmentAndTasksInFirestore(updatedDept, oldName, relatedTasks).catch((err) => {
      setFirestoreError(err instanceof Error ? err : new Error(String(err)));
    });

    showToast(`Departemen "${updatedDept.name}" berhasil diperbarui!`);
  };

  const handleRemoveDepartment = (deptId: string) => {
    const targetDept = departments.find((d) => d.id === deptId || d.name === deptId);
    const deptName = targetDept ? targetDept.name : deptId;
    const targetFirestoreId = targetDept ? targetDept.id : deptId;

    const relatedTaskIds = events
      .filter((e) => (e.department || e.subtitle || '').toLowerCase().trim() === deptName.toLowerCase().trim())
      .map((e) => e.id);

    setDepartments((prev) => prev.filter((d) => d.id !== deptId && d.name !== deptId));
    setFilters((prev) => {
      const next = { ...prev };
      delete next[deptId];
      delete next[deptName];
      return next;
    });
    setEvents((prev) =>
      prev.filter(
        (e) => (e.department || e.subtitle || '').toLowerCase().trim() !== deptName.toLowerCase().trim()
      )
    );

    deleteDepartmentAndTasksFromFirestore(
      targetFirestoreId,
      deptName,
      relatedTaskIds
    ).catch((err) => {
      setFirestoreError(err instanceof Error ? err : new Error(String(err)));
    });

    showToast(`Departemen "${deptName}" dan tugas terkait berhasil dihapus dari Firestore!`);
  };

  const handleOpenCreateModal = (defaultDate?: string, defaultHour?: number) => {
    const dateStr = defaultDate || formatDateToISO(selectedDate);
    const startH = defaultHour !== undefined ? defaultHour : 10;
    const startFormatted = `${String(startH > 12 ? startH - 12 : startH).padStart(2, '0')}:00 ${startH >= 12 ? 'PM' : 'AM'}`;
    const endH = startH + 1;
    const endFormatted = `${String(endH > 12 ? endH - 12 : endH).padStart(2, '0')}:00 ${endH >= 12 ? 'PM' : 'AM'}`;

    setEventToEdit({
      date: dateStr,
      startTime: startFormatted,
      endTime: endFormatted,
      category: 'meetings',
      colorTheme: 'cyan',
    });
    setIsEventModalOpen(true);
  };

  const handleSaveEvent = (savedEvent: TaskEvent) => {
    const safeId = sanitizeFirestoreId(savedEvent.id, 'evt');
    const normalizedEvent: TaskEvent = { ...savedEvent, id: safeId };
    const exists = events.some((e) => e.id === normalizedEvent.id);

    setEvents((prev) =>
      deduplicateTasks(
        exists
          ? prev.map((e) => (e.id === normalizedEvent.id ? normalizedEvent : e))
          : [...prev, normalizedEvent]
      )
    );

    if (selectedEventDetails?.id === normalizedEvent.id) {
      setSelectedEventDetails(normalizedEvent);
    }

    saveTaskToFirestore(normalizedEvent, departments, exists).catch((err) => {
      setFirestoreError(err instanceof Error ? err : new Error(String(err)));
    });

    showToast(`Tugas "${normalizedEvent.title}" berhasil disimpan ke Firebase!`);
  };

  const handleDeleteEvent = (eventId: string) => {
    const existsInFirestore = events.some((e) => e.id === eventId);
    const targetFromCalendar = calendarEvents.find((e) => e.id === eventId);
    const isRecurringItem =
      Boolean(targetFromCalendar?.isRecurring) || eventId.startsWith('rec-');

    if (isRecurringItem) {
      setDismissedRecurringTaskIds((prev) =>
        prev.includes(eventId) ? prev : [...prev, eventId]
      );
    }

    setEvents((prev) => prev.filter((e) => e.id !== eventId));
    if (selectedEventDetails?.id === eventId) {
      setSelectedEventDetails(null);
    }

    if (existsInFirestore) {
      deleteTaskFromFirestore(eventId).catch((err) => {
        setFirestoreError(err instanceof Error ? err : new Error(String(err)));
      });
      showToast('Tugas berhasil dihapus dari Firebase');
    } else if (isRecurringItem) {
      showToast('Jadwal rutin disembunyikan untuk bulan ini. Ubah permanen di menu Task Rutin.');
    }
  };

  const handleToggleEventStatus = (eventId: string) => {
    const existsInFirestore = events.some((e) => e.id === eventId);
    const targetTask =
      events.find((e) => e.id === eventId) ||
      calendarEvents.find((e) => e.id === eventId);
    if (!targetTask) return;

    const nextStatus: TaskEvent['status'] = targetTask.status === 'completed' ? 'pending' : 'completed';
    const updatedTask: TaskEvent = { ...targetTask, status: nextStatus };

    setEvents((prev) =>
      existsInFirestore
        ? prev.map((e) => (e.id === eventId ? updatedTask : e))
        : deduplicateTasks([...prev, updatedTask])
    );
    if (selectedEventDetails?.id === eventId) {
      setSelectedEventDetails(updatedTask);
    }

    if (existsInFirestore) {
      updateTaskStatusInFirestore(eventId, nextStatus).catch((err) => {
        setFirestoreError(err instanceof Error ? err : new Error(String(err)));
      });
    } else {
      saveTaskToFirestore(updatedTask, departments, false).catch((err) => {
        setFirestoreError(err instanceof Error ? err : new Error(String(err)));
      });
    }

    const statusLabel = nextStatus === 'completed' ? 'Selesai (Complete)' : 'Belum Selesai (Pending)';
    showToast(`Status tugas "${updatedTask.title}" diperbarui ke ${statusLabel} di Firebase!`);
  };

  const handleUpdateEventStatus = (eventId: string, newStatus: TaskEvent['status']) => {
    const existsInFirestore = events.some((e) => e.id === eventId);
    const targetTask =
      events.find((e) => e.id === eventId) ||
      calendarEvents.find((e) => e.id === eventId);
    if (!targetTask) return;

    const updatedTask: TaskEvent = { ...targetTask, status: newStatus };

    setEvents((prev) =>
      existsInFirestore
        ? prev.map((e) => (e.id === eventId ? updatedTask : e))
        : deduplicateTasks([...prev, updatedTask])
    );
    if (selectedEventDetails?.id === eventId) {
      setSelectedEventDetails(updatedTask);
    }

    if (existsInFirestore) {
      updateTaskStatusInFirestore(eventId, newStatus).catch((err) => {
        setFirestoreError(err instanceof Error ? err : new Error(String(err)));
      });
    } else {
      saveTaskToFirestore(updatedTask, departments, false).catch((err) => {
        setFirestoreError(err instanceof Error ? err : new Error(String(err)));
      });
    }

    const statusLabel = newStatus === 'completed' ? 'Selesai (Complete)' : 'Belum Selesai (Pending)';
    showToast(`Status tugas "${updatedTask.title}" diperbarui ke ${statusLabel} di Firebase!`);
  };

  const handleToggleSubtask = (eventId: string, subtaskId: string) => {
    const existsInFirestore = events.some((e) => e.id === eventId);
    const targetTask =
      events.find((e) => e.id === eventId) ||
      calendarEvents.find((e) => e.id === eventId);
    if (!targetTask || !targetTask.subtasks) return;

    const updatedSubtasks = targetTask.subtasks.map((st) =>
      st.id === subtaskId ? { ...st, completed: !st.completed } : st
    );
    const updatedTask: TaskEvent = { ...targetTask, subtasks: updatedSubtasks };

    setEvents((prev) =>
      existsInFirestore
        ? prev.map((e) => (e.id === eventId ? updatedTask : e))
        : deduplicateTasks([...prev, updatedTask])
    );
    if (selectedEventDetails?.id === eventId) {
      setSelectedEventDetails(updatedTask);
    }

    if (existsInFirestore) {
      updateTaskSubtasksInFirestore(eventId, updatedSubtasks).catch((err) => {
        setFirestoreError(err instanceof Error ? err : new Error(String(err)));
      });
    } else {
      saveTaskToFirestore(updatedTask, departments, false).catch((err) => {
        setFirestoreError(err instanceof Error ? err : new Error(String(err)));
      });
    }
  };

  const handleUpdateUser = (updated: Partial<UserProfile>) => {
    const nextUser = { ...user, ...updated };
    setUser(nextUser);
    if (updated.email) {
      try {
        localStorage.setItem('tasklio_workspace_email', updated.email);
      } catch {
        // ignore
      }
    }
    updateWorkspaceProfileInFirestore(user, updated).catch((err) => {
      setFirestoreError(err instanceof Error ? err : new Error(String(err)));
    });
  };

  const handleResetData = () => {
    const freshEvents = getInitialEvents();
    setEvents(freshEvents);
    setFilters(INITIAL_FILTERS);
    setDepartments(DEFAULT_DEPARTMENTS);
    setSelectedDate(new Date());

    resetWorkspaceDataInFirestore(
      events.map((e) => e.id),
      departments.map((d) => d.id)
    ).catch((err) => {
      setFirestoreError(err instanceof Error ? err : new Error(String(err)));
    });
    showToast('Data tugas di Firebase Firestore berhasil direset!');
  };

  const handleToggleFullscreen = () => {
    setIsFullscreen((prev) => !prev);
    showToast(!isFullscreen ? 'Mode Fullscreen Bagian Dalam Aktif' : 'Frame Luar Dikembalikan');
  };

  const handleSaveRecurringTask = (
    template: RecurringTaskTemplate,
    generateForCurrentMonth: boolean,
    targetYearMonth?: string
  ) => {
    const safeId = sanitizeFirestoreId(template.id, 'rec');
    const normalized: RecurringTaskTemplate = { ...template, id: safeId };
    const exists = recurringTasks.some((t) => t.id === safeId);
    const currentYm = formatDateToISO(new Date()).slice(0, 7);
    const targetYm =
      targetYearMonth && /^\d{4}-\d{2}$/.test(targetYearMonth)
        ? targetYearMonth
        : formatDateToISO(selectedDate).slice(0, 7);

    // Mark synced synchronously BEFORE updating local state to avoid auto-sync race before setDoc finishes
    syncedRecurringKeysRef.current.add(`${currentYm}:${safeId}`);
    syncedRecurringKeysRef.current.add(`${targetYm}:${safeId}`);

    setDismissedRecurringTaskIds((prev) =>
      prev.filter((id) => !id.startsWith(`rec-${safeId}-`))
    );

    setRecurringTasks((prev) =>
      exists
        ? prev.map((t) => (t.id === safeId ? normalized : t))
        : [...prev, normalized].sort(
            (a, b) => a.dayOfMonth - b.dayOfMonth || a.title.localeCompare(b.title)
          )
    );

    saveRecurringTaskToFirestore(normalized, departments, exists)
      .then(async (savedTmpl) => {
        if (generateForCurrentMonth && savedTmpl.isActive) {
          await syncRecurringTasksForMonthInFirestore(
            [savedTmpl],
            events,
            departments,
            targetYm,
            { updateExistingTasks: exists }
          );
        }
      })
      .catch((err) => {
        setFirestoreError(err instanceof Error ? err : new Error(String(err)));
      });

    const dateLabel =
      normalized.endDayOfMonth && normalized.endDayOfMonth !== normalized.dayOfMonth
        ? `setiap tanggal ${normalized.dayOfMonth}–${normalized.endDayOfMonth}`
        : `setiap tanggal ${normalized.dayOfMonth}`;
    showToast(
      `Task rutin "${normalized.title}" (${dateLabel}) berhasil disimpan dan tampil di kalender!`
    );
  };

  const handleToggleRecurringActive = (recurringId: string, nextActive: boolean) => {
    setRecurringTasks((prev) =>
      prev.map((t) => (t.id === recurringId ? { ...t, isActive: nextActive } : t))
    );
    toggleRecurringTaskActiveInFirestore(recurringId, nextActive).catch((err) => {
      setFirestoreError(err instanceof Error ? err : new Error(String(err)));
    });
    showToast(
      nextActive ? 'Task rutin bulanan diaktifkan kembali.' : 'Task rutin bulanan dijeda.'
    );
  };

  const handleDeleteRecurringTask = (recurringId: string) => {
    setRecurringTasks((prev) => prev.filter((t) => t.id !== recurringId));
    deleteRecurringTaskFromFirestore(recurringId).catch((err) => {
      setFirestoreError(err instanceof Error ? err : new Error(String(err)));
    });
    showToast('Task rutin bulanan berhasil dihapus.');
  };

  const handleGenerateRecurringForMonth = (
    yearMonth: string,
    onlyTemplate?: RecurringTaskTemplate
  ) => {
    const list = onlyTemplate ? [onlyTemplate] : recurringTasks;
    list.forEach((t) => {
      syncedRecurringKeysRef.current.add(`${yearMonth}:${t.id}`);
    });

    syncRecurringTasksForMonthInFirestore(list, events, departments, yearMonth, {
      includeInactiveIds: onlyTemplate ? [onlyTemplate.id] : undefined,
    })
      .then((created) => {
        if (created.length > 0) {
          showToast(
            `${created.length} task rutin berhasil dijadwalkan untuk ${yearMonth}.`
          );
        } else {
          showToast(`Semua task rutin untuk ${yearMonth} sudah terjadwal.`);
        }
      })
      .catch((err) => {
        setFirestoreError(err instanceof Error ? err : new Error(String(err)));
      });
  };

  const handleJumpToDate = (dateIso: string) => {
    if (/^\d{4}-\d{2}-\d{2}$/.test(dateIso)) {
      setSelectedDate(parseISODate(dateIso));
      setViewMode('daily');
    }
  };

  // Prevent iOS Safari from scrolling the root window and triggering status-bar blur
  useEffect(() => {
    const preventWindowScroll = () => {
      if (window.scrollY !== 0 || window.scrollX !== 0) {
        window.scrollTo(0, 0);
      }
    };
    window.addEventListener('scroll', preventWindowScroll, { passive: true });
    return () => window.removeEventListener('scroll', preventWindowScroll);
  }, []);

  return (
    <div className={`h-full max-h-full w-full font-sans transition-colors duration-200 overflow-hidden flex flex-col md:flex-row items-stretch select-none ${
      isFullscreen 
        ? 'bg-white p-0 gap-0' 
        : 'bg-white md:bg-[#eef3f1] p-0 md:py-6 md:pr-6 md:pl-0 lg:py-7 lg:pr-7 lg:pl-0 gap-0 md:gap-5'
    }`}>
      {/* Toast Alert */}
      {toastMessage && (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 z-50 bg-slate-900 text-white text-xs font-semibold px-4 py-2 rounded-full shadow-lg border border-slate-700 animate-in fade-in slide-in-from-top duration-200 max-w-[90vw] truncate">
          {toastMessage}
        </div>
      )}

      {/* Navigation Rail (Floating Bottom Bar on Mobile, Left Rail on Desktop) */}
      <NavigationRail
        isFullscreen={isFullscreen}
        currentView={viewMode}
        onSelectView={(v) => setViewMode(v)}
        onOpenSettings={() => setViewMode('settings')}
        onOpenCreateModal={() => handleOpenCreateModal()}
      />

      {/* Content Area Wrapper: Order 1 on Mobile (Top, Unified Scroll), Order 2 on Desktop (Right) */}
      <div
        className="order-1 md:order-2 flex-1 flex flex-col min-w-0 min-h-0 h-full gap-0 relative max-md:overflow-y-auto max-md:overflow-x-hidden max-md:overscroll-y-contain max-md:touch-pan-y max-md:[-webkit-overflow-scrolling:touch] md:overflow-visible"
      >
        {/* Mobile Top Bar (Scrolls naturally with mobile page) */}
        <MobileTopBar
          user={user}
          isProfileMenuOpen={isProfileMenuOpen}
          onOpenProfileMenu={() => setIsProfileMenuOpen(!isProfileMenuOpen)}
          onResetData={handleResetData}
          isSidebarOpen={isSidebarOpen}
          onToggleSidebar={() => setIsSidebarOpen(!isSidebarOpen)}
          isFullscreen={isFullscreen}
          onToggleFullscreen={handleToggleFullscreen}
          selectedDate={selectedDate}
          onSelectDate={setSelectedDate}
          viewMode={viewMode}
          onSelectView={setViewMode}
          outlineFilter={outlineFilter}
          onSelectOutline={setOutlineFilter}
          onOpenCreateModal={() => handleOpenCreateModal()}
        />

        {/* Main Container (Flows naturally on mobile, floating rounded card on desktop) */}
        <div className={`max-md:flex-auto md:flex-1 flex flex-col min-w-0 md:min-h-0 md:h-full bg-white max-md:overflow-visible md:overflow-hidden transition-shadow duration-200 relative ${
          isFullscreen
            ? 'rounded-none border-none'
            : 'rounded-none md:rounded-[28px] shadow-none md:shadow-[0_12px_28px_-6px_rgba(15,23,42,0.12)] border-none md:border md:border-slate-200/80'
        }`}>
          {/* Top Header (On Mobile: View and Outline dropdowns inside green bar; On Desktop: full header) */}
          <TopHeader
            user={user}
            isProfileMenuOpen={isProfileMenuOpen}
            onOpenProfileMenu={() => setIsProfileMenuOpen(!isProfileMenuOpen)}
            onResetData={handleResetData}
            isSidebarOpen={isSidebarOpen}
            onToggleSidebar={() => setIsSidebarOpen(!isSidebarOpen)}
            isFullscreen={isFullscreen}
            onToggleFullscreen={handleToggleFullscreen}
            selectedDate={selectedDate}
            onSelectDate={setSelectedDate}
            viewMode={viewMode}
            onSelectView={setViewMode}
            outlineFilter={outlineFilter}
            onSelectOutline={setOutlineFilter}
            onOpenCreateModal={() => handleOpenCreateModal()}
          />

          {/* Main Body: Collapsible Sidebar + Schedule View */}
          <div className="max-md:flex-auto md:flex-1 flex flex-row min-w-0 md:min-h-0 md:overflow-hidden md:h-full relative max-md:overflow-visible">
            {/* Mobile Backdrop when Sidebar is open on Phone */}
            {isSidebarOpen && (
              <div
                onClick={() => setIsSidebarOpen(false)}
                className="fixed inset-0 z-30 bg-slate-900/35 backdrop-blur-[1px] md:hidden animate-in fade-in duration-150"
              />
            )}

            {/* Collapsible Sidebar (Slide-over Drawer on Phone, Inline Panel on Desktop) */}
            {isSidebarOpen && (
              <Sidebar
                selectedDate={selectedDate}
                onSelectDate={(d) => {
                  setSelectedDate(d);
                  if (typeof window !== 'undefined' && window.innerWidth < 768) {
                    setIsSidebarOpen(false);
                  }
                }}
                filters={filters}
                onToggleFilter={handleToggleFilter}
                onResetFilters={handleResetFilters}
                departments={departments}
                events={boardEvents}
                calendarEvents={events}
                recurringTasks={recurringTasks}
                onClose={() => setIsSidebarOpen(false)}
                currentView={viewMode}
                onSelectView={setViewMode}
              />
            )}

            {/* Main Central View Switcher */}
            {viewMode === 'weekly' && (
              <WeeklyScheduleView
                selectedDate={selectedDate}
                onSelectDate={setSelectedDate}
                currentView={viewMode}
                onChangeView={setViewMode}
                events={filteredCalendarEvents}
                departments={departments}
                timezone={user.timezone}
                isSidebarOpen={isSidebarOpen}
                onOpenCreateModal={handleOpenCreateModal}
                onSelectEvent={(e) => setSelectedEventDetails(e)}
                onToggleEventStatus={handleToggleEventStatus}
              />
            )}

            {viewMode === 'daily' && (
              <DailyScheduleView
                selectedDate={selectedDate}
                onSelectDate={setSelectedDate}
                onChangeView={setViewMode}
                events={filteredCalendarEvents}
                totalEventsCount={calendarEvents.length}
                isLoading={isLoadingData}
                isMobileBarsHidden={false}
                onResetOutlineFilter={() => setOutlineFilter('all')}
                departments={departments}
                onOpenCreateModal={handleOpenCreateModal}
                onSelectEvent={(e) => setSelectedEventDetails(e)}
                onToggleEventStatus={handleToggleEventStatus}
                onToggleSubtask={handleToggleSubtask}
              />
            )}

            {viewMode === 'monthly' && (
              <MonthlyScheduleView
                selectedDate={selectedDate}
                onSelectDate={setSelectedDate}
                onChangeView={setViewMode}
                events={filteredCalendarEvents}
                departments={departments}
                onOpenCreateModal={() => handleOpenCreateModal()}
                onSelectEvent={(e) => setSelectedEventDetails(e)}
              />
            )}

            {viewMode === 'tasks' && (
              <TaskBoardView
                events={filteredBoardEvents}
                departments={departments}
                onOpenCreateModal={() => handleOpenCreateModal()}
                onSelectEvent={(e) => setSelectedEventDetails(e)}
                onUpdateEventStatus={handleUpdateEventStatus}
                onDeleteEvent={handleDeleteEvent}
              />
            )}

            {viewMode === 'settings' && (
              <SettingsView
                user={user}
                onUpdateUser={handleUpdateUser}
                departments={departments}
                onAddDepartment={handleAddDepartment}
                onUpdateDepartment={handleUpdateDepartment}
                onRemoveDepartment={handleRemoveDepartment}
                events={events}
                onResetData={handleResetData}
                isSidebarOpen={isSidebarOpen}
                onToggleSidebar={() => setIsSidebarOpen(!isSidebarOpen)}
                onChangeView={setViewMode}
                onShowToast={showToast}
              />
            )}

            {viewMode === 'recurring' && (
              <RecurringTasksView
                recurringTasks={recurringTasks}
                events={events}
                departments={departments}
                selectedDate={selectedDate}
                onSaveRecurringTask={handleSaveRecurringTask}
                onToggleActive={handleToggleRecurringActive}
                onDeleteRecurringTask={handleDeleteRecurringTask}
                onGenerateForMonth={handleGenerateRecurringForMonth}
                onJumpToDate={handleJumpToDate}
              />
            )}

            {viewMode === 'database' && (
              <DatabaseView
                events={events}
                departments={departments}
                onOpenCreateModal={() => handleOpenCreateModal()}
              />
            )}
          </div>
        </div>
      </div>

      {/* Modals & Drawers */}
      <EventModal
        isOpen={isEventModalOpen}
        onClose={() => {
          setIsEventModalOpen(false);
          setEventToEdit(undefined);
        }}
        onSave={handleSaveEvent}
        onDelete={handleDeleteEvent}
        initialEvent={eventToEdit}
        departments={departments}
      />

      <EventDetailDrawer
        event={selectedEventDetails}
        onClose={() => setSelectedEventDetails(null)}
        onEdit={(e) => {
          setEventToEdit(e);
          setSelectedEventDetails(null);
          setIsEventModalOpen(true);
        }}
        onDelete={handleDeleteEvent}
        onToggleStatus={handleToggleEventStatus}
        onToggleSubtask={handleToggleSubtask}
      />

      <NotificationModal
        isOpen={isNotificationsOpen}
        onClose={() => setIsNotificationsOpen(false)}
        events={events}
        onSelectEvent={(e) => setSelectedEventDetails(e)}
      />

      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        user={user}
        onUpdateUser={handleUpdateUser}
        onResetData={handleResetData}
      />
    </div>
  );
}
