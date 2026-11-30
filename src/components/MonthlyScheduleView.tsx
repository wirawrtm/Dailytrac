import React from 'react';
import { Clock, CheckCircle2, Repeat } from 'lucide-react';
import { TaskEvent, ViewMode, DepartmentItem } from '../types';
import { DEFAULT_DEPARTMENTS } from '../data/initialData';
import { COLOR_THEMES, getTaskDepartmentTheme } from '../utils/themeStyles';
import { 
  generateMonthGrid, 
  DAYS_SHORT, 
  formatDateToISO 
} from '../utils/dateUtils';

const isEventOnDate = (ev: TaskEvent, targetIso: string): boolean => {
  const start = ev.date;
  if (!start) return false;
  const end = ev.dueDate && ev.dueDate >= start ? ev.dueDate : start;
  return (start <= targetIso && end >= targetIso) || ev.dueDate === targetIso;
};

interface MonthlyScheduleViewProps {
  selectedDate: Date;
  onSelectDate: (date: Date) => void;
  onChangeView?: (view: ViewMode) => void;
  events: TaskEvent[];
  departments?: DepartmentItem[];
  onOpenCreateModal: (defaultDate?: string) => void;
  onSelectEvent: (event: TaskEvent) => void;
}

export const MonthlyScheduleView: React.FC<MonthlyScheduleViewProps> = ({
  selectedDate,
  onSelectDate,
  events,
  departments = DEFAULT_DEPARTMENTS,
  onSelectEvent,
}) => {
  const monthGrid = generateMonthGrid(selectedDate, selectedDate);
  const selectedIso = formatDateToISO(selectedDate);

  return (
    <div className="flex-1 flex flex-col min-w-0 bg-white max-md:overflow-visible max-md:pb-28 md:overflow-hidden select-none">

      {/* Week days labels */}
      <div className="grid grid-cols-7 border-b border-slate-100 text-center py-2.5 bg-slate-50/50 shrink-0">
        {DAYS_SHORT.map((day, idx) => (
          <div key={idx} className="text-xs font-bold text-slate-400">
            {day}
          </div>
        ))}
      </div>

      {/* Days Grid */}
      <div className="md:flex-1 grid grid-cols-7 auto-rows-fr md:overflow-y-auto">
        {monthGrid.map((item, idx) => {
          const isSelected = item.iso === selectedIso;
          const dayEvents = events.filter((e) => isEventOnDate(e, item.iso));

          return (
            <div
              key={idx}
              onClick={() => {
                onSelectDate(item.date);
              }}
              className={`min-h-[72px] sm:min-h-[96px] p-1 sm:p-2 border-b border-r border-slate-100 flex flex-col justify-between transition-colors cursor-pointer group ${
                isSelected
                  ? 'bg-sky-50/40 ring-1 ring-inset ring-[#38bdf8]'
                  : item.isCurrentMonth
                  ? 'bg-white hover:bg-slate-50/40'
                  : 'bg-slate-50/30 text-slate-300'
              }`}
            >
              <div className="flex items-center justify-between">
                <span
                  className={`text-[11px] sm:text-xs font-bold w-5 h-5 sm:w-6 sm:h-6 rounded-full flex items-center justify-center ${
                    isSelected
                      ? 'bg-[#38bdf8] text-white shadow-2xs'
                      : item.isCurrentMonth
                      ? 'text-slate-800'
                      : 'text-slate-300'
                  }`}
                >
                  {item.dayNumber}
                </span>

                {dayEvents.length > 0 && (
                  <span className="text-[9px] sm:text-[10px] font-semibold text-slate-400 font-mono">
                    {dayEvents.length}
                  </span>
                )}
              </div>

              {/* Event indicators / pills */}
              <div className="flex flex-col gap-0.5 sm:gap-1 mt-1 overflow-hidden">
                {dayEvents.slice(0, 2).map((ev) => {
                  const deptTheme = COLOR_THEMES[getTaskDepartmentTheme(ev, departments)] || COLOR_THEMES.indigo;
                  return (
                    <div
                      key={ev.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectEvent(ev);
                      }}
                      className={`px-1 sm:px-2 py-0.5 rounded text-[10px] sm:text-xs font-semibold border transition-opacity flex items-start justify-between gap-1 ${deptTheme.bg} ${deptTheme.text} ${deptTheme.border} ${deptTheme.hoverBg}`}
                      title={ev.isRecurring ? `${ev.title} (Task Rutin)` : ev.title}
                    >
                      <span className="break-words whitespace-normal leading-tight flex items-center gap-1 min-w-0">
                        {ev.isRecurring && (
                          <Repeat className="w-2.5 h-2.5 shrink-0 opacity-80" />
                        )}
                        <span className="break-words whitespace-normal">{ev.title}</span>
                      </span>
                      {ev.status === 'completed' && (
                        <CheckCircle2 className="w-3 h-3 text-emerald-600 shrink-0 stroke-[2.5] mt-0.5" />
                      )}
                    </div>
                  );
                })}
                {dayEvents.length > 2 && (
                  <span className="text-[9px] font-medium text-slate-400 pl-0.5 sm:pl-1">
                    +{dayEvents.length - 2}
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
