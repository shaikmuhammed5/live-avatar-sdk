import "./style.css";
import "live-avatar-sdk/element";
import { CATEGORY_NAMES, DEFAULT_AVATAR_BASE, REGION_NAMES, avatarThumbnailUrl, listAvatars, type AvatarInfo } from "live-avatar-sdk";
import { normalizeBase, portraitUrl } from "./base";
import { REGION_ORDER, toAvatarFilter, type StudioFilter } from "./filter";
import { setupLipTest } from "./lip-test";
import { snippets, type Snippets } from "./snippets";

type Tab = keyof Snippets;
type Option<T extends string> = readonly [value: T, label: string];

interface State {
  readonly filter: StudioFilter;
  readonly selected: AvatarInfo;
  readonly tab: Tab;
}

const AVATAR_BASE = normalizeBase(__DEV_AVATAR_BASE__ || import.meta.env.VITE_AVATAR_BASE || DEFAULT_AVATAR_BASE);
const PREVIEW_SIZE = 384;
const COPIED_MS = 1600;

const GENDERS: readonly Option<StudioFilter["gender"]>[] = [
  ["all", "All"],
  ["female", "Female"],
  ["male", "Male"],
];
const REGIONS: readonly Option<StudioFilter["region"]>[] = [["all", "All"], ...REGION_ORDER.map((r) => [r, REGION_NAMES[r]] as const)];
const CATEGORIES: readonly Option<StudioFilter["category"]>[] = [
  ["all", "All"],
  ["real", CATEGORY_NAMES.real],
  ["stylized", CATEGORY_NAMES.stylized],
];
const TABS: readonly Option<Tab>[] = [
  ["js", "JS"],
  ["html", "HTML"],
  ["react", "React"],
];

const byId = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const ui = {
  gender: byId("gender-filter"),
  region: byId("region-filter"),
  category: byId("category-filter"),
  count: byId("count"),
  grid: byId<HTMLUListElement>("grid"),
  empty: byId("empty"),
  preview: byId("preview"),
  live: byId("live"),
  previewError: byId("preview-error"),
  name: byId("name"),
  id: byId("avatar-id"),
  tabs: byId("tabs"),
  copy: byId<HTMLButtonElement>("copy"),
  code: byId("snippet-code"),
};

let state: State = {
  filter: { gender: "all", region: "all", category: "all" },
  selected: listAvatars()[0] as AvatarInfo,
  tab: "js",
};
let copyTimer: ReturnType<typeof setTimeout> | undefined;
/** True once the live avatar has drawn; from then on the still placeholder must not sit under its transparent canvas. */
let liveShown = false;

/** The still portrait shows only until the live avatar first draws, never behind a moving head. */
function setPlaceholder(id: string | null): void {
  ui.preview.style.backgroundImage = id ? `url("${portraitUrl(id, AVATAR_BASE)}")` : "";
}

function update(patch: Partial<State>): void {
  const prev = state;
  state = { ...prev, ...patch };
  if (state.filter !== prev.filter) renderBrowse();
  if (state.selected !== prev.selected) renderSelection();
  if (state.selected !== prev.selected || state.tab !== prev.tab) renderCode();
}

function segmented<T extends string>(host: HTMLElement, label: string, options: readonly Option<T>[], pick: (value: T) => void): void {
  const heading = document.createElement("span");
  heading.className = "filter-label";
  heading.id = `${host.id}-label`;
  heading.textContent = label;
  const group = document.createElement("div");
  group.className = "segmented";
  group.setAttribute("role", "group");
  group.setAttribute("aria-labelledby", heading.id);
  group.append(
    ...options.map(([value, text]) => {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.value = value;
      button.textContent = text;
      button.addEventListener("click", () => pick(value));
      return button;
    }),
  );
  host.replaceChildren(heading, group);
}

