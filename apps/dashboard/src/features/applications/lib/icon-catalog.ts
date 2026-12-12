import {
  HouseIcon,
  AppWindowIcon,
  GlobeIcon,
  LinkIcon,
  BookmarkIcon,
  StarIcon,
  LayoutDashboardIcon,
  CompassIcon,
  BookOpenIcon,
  GraduationCapIcon,
  LibraryIcon,
  FileTextIcon,
  NotebookIcon,
  PencilIcon,
  PresentationIcon,
  ClipboardListIcon,
  CloudIcon,
  HardDriveIcon,
  FolderIcon,
  ArchiveIcon,
  DatabaseIcon,
  ServerIcon,
  BoxesIcon,
  NetworkIcon,
  MonitorIcon,
  TerminalIcon,
  CodeIcon,
  GitBranchIcon,
  CpuIcon,
  SettingsIcon,
  KeyRoundIcon,
  ShieldCheckIcon,
  UsersIcon,
  UserIcon,
  CalendarIcon,
  ClockIcon,
  MessageCircleIcon,
  BellIcon,
  MegaphoneIcon,
  VideoIcon,
  ImageIcon,
  CameraIcon,
  MusicIcon,
  PlayIcon,
  ChartBarIcon,
  ActivityIcon,
  FlaskConicalIcon,
  MicroscopeIcon,
} from "lucide-react";

export const presetIcons = {
  HouseIcon,
  AppWindowIcon,
  GlobeIcon,
  LinkIcon,
  BookmarkIcon,
  StarIcon,
  LayoutDashboardIcon,
  CompassIcon,
  BookOpenIcon,
  GraduationCapIcon,
  LibraryIcon,
  FileTextIcon,
  NotebookIcon,
  PencilIcon,
  PresentationIcon,
  ClipboardListIcon,
  CloudIcon,
  HardDriveIcon,
  FolderIcon,
  ArchiveIcon,
  DatabaseIcon,
  ServerIcon,
  BoxesIcon,
  NetworkIcon,
  MonitorIcon,
  TerminalIcon,
  CodeIcon,
  GitBranchIcon,
  CpuIcon,
  SettingsIcon,
  KeyRoundIcon,
  ShieldCheckIcon,
  UsersIcon,
  UserIcon,
  CalendarIcon,
  ClockIcon,
  MessageCircleIcon,
  BellIcon,
  MegaphoneIcon,
  VideoIcon,
  ImageIcon,
  CameraIcon,
  MusicIcon,
  PlayIcon,
  ChartBarIcon,
  ActivityIcon,
  FlaskConicalIcon,
  MicroscopeIcon,
};

export const presetByName = (name: string) =>
  Object.hasOwn(presetIcons, name) ? presetIcons[name as keyof typeof presetIcons] : undefined;

export type CatalogIcon = {
  name: string;
  label: string;
  search: string;
  data: typeof presetIcons.HouseIcon;
};
export const catalog: CatalogIcon[] = Object.entries(presetIcons).map(([name, data]) => ({
  name,
  data,
  label: words(name.slice(0, -4)),
  search: name.toLowerCase(),
}));
/** `ArrowDown01` → `arrow down 01`, the accessible name of a glyph. */
export function words(name: string): string {
  return name
    .replace(/([a-z])([A-Z0-9])/g, "$1 $2")
    .replace(/([0-9])([A-Za-z])/g, "$1 $2")
    .toLowerCase();
}

/** Every word of the query must appear in one of the glyph's name (spaces ignored inside them). */
export function searchCatalog(icons: readonly CatalogIcon[], query: string): CatalogIcon[] {
  const terms = query
    .toLowerCase()
    .split(/[\s,]+/)
    .map((term) => term.replace(/[^a-z0-9]/g, ""))
    .filter(Boolean);
  if (!terms.length) return [...icons];
  return icons.filter((icon) => terms.every((term) => icon.search.includes(term)));
}

/** Where a key moves the active cell of a grid with `columns` per row; null when it does not. */
export function moveInGrid(
  key: string,
  index: number,
  count: number,
  columns: number,
  pageRows: number,
): number | null {
  if (!count) return null;
  const clamp = (value: number) => Math.min(count - 1, Math.max(0, value));
  switch (key) {
    case "ArrowRight":
      return clamp(index + 1);
    case "ArrowLeft":
      return clamp(index - 1);
    case "ArrowDown":
      return clamp(index + columns);
    case "ArrowUp":
      return clamp(index - columns);
    case "PageDown":
      return clamp(index + columns * pageRows);
    case "PageUp":
      return clamp(index - columns * pageRows);
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return null;
  }
}
