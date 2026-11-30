import React, { useMemo, useState } from 'react';
import {
  Repeat,
  Plus,
  Calendar,
  Clock,
  Building2,
  CheckCircle2,
  PauseCircle,
  PlayCircle,
  Pencil,
  Trash2,
  ArrowRight,
  Sparkles,
  X,
  FileText,
} from 'lucide-react';
import {
  DepartmentItem,
  RecurringTaskTemplate,
  TaskEvent,
  WorkOutline,
} from '../types';
import { DEFAULT_DEPARTMENTS } from '../data/initialData';
import {
  buildRecurringDeterministicTaskId,
  buildRecurringTaskDateISO,
  buildRecurringTaskEndDateISO,
  TASK_FIELD_LIMITS,
} from '../services/firebaseDbService';
import {
  formatDateToISO,
  formatHourTo24Time,
  MONTH_NAMES_ID,
  parseTimeToHour,
} from '../utils/dateUtils';
import { getDepartmentTheme } from './EventModal';

interface RecurringTasksViewProps {
  recurringTasks: RecurringTaskTemplate[];
  events: TaskEvent[];
  departments?: DepartmentItem[];
  selectedDate: Date;
  onSaveRecurringTask: (
    template: RecurringTaskTemplate,
    generateForCurrentMonth: boolean,
    targetYearMonth?: string
  ) => void;
  onToggleActive: (recurringId: string, nextActive: boolean) => void;
  onDeleteRecurringTask: (recurringId: string) => void;
  onGenerateForMonth: (
    yearMonth: string,
    onlyTemplate?: RecurringTaskTemplate
  ) => void;
  onJumpToDate: (dateIso: string) => void;
}

