import { TOGGLE_HIDING, TOGGLE_TAB_PAUSE } from "../background/commands";
import { backupFileName, backupText, type BackupParseResult, type ParsedBackup } from "../storage/backup";
import { DEFAULT_SETTINGS, type HidingStyle, type PreviewKey, type Settings, type Snapshot } from "../storage/schema";
import { defaultStore, StorageError } from "../storage/store";
import { errorText } from "../ui/errors";
import { formatNumber, langTag, localize, msg, plural, text } from "../ui/i18n";
import { applyImport, backupErrorText, importPreview, readBackupFile, SETTING_NAMES, settingValueText, type BackupMessage, type ImportPreview, type SettingChange } from "./backup";
import { alreadyListed, BLUR_RANGE, displayOrder, ICON_MAX_RANGE, parseWholeNumber } from "./model";

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const errorLine = byId<HTMLParagraphElement>("error");
const enabled = byId<HTMLInputElement>("enabled");
const styles = [...document.querySelectorAll<HTMLInputElement>('input[name="style"]')];
const blurRow = byId<HTMLDivElement>("blur-row");
const blur = byId<HTMLInputElement>("blur");
const blurValue = byId<HTMLOutputElement>("blur-value");
const solidRow = byId<HTMLDivElement>("solid-row");
const solid = byId<HTMLInputElement>("solid");
const solidValue = byId<HTMLElement>("solid-value");
const solidReset = byId<HTMLButtonElement>("solid-reset");
const iconExemption = byId<HTMLInputElement>("icon-exemption");
const iconMax = byId<HTMLInputElement>("icon-max");
const iconMaxError = byId<HTMLParagraphElement>("icon-max-error");
const previewKey = byId<HTMLSelectElement>("preview-key");
const addForm = byId<HTMLFormElement>("add-form");
const exceptionInput = byId<HTMLInputElement>("exception-input");
const inputError = byId<HTMLParagraphElement>("input-error");
const exceptionCount = byId<HTMLParagraphElement>("exception-count");
const exceptionList = byId<HTMLUListElement>("exceptions");
const exportButton = byId<HTMLButtonElement>("export");
const importButton = byId<HTMLButtonElement>("import");
const importFile = byId<HTMLInputElement>("import-file");
const backupError = byId<HTMLParagraphElement>("backup-error");
const backupStatus = byId<HTMLParagraphElement>("backup-status");
const preview = byId<HTMLDivElement>("preview");

localize(document);
blur.min = String(BLUR_RANGE.min);
blur.max = String(BLUR_RANGE.max);
iconMax.min = String(ICON_MAX_RANGE.min);
iconMax.max = String(ICON_MAX_RANGE.max);
iconMaxError.textContent = msg("optionsIconMaxRange", formatNumber(ICON_MAX_RANGE.min), formatNumber(ICON_MAX_RANGE.max));
const extensionVersion = chrome.runtime.getManifest().version;
byId<HTMLParagraphElement>("version").textContent = msg("optionsVersion", extensionVersion);

const store = defaultStore();
let snapshot: Snapshot | undefined;
// While the slider is being dragged, the stored value must not jump it back.
let dragging = false;
let highlighted: string | null = null;
// A picked file waiting for confirmation; its preview follows every stored change.
let pending: ParsedBackup | null = null;
let shownPreview: ImportPreview | null = null;
// Only the latest pick counts: an earlier file may finish reading after a later one.
let picks = 0;
// A second click while the import is written would apply the same preview again and report a conflict.
let importing = false;

function showBlur(px: number): void {
  blurValue.textContent = msg("optionsBlurValue", formatNumber(px));
}

function render(): void {
  if (snapshot === undefined) return;
  const settings = snapshot.settings;
  const locked = snapshot.status === "newer";
  for (const control of document.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLButtonElement>("input, select, button")) {
    control.disabled = locked;
  }
  if (locked) {
    showError(new StorageError("newer-schema"));
    // Nothing can be imported over a newer build's data, and the diff against defaults would mislead.
    pending = null;
  }

  enabled.checked = settings.enabled;
  for (const radio of styles) radio.checked = radio.value === settings.style;
  blurRow.hidden = settings.style !== "blur";
  solidRow.hidden = settings.style !== "solid";
  if (!dragging) {
    blur.value = String(settings.blurPx);
    showBlur(settings.blurPx);
  }
  solid.value = settings.solidColor;
  solidValue.textContent = settings.solidColor;
  iconExemption.checked = settings.iconExemption;
  iconMax.disabled = locked || !settings.iconExemption;
  // A field being typed in keeps what the user typed until it is committed.
  if (document.activeElement !== iconMax) {
    iconMax.value = String(settings.iconMaxPx);
    iconMaxError.hidden = true;
  }
  previewKey.value = settings.previewKey;

  exceptionCount.textContent = snapshot.exceptions.length === 0 ? msg("optionsExceptionsEmpty") : plural("optionsExceptionCount", snapshot.exceptions.length);
  exceptionList.replaceChildren(
    ...displayOrder(snapshot.exceptions).map((entry) => {
      const item = document.createElement("li");
      item.classList.toggle("highlight", entry === highlighted);
      const name = document.createElement("span");
      name.className = "entry";
      name.textContent = entry;
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "secondary";
      remove.textContent = msg("optionsRemove");
      remove.setAttribute("aria-label", msg("optionsRemoveEntry", entry));
      remove.disabled = locked;
      remove.addEventListener("click", () => void write(() => store.removeException(entry)));
      item.append(name, remove);
      return item;
    }),
  );
  renderPreview();
}