function markPressed(host: HTMLElement, value: string): void {
  host.querySelectorAll<HTMLButtonElement>("button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.value === value)));
}

function card(avatar: AvatarInfo): HTMLLIElement {
  const img = document.createElement("img");
  Object.assign(img, { src: avatarThumbnailUrl(avatar.id, AVATAR_BASE), alt: "", loading: "lazy", decoding: "async", width: 160, height: 160 });
  const name = document.createElement("span");
  name.className = "card-name";
  name.textContent = avatar.name;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "card";
  button.dataset.id = avatar.id;
  button.append(img, name);
  button.addEventListener("click", () => update({ selected: avatar }));
  const item = document.createElement("li");
  item.append(button);
  return item;
}

function renderBrowse(): void {
  markPressed(ui.gender, state.filter.gender);
  markPressed(ui.region, state.filter.region);
  markPressed(ui.category, state.filter.category);
  const avatars = listAvatars(toAvatarFilter(state.filter));
  ui.count.textContent = `${avatars.length} ${avatars.length === 1 ? "avatar" : "avatars"}`;
  ui.grid.replaceChildren(...avatars.map(card));
  ui.grid.hidden = avatars.length === 0;
  ui.empty.hidden = avatars.length !== 0;
  markSelected();
}

function markSelected(): void {
  ui.grid.querySelectorAll<HTMLButtonElement>(".card").forEach((b) => {
    if (b.dataset.id === state.selected.id) b.setAttribute("aria-current", "true");
    else b.removeAttribute("aria-current");
  });
}

function renderSelection(): void {
  const { id, name } = state.selected;
  markSelected();
  if (!liveShown) setPlaceholder(id);
  ui.previewError.hidden = true;
  ui.live.setAttribute("src", id);
  ui.name.textContent = name;
  ui.id.textContent = id;
}

function renderCode(): void {
  ui.tabs.querySelectorAll<HTMLButtonElement>("[role=tab]").forEach((tab) => {
    const active = tab.dataset.value === state.tab;
    tab.setAttribute("aria-selected", String(active));
    tab.tabIndex = active ? 0 : -1;
  });
  ui.code.textContent = snippets(state.selected.id)[state.tab];
  setCopyLabel("Copy");
}

function buildTabs(): void {
  ui.tabs.replaceChildren(
    ...TABS.map(([value, text]) => {
      const tab = document.createElement("button");
      tab.type = "button";
      tab.id = `tab-${value}`;
      tab.dataset.value = value;
      tab.textContent = text;
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-controls", "snippet");
      tab.addEventListener("click", () => update({ tab: value }));
      return tab;
    }),
  );
  ui.tabs.addEventListener("keydown", onTabKey);
}

function onTabKey(event: KeyboardEvent): void {
  const index = TABS.findIndex(([value]) => value === state.tab);
  const moves: Record<string, number> = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: TABS.length - 1 };
  const target = moves[event.key];
  if (target === undefined) return;
  event.preventDefault();
  const [value] = TABS[(target + TABS.length) % TABS.length] as Option<Tab>;
  update({ tab: value });
  byId(`tab-${value}`).focus();
}

function setCopyLabel(label: string): void {
  clearTimeout(copyTimer);
  ui.copy.textContent = label;
  ui.copy.dataset.state = label === "Copy" ? "" : label === "Copied" ? "done" : "failed";
}

async function copySnippet(): Promise<void> {
  try {
    await navigator.clipboard.writeText(snippets(state.selected.id)[state.tab]);
    setCopyLabel("Copied");
  } catch {
    setCopyLabel("Copy failed");
  }
  copyTimer = setTimeout(() => setCopyLabel("Copy"), COPIED_MS);
}

function fitPreview(): void {
  const scale = Math.min(1, ui.preview.clientWidth / PREVIEW_SIZE);
  ui.preview.style.setProperty("--preview-scale", String(scale));
}

function init(): void {
  segmented(ui.gender, "Gender", GENDERS, (gender) => update({ filter: { ...state.filter, gender } }));
  segmented(ui.region, "Region", REGIONS, (region) => update({ filter: { ...state.filter, region } }));
  segmented(ui.category, "Look", CATEGORIES, (category) => update({ filter: { ...state.filter, category } }));
  buildTabs();
  ui.live.setAttribute("avatar-base", AVATAR_BASE);
  ui.live.addEventListener("error", () => (ui.previewError.hidden = false));
  ui.live.addEventListener("ready", () => {
    ui.previewError.hidden = true;
    liveShown = true;
    setPlaceholder(null);
  });
  ui.copy.addEventListener("click", () => void copySnippet());
  new ResizeObserver(fitPreview).observe(ui.preview);
  setupLipTest({
    target: ui.live as Parameters<typeof setupLipTest>[0]["target"],
    sample: byId("lip-sample"),
    mic: byId("lip-mic"),
    file: byId("lip-file"),
    stop: byId("lip-stop"),
    status: byId("lip-status"),
  });
  renderBrowse();
  renderSelection();
  renderCode();
}

init();
