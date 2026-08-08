import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";

// ── Mock Tauri invoke (hoisted by Vitest before imports) ──
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

import { invoke } from "@tauri-apps/api/core";
import { Calendar } from "../pages/Calendar";

// ═══════════════════════════════════════════════════════════════════════════════
// Mock Data
// ═══════════════════════════════════════════════════════════════════════════════

const today = new Date().toISOString().split("T")[0];
const now = new Date().toISOString();

const mockTasks = [
  {
    id: "t1",
    title: "Ship calendar view",
    description: null,
    priority: "high",
    status: "todo",
    position: 1,
    board_id: "b1",
    sprint_id: null,
    due_date: today,
    created_at: now,
    updated_at: now,
  },
  {
    id: "t2",
    title: "Write release notes",
    description: null,
    priority: "low",
    status: "todo",
    position: 2,
    board_id: "b1",
    sprint_id: null,
    due_date: today,
    created_at: now,
    updated_at: now,
  },
];

const mockBoards = [
  {
    id: "b1",
    name: "Product",
    slug: "product",
    description: null,
    board_type: "sprint",
    created_at: now,
    updated_at: now,
  },
];

// ═══════════════════════════════════════════════════════════════════════════════
// Setup / Teardown
// ═══════════════════════════════════════════════════════════════════════════════

function defaultInvoke(cmd: string, _args?: any) {
  if (cmd === "list_tasks_by_date_range") {
    return Promise.resolve(mockTasks);
  }
  if (cmd === "list_boards") {
    return Promise.resolve(mockBoards);
  }
  return Promise.resolve([]);
}

beforeEach(() => {
  vi.clearAllMocks();
  cleanup();
  vi.mocked(invoke).mockImplementation(defaultInvoke);
});

afterEach(() => {
  cleanup();
});

// ═══════════════════════════════════════════════════════════════════════════════
// Tests
// ═══════════════════════════════════════════════════════════════════════════════

describe("Calendar page", () => {
  it("renders the month header and loads tasks across all boards", async () => {
    render(
      <MemoryRouter initialEntries={["/calendar"]}>
        <Routes>
          <Route path="/calendar" element={<Calendar />} />
        </Routes>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith(
        "list_tasks_by_date_range",
        expect.objectContaining({
          startDate: expect.stringMatching(/^\d{4}-\d{2}-01$/),
          endDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
          boardId: null,
        })
      );
    });
    expect(invoke).toHaveBeenCalledWith("list_boards");

    const expectedHeader = new Date().toLocaleDateString("en-US", {
      month: "long",
      year: "numeric",
    });
    await waitFor(() => {
      const heading = screen.getByRole("heading", { level: 1 });
      expect(heading.textContent).toBe(expectedHeader);
    });

    const taskMatches = await screen.findAllByText("Ship calendar view");
    expect(taskMatches.length).toBeGreaterThanOrEqual(1);

    const boardMatches = screen.getAllByText("Product");
    expect(boardMatches.length).toBeGreaterThanOrEqual(1);

    expect(screen.queryByText("No tasks with due dates this month")).toBeNull();
    expect(screen.queryByText("No tasks due on this date")).toBeNull();

    const detailHeader = screen.getByText(/^Tasks for /);
    expect(detailHeader.textContent).toMatch(/^Tasks for /);
  });
});