function renderPreview(): void {
  shownPreview = pending !== null && snapshot !== undefined ? importPreview(snapshot, pending) : null;
  preview.hidden = shownPreview === null;
  if (shownPreview === null) return;
  const { backup, settings, added, removed, unchanged } = shownPreview;
  const exportedAt = byId<HTMLParagraphElement>("preview-exported-at");
  exportedAt.hidden = backup.exportedAt === null;
  if (backup.exportedAt !== null) {
    const time = new Intl.DateTimeFormat(langTag(), { dateStyle: "medium", timeStyle: "short" }).format(new Date(backup.exportedAt));
    exportedAt.textContent = msg("backupPreviewExportedAt", time);
  }
  const version = byId<HTMLParagraphElement>("preview-version");
  version.hidden = backup.extensionVersion === null;
  if (backup.extensionVersion !== null) version.textContent = msg("backupPreviewVersion", backup.extensionVersion);

  byId<HTMLParagraphElement>("preview-settings-count").textContent =
    settings.length === 0 ? msg("backupPreviewNoSettings") : plural("backupPreviewSettings", settings.length);
  byId<HTMLUListElement>("preview-settings").replaceChildren(...settings.map(changeItem));
  byId<HTMLParagraphElement>("preview-exceptions").textContent = msg("backupPreviewExceptions", formatNumber(added.length), formatNumber(removed.length));
  // What the user loses comes first.
  fillEntries("preview-removed", removed);
  fillEntries("preview-added", added);
  byId<HTMLParagraphElement>("preview-warning").hidden = unchanged;
  byId<HTMLParagraphElement>("preview-same").hidden = !unchanged;
  byId<HTMLButtonElement>("preview-confirm").hidden = unchanged;
  byId<HTMLButtonElement>("preview-cancel").hidden = unchanged;
  byId<HTMLButtonElement>("preview-close").hidden = !unchanged;
}

function changeItem(change: SettingChange): HTMLLIElement {
  const item = document.createElement("li");
  const value = (side: "from" | "to") => {
    const shown = settingValueText(change, side);
    return "raw" in shown ? shown.raw : text(shown);
  };
  item.textContent = msg("backupPreviewChange", msg(SETTING_NAMES[change.key]), value("from"), value("to"));
  return item;
}

function fillEntries(id: string, entries: string[]): void {
  const list = byId<HTMLUListElement>(id);
  (list.parentElement as HTMLDetailsElement).hidden = entries.length === 0;
  list.replaceChildren(
    ...entries.map((entry) => {
      const item = document.createElement("li");
      item.textContent = entry;
      return item;
    }),
  );
}

function backupMessageText(message: BackupMessage): string {
  return "nested" in message ? msg(message.nested, text(message.entry), text(message.inner)) : text(message);
}

function showBackupMessage(message: BackupMessage | null, status: string | null = null): void {
  backupError.hidden = message === null;
  if (message !== null) backupError.textContent = backupMessageText(message);
  backupStatus.hidden = status === null;
  if (status !== null) backupStatus.textContent = status;
}

function showError(error: unknown): void {
  errorLine.hidden = false;
  errorLine.textContent = text(errorText(error));
}

async function write(change: () => Promise<unknown>): Promise<boolean> {
  errorLine.hidden = true;
  try {
    await change();
    return true;
  } catch (error) {
    showError(error);
    render();
    return false;
  }
}

const update = (patch: Partial<Settings>) => void write(() => store.updateSettings(patch));

