import { LayoutDashboard, Columns3, Bot, StickyNote, Target, CalendarDays } from "lucide-react";
import type { ComponentType } from "react";

export interface NavTabMeta {
  id: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
  path: string;
}

export const NAV_TABS: NavTabMeta[] = [
  { id: "dashboard", label: "Dashboard", icon: LayoutDashboard, path: "/" },
  { id: "notes", label: "Notes", icon: StickyNote, path: "/notes" },
  { id: "projects", label: "Projects", icon: Columns3, path: "/project" },
  { id: "okr", label: "OKRs", icon: Target, path: "/okr" },
  { id: "calendar", label: "Calendar", icon: CalendarDays, path: "/calendar" },
  { id: "ai-chat", label: "AI Chat", icon: Bot, path: "/ai-chat" },
];

export const DEFAULT_NAV_ORDER = NAV_TABS.map((t) => t.id);

export function getDefaultNavOrder(): string[] {
  return [...DEFAULT_NAV_ORDER];
}
