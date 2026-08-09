import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { createElement } from "react";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

import { navOrderStore } from "../stores/navOrderStore";
import { DEFAULT_NAV_ORDER } from "../data/navOrder";
import { IconSidebar } from "../components/layout/IconSidebar";

describe("navOrderStore", () => {
  beforeEach(() => {
    localStorage.clear();
    navOrderStore.resetToDefaults();
  });

  afterEach(() => {
    cleanup();
  });

  it("default order equals DEFAULT_NAV_ORDER", () => {
    expect(navOrderStore.order).toEqual(DEFAULT_NAV_ORDER);
    expect(navOrderStore.order).toEqual(["dashboard", "notes", "projects", "okr", "calendar", "ai-chat"]);
  });

  it("moveTab moves calendar to index 0", () => {
    navOrderStore.moveTab("calendar", "dashboard");
    expect(navOrderStore.order[0]).toBe("calendar");
    expect(navOrderStore.order.indexOf("dashboard")).toBe(1);
  });

  it("moveTab with null beforeId moves okr to the end", () => {
    navOrderStore.moveTab("okr", null);
    expect(navOrderStore.order[navOrderStore.order.length - 1]).toBe("okr");
    expect(navOrderStore.order.length).toBe(DEFAULT_NAV_ORDER.length);
  });

  it("resetToDefaults restores default order", () => {
    navOrderStore.moveTab("ai-chat", "dashboard");
    navOrderStore.moveTab("okr", null);
    expect(navOrderStore.order).not.toEqual(DEFAULT_NAV_ORDER);
    navOrderStore.resetToDefaults();
    expect(navOrderStore.order).toEqual(DEFAULT_NAV_ORDER);
  });

  it("persists the moved order to localStorage", () => {
    navOrderStore.moveTab("ai-chat", "calendar");
    const stored = JSON.parse(localStorage.getItem("nav-order")!);
    expect(stored).toEqual(navOrderStore.order);
    expect(stored).toEqual(["dashboard", "notes", "projects", "okr", "ai-chat", "calendar"]);
  });
});

describe("IconSidebar order", () => {
  beforeEach(() => {
    localStorage.clear();
    navOrderStore.resetToDefaults();
  });

  afterEach(() => {
    cleanup();
  });

  it("renders nav buttons in the stored order", () => {
    navOrderStore.moveTab("calendar", "dashboard");
    render(
      createElement(MemoryRouter, null, createElement(IconSidebar))
    );
    const buttons = screen.getAllByRole("button");
    const labels = buttons.slice(0, 6).map((b) => b.getAttribute("aria-label"));
    expect(labels).toEqual(["Calendar", "Dashboard", "Notes", "Projects", "OKRs", "AI Chat"]);
  });
});