enabled.addEventListener("change", () => update({ enabled: enabled.checked }));
for (const radio of styles) {
  radio.addEventListener("change", () => {
    if (radio.checked) update({ style: radio.value as HidingStyle });
  });
}
// The slider writes once when released (D-044): every write restyles every open tab.
blur.addEventListener("input", () => {
  dragging = true;
  showBlur(Number(blur.value));
});
blur.addEventListener("change", () => {
  dragging = false;
  update({ blurPx: Number(blur.value) });
});
// A drag released where it began fires no change. The slider fires change while handling the release,
// so the next task knows whether it came; rendering here instead would put back the stored value first.
addEventListener(
  "pointerup",
  () => {
    if (!dragging) return;
    setTimeout(() => {
      if (!dragging) return;
      dragging = false;
      render();
    });
  },
  true,
);
// Chrome fires change when the color picker closes, input while it is open.
solid.addEventListener("input", () => (solidValue.textContent = solid.value));
solid.addEventListener("change", () => update({ solidColor: solid.value }));
solidReset.addEventListener("click", () => update({ solidColor: DEFAULT_SETTINGS.solidColor }));
iconExemption.addEventListener("change", () => update({ iconExemption: iconExemption.checked }));
iconMax.addEventListener("change", () => {
  const value = parseWholeNumber(iconMax.value, ICON_MAX_RANGE);
  iconMaxError.hidden = value !== null;
  if (value !== null) update({ iconMaxPx: value });
});
iconMax.addEventListener("blur", () => render());
previewKey.addEventListener("change", () => update({ previewKey: previewKey.value as PreviewKey }));

addForm.addEventListener("submit", (event) => {
  event.preventDefault();
  inputError.hidden = true;
  const input = exceptionInput.value;
  highlighted = alreadyListed(input, snapshot?.exceptions ?? []);
  if (highlighted !== null) {
    exceptionInput.value = "";
    inputError.hidden = false;
    inputError.textContent = msg("optionsAlreadyListed");
    render();
    return;
  }
  void store.addException(input).then(
    () => {
      exceptionInput.value = "";
      render();
    },
    (error: unknown) => {
      inputError.hidden = false;
      inputError.textContent = text(errorText(error));
    },
  );
});
exceptionInput.addEventListener("input", () => {
  if (highlighted === null) return;
  highlighted = null;
  render();
});

exportButton.addEventListener("click", () => {
  showBackupMessage(null);
  void store.read().then(
    (current) => {
      const now = new Date();
      const content = backupText(current, { exportedAt: now, extensionVersion });
      if (content === null) {
        showBackupMessage(current.status === "newer" ? errorText(new StorageError("newer-schema")) : { key: "backupExportUnavailable", args: [] });
        return;
      }
      const name = backupFileName(now);
      const url = URL.createObjectURL(new Blob([content], { type: "application/json" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = name;
      link.click();
      // The download reads the blob after the click returns; revoking at once can fail it.
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      showBackupMessage(null, msg("backupExported", name));
    },
    (error: unknown) => showBackupMessage(errorText(error)),
  );
});

importButton.addEventListener("click", () => importFile.click());
importFile.addEventListener("change", () => {
  const file = importFile.files?.[0];
  // The same file picked again must fire change again.
  importFile.value = "";
  if (file === undefined) return;
  showBackupMessage(null);
  pending = null;
  renderPreview();
  const pick = ++picks;
  void readBackupFile(file)
    .catch((): BackupParseResult => ({ ok: false, error: { reason: "read-failed" } }))
    .then((result) => {
      if (pick !== picks) return;
      if (!result.ok) {
        showBackupMessage(backupErrorText(result.error));
        return;
      }
      pending = result.backup;
      renderPreview();
      preview.scrollIntoView({ block: "nearest" });
    });
});

byId<HTMLButtonElement>("preview-confirm").addEventListener("click", () => {
  if (shownPreview === null || importing) return;
  importing = true;
  const applied = shownPreview.backup;
  void applyImport(store, shownPreview)
    .then(
      () => {
        // A file picked while this one was written keeps its own preview.
        if (pending === applied) pending = null;
        renderPreview();
        showBackupMessage(null, msg("backupImported"));
      },
      // stale-revision included: the stored change that caused it re-renders the preview when it arrives.
      (error: unknown) => showBackupMessage(errorText(error)),
    )
    .finally(() => (importing = false));
});
for (const id of ["preview-cancel", "preview-close"]) {
  byId<HTMLButtonElement>(id).addEventListener("click", () => {
    pending = null;
    renderPreview();
    showBackupMessage(null);
  });
}

// Chrome keeps the bound keys; they change only at chrome://extensions/shortcuts.
function showShortcuts(): void {
  void chrome.commands.getAll().then((commands) => {
    const keys = (name: string) => commands.find((command) => command.name === name)?.shortcut || msg("shortcutNotSet");
    byId<HTMLElement>("shortcut-hiding").textContent = keys(TOGGLE_HIDING);
    byId<HTMLElement>("shortcut-pause").textContent = keys(TOGGLE_TAB_PAUSE);
  });
}
showShortcuts();
addEventListener("focus", showShortcuts);
byId<HTMLButtonElement>("change-shortcuts").addEventListener("click", () => void chrome.tabs.create({ url: "chrome://extensions/shortcuts" }));

store.watch((next) => {
  snapshot = next;
  render();
});