export const RecurringTasksView: React.FC<RecurringTasksViewProps> = ({
  recurringTasks,
  events,
  departments = DEFAULT_DEPARTMENTS,
  selectedDate,
  onSaveRecurringTask,
  onToggleActive,
  onDeleteRecurringTask,
  onGenerateForMonth,
  onJumpToDate,
}) => {
  const [targetMonth, setTargetMonth] = useState<string>(() =>
    formatDateToISO(selectedDate).slice(0, 7)
  );
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingTemplate, setEditingTemplate] =
    useState<RecurringTaskTemplate | null>(null);

  // Form states
  const [title, setTitle] = useState('');
  const [dayOfMonth, setDayOfMonth] = useState<string>('');
  const [endDayOfMonth, setEndDayOfMonth] = useState<string>('');
  const [outline, setOutline] = useState<WorkOutline>('Work');
  const [department, setDepartment] = useState<string>(
    departments[0]?.name || 'Operations'
  );
  const [startTime, setStartTime] = useState('09:00');
  const [endTime, setEndTime] = useState('10:00');
  const [description, setDescription] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [generateImmediately, setGenerateImmediately] = useState(true);

  const targetMonthLabel = useMemo(() => {
    const match = /^(\d{4})-(\d{2})$/.exec(targetMonth);
    if (!match) return targetMonth;
    const year = Number(match[1]);
    const monthIdx = Math.max(0, Math.min(11, Number(match[2]) - 1));
    return `${MONTH_NAMES_ID[monthIdx]} ${year}`;
  }, [targetMonth]);

  const eventsById = useMemo(() => {
    const map = new Map<string, TaskEvent>();
    events.forEach((ev) => map.set(ev.id, ev));
    return map;
  }, [events]);

  const activeCount = recurringTasks.filter((t) => t.isActive).length;
  const pausedCount = recurringTasks.length - activeCount;
  const generatedThisMonthCount = recurringTasks.filter((t) =>
    eventsById.has(buildRecurringDeterministicTaskId(t.id, targetMonth))
  ).length;
  const missingActiveCount = recurringTasks.filter(
    (t) =>
      t.isActive &&
      !eventsById.has(buildRecurringDeterministicTaskId(t.id, targetMonth))
  ).length;

  const outlineDepartments = useMemo(() => {
    const list = departments.filter((d) => d.outline === outline);
    if (list.length > 0) return list;
    return departments;
  }, [departments, outline]);

  const openCreateForm = () => {
    const defaultOutline: WorkOutline = 'Work';
    const workDepts = departments.filter((d) => d.outline === defaultOutline);
    setEditingTemplate(null);
    setTitle('');
    setDayOfMonth('');
    setEndDayOfMonth('');
    setOutline(defaultOutline);
    setDepartment(workDepts[0]?.name || departments[0]?.name || 'Operations');
    setStartTime('09:00');
    setEndTime('10:00');
    setDescription('');
    setIsActive(true);
    setGenerateImmediately(true);
    setIsFormOpen(true);
  };

  const openEditForm = (tmpl: RecurringTaskTemplate) => {
    setEditingTemplate(tmpl);
    setTitle(tmpl.title);
    setDayOfMonth(String(tmpl.dayOfMonth));
    setEndDayOfMonth(
      tmpl.endDayOfMonth && tmpl.endDayOfMonth !== tmpl.dayOfMonth
        ? String(tmpl.endDayOfMonth)
        : ''
    );
    setOutline(tmpl.outline);
    setDepartment(tmpl.department);
    setStartTime(tmpl.startTime || '09:00');
    setEndTime(tmpl.endTime || '10:00');
    setDescription(tmpl.description || '');
    setIsActive(tmpl.isActive);
    setGenerateImmediately(true);
    setIsFormOpen(true);
  };

  const handleSwitchOutline = (nextOutline: WorkOutline) => {
    setOutline(nextOutline);
    const matchedList = departments.filter((d) => d.outline === nextOutline);
    if (
      matchedList.length > 0 &&
      !matchedList.some(
        (d) => d.name.toLowerCase() === department.toLowerCase()
      )
    ) {
      setDepartment(matchedList[0].name);
    }
  };

  const parsedStartDay = useMemo(() => {
    const trimmed = dayOfMonth.trim();
    if (!trimmed) return undefined;
    const parsed = parseInt(trimmed, 10);
    if (Number.isNaN(parsed)) return undefined;
    return Math.max(1, Math.min(31, parsed));
  }, [dayOfMonth]);

  const parsedEndDay = useMemo(() => {
    const trimmed = endDayOfMonth.trim();
    if (!trimmed) return undefined;
    const parsed = parseInt(trimmed, 10);
    if (Number.isNaN(parsed)) return undefined;
    const clamped = Math.max(1, Math.min(31, parsed));
    return parsedStartDay === undefined || clamped !== parsedStartDay
      ? clamped
      : undefined;
  }, [endDayOfMonth, parsedStartDay]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || parsedStartDay === undefined) return;

    const safeDay = parsedStartDay;
    const safeEndDay =
      parsedEndDay && parsedEndDay !== safeDay ? parsedEndDay : undefined;
    const parsedStart = parseTimeToHour(startTime);
    const resolvedStartHour = Number.isFinite(parsedStart)
      ? Math.max(0, Math.min(24, Number(parsedStart.toFixed(2))))
      : 9;
    const parsedEnd = endTime ? parseTimeToHour(endTime) : resolvedStartHour + 1;
    const resolvedEndHour = Number.isFinite(parsedEnd)
      ? Math.max(0, Math.min(24, parsedEnd))
      : resolvedStartHour + 1;
    const resolvedDuration =
      resolvedEndHour > resolvedStartHour
        ? Math.min(24, Number((resolvedEndHour - resolvedStartHour).toFixed(2)))
        : 1;

    const matchedDept = departments.find(
      (d) => d.name.toLowerCase() === department.toLowerCase()
    );
    const colorTheme =
      matchedDept?.colorTheme || getDepartmentTheme(department);

    const payload: RecurringTaskTemplate = {
      id:
        editingTemplate?.id ||
        `rec-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: title.trim(),
      outline,
      department: department.trim() || 'Operations',
      description: description.trim() || undefined,
      dayOfMonth: safeDay,
      endDayOfMonth: safeEndDay,
      startTime: formatHourTo24Time(resolvedStartHour),
      endTime: formatHourTo24Time(
        resolvedEndHour > resolvedStartHour
          ? resolvedEndHour
          : Math.min(23 + 59 / 60, resolvedStartHour + 1)
      ),
      startHour: resolvedStartHour,
      durationHours: resolvedDuration,
      colorTheme,
      isActive,
      lastGeneratedMonth: editingTemplate?.lastGeneratedMonth,
    };

    onSaveRecurringTask(payload, isActive && generateImmediately, targetMonth);
    setIsFormOpen(false);
    setEditingTemplate(null);
  };

  return (
    <div className="flex-1 flex flex-col min-w-0 md:min-h-0 bg-slate-50/60 max-md:overflow-visible md:overflow-y-auto overscroll-y-contain touch-pan-y [-webkit-overflow-scrolling:touch] max-md:pb-28 select-none">
      {/* Top Header */}
      <div className="px-4 sm:px-6 py-4 bg-white border-b border-slate-100 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-2xl bg-sky-50 text-[#0ea5e9] flex items-center justify-center shrink-0">
            <Repeat className="w-5 h-5 stroke-[2.2]" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-base sm:text-lg font-bold text-slate-900 tracking-tight">
                Task Rutin Bulanan
              </h2>
              <span className="text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-sky-100 text-[#0369a1] uppercase tracking-wider flex items-center gap-1">
                <Sparkles className="w-3 h-3 stroke-[2.5]" />
                <span>Otomatis Setiap Bulan</span>
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Atur task rutin yang berulang di tanggal tertentu setiap bulan (misalnya: setiap tanggal 3 upload data ke sistem).
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {missingActiveCount > 0 && (
            <button
              type="button"
              onClick={() => onGenerateForMonth(targetMonth)}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-xs font-bold transition-all cursor-pointer active:scale-95"
            >
              <CheckCircle2 className="w-3.5 h-3.5 stroke-[2.4]" />
              <span>Terapkan {missingActiveCount} ke {targetMonthLabel}</span>
            </button>
          )}
          <button
            type="button"
            onClick={openCreateForm}
            className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#38bdf8] hover:bg-[#0ea5e9] text-white text-xs font-bold transition-all cursor-pointer shadow-sm shadow-sky-500/20 active:scale-95"
          >
            <Plus className="w-4 h-4 stroke-[2.5]" />
            <span>Buat Task Rutin</span>
          </button>
        </div>
      </div>

      {/* Main Content */}
      <div className="p-4 sm:p-6 md:p-8 flex-1 max-w-6xl w-full mx-auto flex flex-col gap-5">
        {/* Summary Stats + Target Month Picker */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="bg-white rounded-2xl border border-slate-200/90 p-4 shadow-2xs flex items-center justify-between">
            <div>
              <p className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                Total Rutinitas
              </p>
              <h3 className="text-xl font-bold text-slate-900 mt-0.5">
                {recurringTasks.length} Task
              </h3>
            </div>
            <div className="w-9 h-9 rounded-xl bg-sky-50 flex items-center justify-center text-[#0ea5e9]">
              <Repeat className="w-4.5 h-4.5" />
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200/90 p-4 shadow-2xs flex items-center justify-between">
            <div>
              <p className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                Status Aktif
              </p>
              <h3 className="text-xl font-bold text-emerald-700 mt-0.5">
                {activeCount} Aktif
                {pausedCount > 0 ? (
                  <span className="text-xs font-medium text-slate-400 ml-1.5">
                    ({pausedCount} jeda)
                  </span>
                ) : null}
              </h3>
            </div>
            <div className="w-9 h-9 rounded-xl bg-emerald-50 flex items-center justify-center text-emerald-600">
              <PlayCircle className="w-4.5 h-4.5" />
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200/90 p-4 shadow-2xs flex items-center justify-between">
            <div>
              <p className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                Terjadwal ({targetMonthLabel})
              </p>
              <h3 className="text-xl font-bold text-slate-900 mt-0.5">
                {generatedThisMonthCount} / {recurringTasks.length}
              </h3>
            </div>
            <div className="w-9 h-9 rounded-xl bg-violet-50 flex items-center justify-center text-violet-600">
              <Calendar className="w-4.5 h-4.5" />
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200/90 p-4 shadow-2xs flex flex-col justify-center gap-1">
            <label className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
              Cek / Terapkan Bulan
            </label>
            <input
              type="month"
              value={targetMonth}
              onChange={(e) => {
                if (e.target.value) setTargetMonth(e.target.value);
              }}
              className="w-full px-2.5 py-1.5 text-xs font-bold text-slate-800 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#38bdf8]/25 focus:border-[#38bdf8]"
            />
          </div>
        </div>

        {/* Recurring Tasks List */}
        {recurringTasks.length === 0 ? (
          <div className="bg-white rounded-3xl border border-dashed border-slate-200 p-8 sm:p-12 text-center flex flex-col items-center justify-center gap-3.5 shadow-2xs">
            <div className="w-14 h-14 rounded-3xl bg-sky-50 text-[#0ea5e9] flex items-center justify-center">
              <Repeat className="w-7 h-7 stroke-[2.2]" />
            </div>
            <div className="max-w-md">
              <h3 className="text-base font-bold text-slate-900">
                Belum ada task rutin bulanan
              </h3>
              <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">
                Buat jadwal task yang otomatis muncul setiap bulan di tanggal yang sama—misalnya <span className="font-semibold text-slate-700">&ldquo;Setiap tanggal 3 upload data ke sistem&rdquo;</span>.
              </p>
            </div>
            <button
              type="button"
              onClick={openCreateForm}
              className="mt-1 inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#38bdf8] hover:bg-[#0ea5e9] text-white text-xs font-bold shadow-md shadow-sky-500/20 transition-all cursor-pointer active:scale-95"
            >
              <Plus className="w-4 h-4 stroke-[2.5]" />
              <span>Buat Task Rutin Pertama</span>
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {recurringTasks.map((tmpl) => {
              const scheduledDateIso = buildRecurringTaskDateISO(
                targetMonth,
                tmpl.dayOfMonth
              );
              const scheduledDueDateIso = buildRecurringTaskEndDateISO(
                targetMonth,
                tmpl.dayOfMonth,
                tmpl.endDayOfMonth
              );
              const hasRange = Boolean(
                tmpl.endDayOfMonth && tmpl.endDayOfMonth !== tmpl.dayOfMonth
              );
              const generatedTaskId = buildRecurringDeterministicTaskId(
                tmpl.id,
                targetMonth
              );
              const generatedEvent = eventsById.get(generatedTaskId);

              return (
                <div
                  key={tmpl.id}
                  className={`bg-white rounded-3xl border p-4 sm:p-5 shadow-2xs transition-all flex flex-col justify-between gap-4 ${
                    tmpl.isActive
                      ? 'border-slate-200/90'
                      : 'border-slate-200/60 opacity-75 bg-slate-50/70'
                  }`}
                >
                  {/* Top Row */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3.5 min-w-0">
                      {/* Day of Month Badge */}
                      <div
                        className={`min-w-13 h-13 px-2 rounded-2xl flex flex-col items-center justify-center shrink-0 font-mono shadow-xs ${
                          tmpl.isActive
                            ? 'bg-linear-30 from-[#1d4ed8] via-[#0ea5e9] to-[#67e8f9] text-white'
                            : 'bg-slate-200 text-slate-600'
                        }`}
                      >
                        <span className="text-[9px] font-bold uppercase tracking-wider leading-none opacity-90">
                          TGL
                        </span>
                        <span
                          className={`font-black leading-tight ${
                            hasRange ? 'text-sm sm:text-base' : 'text-xl'
                          }`}
                        >
                          {hasRange
                            ? `${tmpl.dayOfMonth}–${tmpl.endDayOfMonth}`
                            : tmpl.dayOfMonth}
                        </span>
                      </div>

                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap mb-1">
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                              tmpl.outline === 'Improvement'
                                ? 'bg-violet-100 text-violet-800'
                                : tmpl.outline === 'Buy'
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {tmpl.outline}
                          </span>
                          <span className="text-[11px] font-semibold text-slate-600 bg-slate-100 px-2 py-0.5 rounded-full truncate max-w-[140px]">
                            {tmpl.department}
                          </span>
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                              tmpl.isActive
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/70'
                                : 'bg-slate-100 text-slate-500'
                            }`}
                          >
                            {tmpl.isActive ? 'Aktif' : 'Dijeda'}
                          </span>
                        </div>

                        <h4 className="text-sm sm:text-base font-bold text-slate-900 break-words leading-snug">
                          {tmpl.title}
                        </h4>

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 mt-1.5 font-medium">
                          <span className="inline-flex items-center gap-1">
                            <Repeat className="w-3 h-3 text-[#0ea5e9]" />
                            <span>
                              {hasRange
                                ? `Setiap tanggal ${tmpl.dayOfMonth} – ${tmpl.endDayOfMonth} / bulan`
                                : `Setiap tanggal ${tmpl.dayOfMonth} / bulan`}
                            </span>
                          </span>
                          <span className="inline-flex items-center gap-1 font-mono">
                            <Clock className="w-3 h-3 text-slate-400" />
                            <span>
                              {tmpl.startTime} - {tmpl.endTime}
                            </span>
                          </span>
                        </div>

                        {tmpl.description && (
                          <p className="text-xs text-slate-500 mt-2 line-clamp-2 leading-relaxed">
                            {tmpl.description}
                          </p>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Bottom Actions & Month Sync Status */}
                  <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                    {generatedEvent ? (
                      <button
                        type="button"
                        onClick={() => onJumpToDate(generatedEvent.date)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-[11px] font-bold transition-colors cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5 stroke-[2.4]" />
                        <span>
                          Terjadwal {generatedEvent.date}
                          {generatedEvent.dueDate &&
                          generatedEvent.dueDate > generatedEvent.date
                            ? ` → ${generatedEvent.dueDate}`
                            : ''}
                        </span>
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onGenerateForMonth(targetMonth, tmpl)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-sky-50 hover:bg-sky-100 text-[#0284c7] text-[11px] font-bold transition-colors cursor-pointer"
                      >
                        <Calendar className="w-3.5 h-3.5 stroke-[2.3]" />
                        <span>
                          Buat untuk {scheduledDateIso}
                          {scheduledDueDateIso ? ` → ${scheduledDueDateIso}` : ''}
                        </span>
                      </button>
                    )}

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => onToggleActive(tmpl.id, !tmpl.isActive)}
                        title={
                          tmpl.isActive
                            ? 'Jeda otomatis bulanan'
                            : 'Aktifkan otomatis bulanan'
                        }
                        className={`p-2 rounded-xl transition-colors cursor-pointer ${
                          tmpl.isActive
                            ? 'text-amber-600 hover:bg-amber-50'
                            : 'text-emerald-600 hover:bg-emerald-50'
                        }`}
                      >
                        {tmpl.isActive ? (
                          <PauseCircle className="w-4 h-4 stroke-[2.2]" />
                        ) : (
                          <PlayCircle className="w-4 h-4 stroke-[2.2]" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditForm(tmpl)}
                        title="Edit task rutin"
                        className="p-2 rounded-xl text-slate-500 hover:text-[#0284c7] hover:bg-sky-50 transition-colors cursor-pointer"
                      >
                        <Pencil className="w-4 h-4 stroke-[2.2]" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteRecurringTask(tmpl.id)}
                        title="Hapus task rutin"
                        className="p-2 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4 stroke-[2.2]" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Create / Edit Modal */}
      {isFormOpen && (
        <div
          onClick={() => setIsFormOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/40 backdrop-blur-xs overflow-y-auto animate-in fade-in duration-150"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg bg-white rounded-[28px] shadow-2xl border border-slate-100 overflow-hidden flex flex-col max-h-[88dvh] my-auto"
          >
            {/* Modal Header */}
            <div className="px-5 sm:px-6 pt-5 pb-4 border-b border-slate-100 flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-sky-50 text-[#0ea5e9] flex items-center justify-center shrink-0">
                  <Repeat className="w-5 h-5 stroke-[2.2]" />
                </div>
                <div>
                  <h3 className="text-base sm:text-lg font-extrabold text-slate-900 tracking-tight">
                    {editingTemplate ? 'Edit Task Rutin' : 'Buat Task Rutin Bulanan'}
                  </h3>
                  <p className="text-[11px] sm:text-xs text-slate-500 mt-0.5">
                    Otomatis dijadwalkan setiap bulan di tanggal pilihan
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsFormOpen(false)}
                className="w-9 h-9 rounded-full bg-slate-100 hover:bg-slate-200/70 flex items-center justify-center text-slate-500 hover:text-slate-800 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4 stroke-[2.4]" />
              </button>
            </div>

            {/* Modal Form */}
            <form
              onSubmit={handleSubmit}
              className="flex flex-col flex-1 min-h-0 overflow-hidden"
            >
              <div className="flex-1 min-h-0 overflow-y-auto px-5 sm:px-6 py-4 sm:py-5 space-y-4 text-xs text-slate-700">
                {/* Nama Task */}
                <div>
                  <label className="text-xs font-bold text-slate-800 mb-1.5 flex items-center gap-1.5">
                    <FileText className="w-3.5 h-3.5 text-[#0ea5e9]" />
                    <span>Nama Task Rutin *</span>
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={TASK_FIELD_LIMITS.TITLE_MAX}
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Contoh: Upload data ke sistem"
                    className="w-full px-3.5 py-2.5 text-sm sm:text-xs border border-slate-200 rounded-2xl focus:outline-none focus:ring-2 focus:ring-[#38bdf8]/25 focus:border-[#38bdf8] bg-slate-50/60 focus:bg-white text-slate-800"
                  />
                </div>

                {/* Tanggal Rutin Setiap Bulan (Single atau Range Tanggal) */}
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                      <Calendar className="w-3.5 h-3.5 text-[#0ea5e9]" />
                      <span>Setiap Tanggal Berapa? (1–31) *</span>
                    </label>
                    <span className="text-[11px] font-bold text-[#0284c7] bg-sky-50 px-2.5 py-0.5 rounded-full">
                      {parsedStartDay === undefined
                        ? 'Pilih tanggal'
                        : parsedEndDay
                        ? parsedEndDay < parsedStartDay
                          ? `Tgl ${parsedStartDay} → ${parsedEndDay} (bln berikut)`
                          : `Setiap tgl ${parsedStartDay} – ${parsedEndDay}`
                        : `Setiap tanggal ${parsedStartDay}`}
                    </span>
                  </div>
                  <div className="flex flex-col gap-2.5">
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <span className="block text-[10.5px] font-semibold text-slate-500 mb-1">
                          Dari Tanggal *
                        </span>
                        <input
                          type="number"
                          min={1}
                          max={31}
                          required
                          placeholder="-"
                          value={dayOfMonth}
                          onChange={(e) => {
                            const raw = e.target.value;
                            if (!raw) {
                              setDayOfMonth('');
                              return;
                            }
                            const v = parseInt(raw, 10);
                            if (!Number.isNaN(v)) {
                              setDayOfMonth(
                                String(Math.max(1, Math.min(31, v)))
                              );
                            }
                          }}
                          className="w-full px-3.5 py-2 text-sm font-mono font-bold text-center border border-slate-200 rounded-2xl focus:outline-none focus:ring-2 focus:ring-[#38bdf8]/25 focus:border-[#38bdf8] bg-slate-50/60 focus:bg-white text-slate-900 placeholder:text-slate-300"
                        />
                      </div>

                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <span className="text-[10.5px] font-semibold text-slate-500">
                            Sampai Tanggal
                          </span>
                          {endDayOfMonth ? (
                            <button
                              type="button"
                              onClick={() => setEndDayOfMonth('')}
                              className="text-[10px] font-bold text-[#0ea5e9] hover:text-[#0284c7] cursor-pointer"
                            >
                              Reset
                            </button>
                          ) : (
                            <span className="text-[10px] text-slate-400">
                              Opsional
                            </span>
                          )}
                        </div>
                        <input
                          type="number"
                          min={1}
                          max={31}
                          placeholder="-"
                          value={endDayOfMonth}
                          onChange={(e) => {
                            const raw = e.target.value;
                            if (!raw) {
                              setEndDayOfMonth('');
                              return;
                            }
                            const v = parseInt(raw, 10);
                            if (!Number.isNaN(v)) {
                              setEndDayOfMonth(
                                String(Math.max(1, Math.min(31, v)))
                              );
                            }
                          }}
                          className="w-full px-3.5 py-2 text-sm font-mono font-bold text-center border border-slate-200 rounded-2xl focus:outline-none focus:ring-2 focus:ring-[#38bdf8]/25 focus:border-[#38bdf8] bg-slate-50/60 focus:bg-white text-slate-900 placeholder:text-slate-300"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {[1, 3, 5, 10, 15, 25, 28].map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => {
                            setDayOfMonth(String(preset));
                            setEndDayOfMonth('');
                          }}
                          className={`px-2.5 py-1 rounded-xl text-[11px] font-bold font-mono cursor-pointer transition-colors ${
                            parsedStartDay === preset && !parsedEndDay
                              ? 'bg-[#38bdf8] text-white shadow-2xs'
                              : 'bg-slate-100 hover:bg-slate-200/70 text-slate-700'
                          }`}
                        >
                          Tgl {preset}
                        </button>
                      ))}
                      {[
                        { start: 1, end: 5 },
                        { start: 3, end: 7 },
                        { start: 25, end: 30 },
                      ].map((rng) => (
                        <button
                          key={`${rng.start}-${rng.end}`}
                          type="button"
                          onClick={() => {
                            setDayOfMonth(String(rng.start));
                            setEndDayOfMonth(String(rng.end));
                          }}
                          className={`px-2.5 py-1 rounded-xl text-[11px] font-bold font-mono cursor-pointer transition-colors ${
                            parsedStartDay === rng.start && parsedEndDay === rng.end
                              ? 'bg-[#38bdf8] text-white shadow-2xs'
                              : 'bg-sky-50 hover:bg-sky-100 text-[#0284c7]'
                          }`}
                        >
                          Tgl {rng.start}–{rng.end}
                        </button>
                      ))}
                    </div>
                  </div>
                  {((parsedStartDay !== undefined && parsedStartDay >= 29) ||
                    (parsedEndDay !== undefined && parsedEndDay >= 29)) && (
                    <p className="text-[11px] text-amber-600 mt-1.5">
                      Pada bulan yang jumlah harinya lebih sedikit (misalnya Februari), jadwal otomatis disesuaikan ke tanggal terakhir bulan tersebut.
                    </p>
                  )}
                </div>

                {/* Outline & Department */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="text-xs font-bold text-slate-800 mb-1.5 block">
                      Outline *
                    </label>
                    <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-2xl">
                      {(['Work', 'Improvement', 'Buy'] as const).map((ot) => (
                        <button
                          key={ot}
                          type="button"
                          onClick={() => handleSwitchOutline(ot)}
                          className={`flex-1 px-2 py-1.5 rounded-xl text-[11px] font-bold transition-all cursor-pointer ${
                            outline === ot
                              ? 'bg-white text-slate-900 shadow-2xs'
                              : 'text-slate-500 hover:text-slate-800'
                          }`}
                        >
                          {ot}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="text-xs font-bold text-slate-800 mb-1.5 flex items-center gap-1.5">
                      <Building2 className="w-3.5 h-3.5 text-[#0ea5e9]" />
                      <span>Departemen *</span>
                    </label>
                    <select
                      value={department}
                      onChange={(e) => setDepartment(e.target.value)}
                      className="w-full px-3.5 py-2.5 text-xs font-semibold border border-slate-200 rounded-2xl focus:outline-none focus:ring-2 focus:ring-[#38bdf8]/25 focus:border-[#38bdf8] bg-slate-50/60 focus:bg-white text-slate-800"
                    >
                      {outlineDepartments.map((d) => (
                        <option key={d.id} value={d.name}>
                          {d.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Jam Mulai & Jam Selesai */}
                <div className="grid grid-cols-2 gap-3.5">
                  <div>
                    <label className="text-xs font-bold text-slate-800 mb-1.5 flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-[#0ea5e9]" />
                      <span>Jam Mulai</span>
                    </label>
                    <input
                      type="time"
                      required
                      value={startTime}
                      onChange={(e) => setStartTime(e.target.value)}
                      className="w-full px-3.5 py-2.5 text-xs border border-slate-200 rounded-2xl focus:outline-none focus:ring-2 focus:ring-[#38bdf8]/25 focus:border-[#38bdf8] bg-slate-50/60 focus:bg-white text-slate-800"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-bold text-slate-800 mb-1.5 flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-slate-400" />
                      <span>Jam Selesai</span>
                    </label>
                    <input
                      type="time"
                      required
                      value={endTime}
                      onChange={(e) => setEndTime(e.target.value)}
                      className="w-full px-3.5 py-2.5 text-xs border border-slate-200 rounded-2xl focus:outline-none focus:ring-2 focus:ring-[#38bdf8]/25 focus:border-[#38bdf8] bg-slate-50/60 focus:bg-white text-slate-800"
                    />
                  </div>
                </div>

                {/* Description */}
                <div>
                  <label className="block text-xs font-bold text-slate-800 mb-1.5">
                    Catatan / Deskripsi
                  </label>
                  <textarea
                    rows={2}
                    maxLength={TASK_FIELD_LIMITS.DESCRIPTION_MAX}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Langkah-langkah atau detail pekerjaan rutin..."
                    className="w-full px-3.5 py-2.5 text-xs border border-slate-200 rounded-2xl focus:outline-none focus:ring-2 focus:ring-[#38bdf8]/25 focus:border-[#38bdf8] bg-slate-50/60 focus:bg-white text-slate-800 resize-none"
                  />
                </div>

                {/* Toggles */}
                <div className="space-y-2 pt-1">
                  <label className="flex items-center justify-between p-3 rounded-2xl bg-slate-50 border border-slate-100 cursor-pointer">
                    <div>
                      <span className="font-bold text-slate-800 block">
                        Aktifkan Otomatis Setiap Bulan
                      </span>
                      <span className="text-[11px] text-slate-500">
                        Task akan dibuat otomatis ketika memasuki bulan baru
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      checked={isActive}
                      onChange={(e) => setIsActive(e.target.checked)}
                      className="w-4 h-4 accent-[#0ea5e9] cursor-pointer"
                    />
                  </label>

                  {isActive && (
                    <label className="flex items-center justify-between p-3 rounded-2xl bg-sky-50/60 border border-sky-100 cursor-pointer">
                      <div>
                        <span className="font-bold text-[#0369a1] block">
                          Langsung Jadwalkan untuk {targetMonthLabel}
                        </span>
                        <span className="text-[11px] text-sky-700/80">
                          {parsedStartDay !== undefined ? (
                            <>
                              Buat task di kalender pada{' '}
                              {buildRecurringTaskDateISO(targetMonth, parsedStartDay)}
                              {parsedEndDay
                                ? ` → ${buildRecurringTaskEndDateISO(targetMonth, parsedStartDay, parsedEndDay)}`
                                : ''}
                            </>
                          ) : (
                            'Isi tanggal terlebih dahulu untuk menjadwalkan di kalender'
                          )}
                        </span>
                      </div>
                      <input
                        type="checkbox"
                        checked={generateImmediately}
                        onChange={(e) =>
                          setGenerateImmediately(e.target.checked)
                        }
                        className="w-4 h-4 accent-[#0ea5e9] cursor-pointer"
                      />
                    </label>
                  )}
                </div>
              </div>

              {/* Footer */}
              <div className="px-5 sm:px-6 py-3.5 border-t border-slate-100 bg-slate-50/70 flex items-center justify-end gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setIsFormOpen(false)}
                  className="px-4 py-2.5 rounded-full text-xs font-bold text-slate-600 hover:bg-slate-200/60 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="flex items-center gap-1.5 px-5 py-2.5 rounded-full text-xs font-bold bg-[#38bdf8] hover:bg-[#0ea5e9] text-white shadow-md shadow-sky-500/25 transition-all active:scale-95 cursor-pointer"
                >
                  <CheckCircle2 className="w-3.5 h-3.5 stroke-[2.5]" />
                  <span>
                    {editingTemplate ? 'Simpan Perubahan' : 'Simpan Task Rutin'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default RecurringTasksView;
