import React from 'react';
import { 
  CheckSquare, 
  Plus,
  LayoutDashboard,
  Clock,
  CalendarDays
} from 'lucide-react';
import { ViewMode } from '../types';

interface NavigationRailProps {
  currentView: ViewMode;
  onSelectView: (view: ViewMode) => void;
  onOpenSettings?: () => void;
  isFullscreen?: boolean;
  onOpenCreateModal?: () => void;
  isMobileHidden?: boolean;
}

export const NavigationRail: React.FC<NavigationRailProps> = ({
  currentView,
  onSelectView,
  isFullscreen = false,
  onOpenCreateModal,
}) => {
  return (
    <div className={`max-md:fixed max-md:z-30 max-md:inset-x-4 max-md:max-w-[440px] max-md:mx-auto max-md:flex max-md:items-center max-md:gap-2.5 max-md:pointer-events-none md:contents ${
      isFullscreen
        ? 'max-md:bottom-[calc(env(safe-area-inset-bottom,0px)+0.75rem)]'
        : 'max-md:bottom-[calc(env(safe-area-inset-bottom,0px)+1rem)]'
    }`}>
      <aside className={`pointer-events-auto order-1 md:w-[60px] md:h-full shrink-0 bg-white/35 md:bg-white/45 backdrop-blur-lg backdrop-saturate-150 flex flex-row md:flex-col items-center px-3 max-md:py-1.5 md:px-0 md:py-4 justify-around md:justify-start select-none max-md:flex-1 max-md:h-14 md:z-20 border-0 ${
        isFullscreen
          ? 'rounded-full shadow-xl shadow-slate-900/10 md:rounded-none md:shadow-none'
          : 'rounded-full shadow-xl shadow-slate-900/10 md:rounded-l-none md:rounded-r-[32px] md:shadow-xl'
      }`}>
        {/* Create Button & Navigation */}
        <div className="contents md:flex md:flex-col items-center md:gap-3.5">
          <button 
            onClick={onOpenCreateModal}
            title="Create New Task (+)"
            className="hidden md:flex group relative items-center justify-center w-9 h-9 rounded-2xl bg-linear-30 from-[#1d4ed8] via-[#0ea5e9] to-[#67e8f9] text-white shadow-md shadow-sky-500/30 hover:shadow-lg hover:scale-105 active:scale-95 transition-all duration-200 cursor-pointer shrink-0"
          >
            <Plus className="w-4 h-4 stroke-[2.75] text-white drop-shadow-xs transition-transform group-hover:rotate-90 duration-300" />
          </button>

          {/* Desktop Task Board button (positioned below Create Task) */}
          <button
            onClick={() => onSelectView('tasks')}
            title="Task Board"
            className={`hidden md:flex rounded-2xl items-center justify-center bg-linear-30 from-[#3730a3] via-[#7c3aed] to-[#e879f9] text-white transition-all duration-200 hover:scale-105 active:scale-95 cursor-pointer shrink-0 ${
              currentView === 'tasks'
                ? 'w-11 h-11 shadow-lg shadow-violet-500/45'
                : 'w-9 h-9 shadow-md shadow-violet-500/30 opacity-95 hover:opacity-100'
            }`}
          >
            <CheckSquare
              className={`drop-shadow-xs transition-all duration-200 ${
                currentView === 'tasks' ? 'w-5 h-5 stroke-[2.3]' : 'w-4 h-4 stroke-[2.2]'
              }`}
            />
          </button>

          {/* Separator below Task Board */}
          <div className="hidden md:block w-6 h-[1.5px] rounded-full bg-slate-300/75 my-1 shrink-0" />

          {/* Navigation Items (Calendar Group) */}
          <nav className="contents md:flex md:flex-col items-center md:gap-2">
            {/* Dashboard / Daily Calendar View */}
            <button
              onClick={() => onSelectView('daily')}
              title="Daily Schedule"
              className={`rounded-full md:rounded-2xl flex items-center justify-center transition-all duration-200 cursor-pointer shrink-0 ${
                currentView === 'daily'
                  ? 'w-11 h-11 bg-linear-30 from-[#1d4ed8] via-[#0ea5e9] to-[#67e8f9] text-white shadow-md shadow-sky-500/35 font-semibold'
                  : 'w-8 h-8 md:w-9 md:h-9 text-slate-600 hover:text-slate-900 hover:bg-white/40'
              }`}
            >
              <LayoutDashboard
                className={`transition-all duration-200 ${
                  currentView === 'daily' ? 'w-5 h-5 stroke-[2.3]' : 'w-4 h-4 stroke-[2]'
                }`}
              />
            </button>

            {/* Weekly Timeline */}
            <button
              onClick={() => onSelectView('weekly')}
              title="Weekly Timeline"
              className={`rounded-full md:rounded-2xl flex items-center justify-center transition-all duration-200 cursor-pointer shrink-0 ${
                currentView === 'weekly'
                  ? 'w-11 h-11 bg-linear-30 from-[#1d4ed8] via-[#0ea5e9] to-[#67e8f9] text-white shadow-md shadow-sky-500/35 font-semibold'
                  : 'w-8 h-8 md:w-9 md:h-9 text-slate-600 hover:text-slate-900 hover:bg-white/40'
              }`}
            >
              <Clock
                className={`transition-all duration-200 ${
                  currentView === 'weekly' ? 'w-5 h-5 stroke-[2.3]' : 'w-4 h-4 stroke-[2]'
                }`}
              />
            </button>

            {/* Monthly Calendar */}
            <button
              onClick={() => onSelectView('monthly')}
              title="Monthly Calendar"
              className={`rounded-full md:rounded-2xl flex items-center justify-center transition-all duration-200 cursor-pointer shrink-0 ${
                currentView === 'monthly'
                  ? 'w-11 h-11 bg-linear-30 from-[#1d4ed8] via-[#0ea5e9] to-[#67e8f9] text-white shadow-md shadow-sky-500/35 font-semibold'
                  : 'w-8 h-8 md:w-9 md:h-9 text-slate-600 hover:text-slate-900 hover:bg-white/40'
              }`}
            >
              <CalendarDays
                className={`transition-all duration-200 ${
                  currentView === 'monthly' ? 'w-5 h-5 stroke-[2.3]' : 'w-4 h-4 stroke-[2]'
                }`}
              />
            </button>
          </nav>
        </div>
      </aside>

      {/* Standalone Task Board Button on Mobile */}
      <button
        type="button"
        onClick={() => onSelectView('tasks')}
        title="Task Board"
        className={`md:hidden order-2 pointer-events-auto flex items-center justify-center w-14 h-14 rounded-full bg-linear-30 from-[#3730a3] via-[#7c3aed] to-[#e879f9] text-white transition-all duration-200 hover:scale-105 active:scale-95 cursor-pointer shrink-0 ${
          currentView === 'tasks'
            ? 'shadow-xl shadow-violet-500/45 scale-105'
            : 'shadow-xl shadow-violet-500/30'
        }`}
      >
        <CheckSquare className="w-5 h-5 stroke-[2.2] drop-shadow-xs" />
      </button>

      {/* Standalone Create New Task (+) Button on Mobile Right */}
      <button
        type="button"
        onClick={onOpenCreateModal}
        title="Create New Task (+)"
        className="md:hidden order-3 pointer-events-auto group relative flex items-center justify-center w-14 h-14 rounded-full bg-linear-30 from-[#1d4ed8] via-[#0ea5e9] to-[#67e8f9] text-white shadow-xl shadow-sky-500/35 hover:scale-105 active:scale-95 transition-all duration-200 cursor-pointer shrink-0"
      >
        <Plus className="w-5 h-5 stroke-[2.75] text-white drop-shadow-xs transition-transform group-hover:rotate-90 duration-300" />
      </button>
    </div>
  );
};

export default NavigationRail;
