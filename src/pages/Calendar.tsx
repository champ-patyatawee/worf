import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { invoke } from "@tauri-apps/api/core";
import { AlertCircle } from "lucide-react";
import { CalendarHeader } from "../components/calendar/CalendarHeader";
import { MonthGrid } from "../components/calendar/MonthGrid";
import type { Board, Task } from "../types";

const priorityColors: Record<string, string> = {
  high: "#DC2626",
  medium: "#D97706",
  low: "#6B7280",
};

function dateToISO(date: Date) {
  return date.toISOString().split("T")[0];
}

export function Calendar() {
  const navigate = useNavigate();
  const [currentDate, setCurrentDate] = useState<Date>(() => new Date());
  const [tasks, setTasks] = useState<Task[]>([]);
  const [boards, setBoards] = useState<Board[]>([]);
  const [selectedDate, setSelectedDate] = useState<string | null>(() => dateToISO(new Date()));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const year = currentDate.getFullYear();
  const month = currentDate.getMonth();

  useEffect(() => {
    let cancelled = false;
    const loadMonth = async () => {
      setLoading(true);
      setError(null);
      try {
        const monthStr = String(month + 1).padStart(2, "0");
        const startDate = `${year}-${monthStr}-01`;
        const lastDay = new Date(year, month + 1, 0).getDate();
        const endDate = `${year}-${monthStr}-${String(lastDay).padStart(2, "0")}`;
        const monthTasks = await invoke<Task[]>("list_tasks_by_date_range", {
          startDate,
          endDate,
          boardId: null,
        });
        if (!cancelled) setTasks(monthTasks);
      } catch (err) {
        console.error("Failed to load calendar tasks", err);
        if (!cancelled) setError(String(err));
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    loadMonth();
    return () => {
      cancelled = true;
    };
  }, [year, month]);

  useEffect(() => {
    let cancelled = false;
    const loadBoards = async () => {
      try {
        const allBoards = await invoke<Board[]>("list_boards");
        if (!cancelled) setBoards(allBoards);
      } catch (err) {
        console.error("Failed to load calendar boards", err);
      }
    };
    loadBoards();
    return () => {
      cancelled = true;
    };
  }, []);

  const boardNames = new Map<string, string>();
  for (const board of boards) boardNames.set(board.id, board.name);

  const todayStr = dateToISO(new Date());
  const selectedTasks = tasks.filter((task) => task.due_date === selectedDate);

  const handlePrevMonth = () => {
    setCurrentDate((prev) => new Date(prev.getFullYear(), prev.getMonth() - 1, 1));
  };

  const handleNextMonth = () => {
    setCurrentDate((prev) => new Date(prev.getFullYear(), prev.getMonth() + 1, 1));
  };

  const handleToday = () => {
    setCurrentDate(new Date());
    setSelectedDate(todayStr);
  };

  const handleTaskClick = (task: Task) => {
    navigate(`/project/${task.board_id}`, { state: { openTaskId: task.id } });
  };

  const formattedSelectedDate = selectedDate
    ? new Date(`${selectedDate}T00:00:00`).toLocaleDateString("en-US", {
        weekday: "short",
        month: "short",
        day: "numeric",
      })
    : "";

  return (
    <div
      className="flex flex-col flex-1 min-h-0 overflow-hidden"
      style={{ backgroundColor: "var(--color-bg-secondary)" }}
    >
      <CalendarHeader
        currentDate={currentDate}
        onPrevMonth={handlePrevMonth}
        onNextMonth={handleNextMonth}
        onToday={handleToday}
      />
      <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
        {loading && tasks.length === 0 ? (
          <div className="flex-1 flex items-center justify-center">
            <div
              className="animate-spin rounded-full h-7 w-7 border-2"
              style={{
                borderColor: "var(--color-text-tertiary)",
                borderTopColor: "transparent",
              }}
            />
          </div>
        ) : tasks.length === 0 ? (
          <div className="flex-1 flex items-center justify-center p-4">
            <p className="text-sm font-bold" style={{ color: "var(--color-text-tertiary)" }}>
              {error || "No tasks with due dates this month"}
            </p>
          </div>
        ) : (
          <MonthGrid
            year={year}
            month={month}
            tasks={tasks}
            boards={boards.map((board) => ({ id: board.id, name: board.name }))}
            onTaskClick={handleTaskClick}
            onDaySelect={(dateStr) => setSelectedDate(dateStr)}
            selectedDate={selectedDate}
          />
        )}
        <div
          className="flex-shrink-0 border-t-2"
          style={{ borderColor: "var(--color-border-primary)", backgroundColor: "var(--color-bg-secondary)" }}
        >
          <div className="px-6 pt-3 pb-1">
            <h2 className="text-xs font-extrabold uppercase tracking-wider" style={{ color: "var(--color-text-secondary)" }}>
              {selectedDate ? `Tasks for ${formattedSelectedDate}` : "Tasks"}
            </h2>
          </div>
          <div className="max-h-44 overflow-y-auto px-6 pb-4">
            {selectedTasks.length === 0 ? (
              <p className="text-sm font-bold" style={{ color: "var(--color-text-tertiary)" }}>
                No tasks due on this date
              </p>
            ) : (
              <ul className="space-y-2">
                {selectedTasks.map((task) => (
                  <li key={task.id}>
                    <button
                      onClick={() => handleTaskClick(task)}
                      className="w-full flex items-center gap-2.5 px-3 py-2 text-left rounded-[var(--radius-md)] border-2 transition-all hover:-translate-x-0.5 hover:-translate-y-0.5 hover:shadow-[2px_2px_0px_#0D0D0D] active:translate-x-0 active:translate-y-0 active:shadow-none"
                      style={{
                        backgroundColor: "var(--color-bg-primary)",
                        borderColor: "var(--color-border-primary)",
                      }}
                    >
                      <span
                        className="w-2.5 h-2.5 rounded-full flex-shrink-0"
                        style={{ backgroundColor: priorityColors[task.priority] || "#6B7280" }}
                      />
                      <span className="flex-1 truncate text-sm font-bold" style={{ color: "var(--color-text-primary)" }}>
                        {task.title}
                      </span>
                      <span className="text-xs font-bold flex-shrink-0" style={{ color: "var(--color-text-secondary)" }}>
                        {boardNames.get(task.board_id) || "Unknown board"}
                      </span>
                      {task.due_date && task.due_date < todayStr && (
                        <span className="flex items-center gap-1 text-xs font-bold flex-shrink-0" style={{ color: "var(--color-error)" }}>
                          <AlertCircle className="h-3.5 w-3.5" />
                          Overdue
                        </span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
