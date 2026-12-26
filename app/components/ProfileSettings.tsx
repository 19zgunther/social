"use client";

import {
  BotIcon,
  NotificationsIcon,
  DebugIcon,
  ChevronRightIcon,
  StorageIcon,
  LogOutIcon,
  ThemeIcon,
  AddIcon,
  UserPlaceholderIcon,
  DevAccountsIcon,
  WorkoutsIcon,
  MusicIcon,
  TunerIcon,
  BookIcon,
  type LucideIcon,
} from "@/app/components/Icons";
import { useState, useEffect, useRef, type MutableRefObject } from "react";
import BackButton from "@/app/components/utils/BackButton";
import { useSwipeBackOverride } from "@/app/components/utils/useTabNavigation";
import EditBot from "@/app/components/bots/EditBot";
import SheetMusicPage from "@/app/components/sheetMusic/SheetMusicPage";
import TunerPage from "@/app/components/TunerPage";
import EReaderPage from "@/app/components/eReader/EReaderPage";
import DevAccountSwitcher, {
  shouldShowDevAccountSwitcher,
} from "@/app/components/DevAccountSwitcher";
import { Button, TextField } from "@/app/ui-components";
import { clearAllCachedCustomEmojis, getCustomEmojiCacheStats, type CustomEmojiCacheStats } from "@/app/lib/customEmojiCache";
import { clearAllCachedImages, getImageCacheStats, type ImageCacheStats } from "@/app/lib/imageCache";
import { ensurePushSubscription, isInstalledPwa, PUSH_PROMPT_DISMISSED_KEY } from "@/app/lib/pushClient";
import {
  DEFAULT_THEME,
  isHexColor,
  NAMED_THEME_PRESETS,
  persistAndApplyTheme,
  readStoredTheme,
  THEME_COLOR_KEYS,
  THEME_COLOR_LABELS,
  themeFromPreset,
  themeWithColorOverride,
  type NamedPresetId,
  type ThemeColors,
  type ThemeInfo,
} from "@/app/lib/theme";
import {
  AuthUser,
  BotCreateResponse,
  BotListItem,
  BotsListResponse,
} from "@/app/types/interfaces";
import { globalDebugData } from "./utils/globalDebugData";

/** Keep in sync with MAX_BOTS_PER_USER in botHelpers. */
const MAX_BOTS_PER_USER = 3;

const WEEKDAY_LABELS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

type SettingsView =
  | "root"
  | "appearance"
  | "notifications"
  | "storage"
  | "debug"
  | "bots"
  | "edit_bot"
  | "dev_account_switcher"
  | "sheet_music"
  | "tuner"
  | "e_reader";

type ProfileSettingsProps = {
  authUser: AuthUser;
  onAuthUserUpdated?: (user: AuthUser) => void;
  onBack: () => void;
  onLogout: () => void;
  swipeBackOverrideRef: MutableRefObject<(() => void) | null>;
  openEReaderSignal?: number;
  isActive?: boolean;
};

const SETTINGS_MENU_ITEMS: {
  view: Exclude<SettingsView, "root" | "edit_bot" | "dev_account_switcher">;
  label: string;
  icon: LucideIcon;
}[] = [
  { view: "bots", label: "Bots", icon: BotIcon },
  { view: "appearance", label: "Appearance", icon: ThemeIcon },
  { view: "notifications", label: "Notifications", icon: NotificationsIcon },
  { view: "storage", label: "Storage", icon: StorageIcon },
  { view: "sheet_music", label: "Sheet Music", icon: MusicIcon },
  { view: "tuner", label: "Tuner", icon: TunerIcon },
  { view: "e_reader", label: "E-Reader", icon: BookIcon },
  { view: "debug", label: "Debug", icon: DebugIcon },
];

async function postTheme(themeToSave: ThemeInfo): Promise<boolean> {
  const response = await fetch("/api/theme-set", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(themeToSave),
  });
  return response.ok;
}

export default function ProfileSettings({
  authUser,
  onAuthUserUpdated,
  onBack,
  onLogout,
  swipeBackOverrideRef,
  openEReaderSignal = 0,
  isActive = true,
}: ProfileSettingsProps) {
  const [settingsView, setSettingsView] = useState<SettingsView>("root");

  useEffect(() => {
    if (openEReaderSignal > 0) {
      setSettingsView("e_reader");
    }
  }, [openEReaderSignal]);
  const [statusMessage, setStatusMessage] = useState("");
  const [showWorkoutsTab, setShowWorkoutsTab] = useState(authUser.show_workouts_tab === true);
  const [isSavingWorkoutsTab, setIsSavingWorkoutsTab] = useState(false);
  const [isEnablingNotifications, setIsEnablingNotifications] = useState(false);
  const [isTestingNotifications, setIsTestingNotifications] = useState(false);
  const [isClearingImageCache, setIsClearingImageCache] = useState(false);
  const [isClearingEmojiCache, setIsClearingEmojiCache] = useState(false);
  const [imageCacheStats, setImageCacheStats] = useState<ImageCacheStats | null>(null);
  const [emojiCacheStats, setEmojiCacheStats] = useState<CustomEmojiCacheStats | null>(null);
  const [theme, setTheme] = useState<ThemeInfo>(() => readStoredTheme() ?? DEFAULT_THEME);
  const [hexDrafts, setHexDrafts] = useState<Record<keyof ThemeColors, string>>({
    ...theme.colors,
  });
  const [isSavingTheme, setIsSavingTheme] = useState(false);
  const themeRef = useRef<ThemeInfo>(theme);
  const themeSaveTimerRef = useRef<number | null>(null);
  const [debugDataSnapshot, setDebugDataSnapshot] = useState(
    JSON.stringify(globalDebugData, null, 2),
  );
  const [bots, setBots] = useState<BotListItem[]>([]);
  const [isLoadingBots, setIsLoadingBots] = useState(false);
  const [isCreatingBot, setIsCreatingBot] = useState(false);
  const [newBotUsername, setNewBotUsername] = useState("");
  const [selectedBotId, setSelectedBotId] = useState<string | null>(null);
  const showDevAccountSwitcher = shouldShowDevAccountSwitcher(authUser);

  const onSettingsBack = () => {
    if (settingsView === "edit_bot") {
      setSettingsView("bots");
      setSelectedBotId(null);
      return;
    }
    if (settingsView !== "root") {
      setSettingsView("root");
      return;
    }
    onBack();
  };

  useSwipeBackOverride(
    swipeBackOverrideRef,
    onSettingsBack,
    settingsView !== "root" &&
      settingsView !== "edit_bot" &&
      settingsView !== "sheet_music" &&
      settingsView !== "tuner" &&
      settingsView !== "e_reader",
  );

  const loadBots = async () => {
    setIsLoadingBots(true);
    try {
      const response = await fetch("/api/bots-list", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as
          | { error?: { message?: string } }
          | null;
        setStatusMessage(payload?.error?.message ?? "Failed to load bots.");
        return;
      }
      const payload = (await response.json()) as BotsListResponse;
      setBots(payload.bots);
    } catch {
      setStatusMessage("Failed to load bots.");
    } finally {
      setIsLoadingBots(false);
    }
  };

  useEffect(() => {
    if (settingsView !== "bots") {
      return;
    }
    void loadBots();
  }, [settingsView]);

  const onCreateBot = async () => {
    if (isCreatingBot) {
      return;
    }
    if (bots.length >= MAX_BOTS_PER_USER) {
      setStatusMessage(`You can have at most ${MAX_BOTS_PER_USER} bots.`);
      return;
    }
    const username = newBotUsername.trim();
    if (!username) {
      setStatusMessage("Enter a username for the bot.");
      return;
    }
    setIsCreatingBot(true);
    setStatusMessage("");
    try {
      const response = await fetch("/api/bot-create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username }),
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as
          | { error?: { message?: string } }
          | null;
        setStatusMessage(payload?.error?.message ?? "Failed to create bot.");
        return;
      }
      const payload = (await response.json()) as BotCreateResponse;
      setNewBotUsername("");
      setSelectedBotId(payload.bot.id);
      setSettingsView("edit_bot");
      setStatusMessage("Bot created.");
    } catch {
      setStatusMessage("Failed to create bot.");
    } finally {
      setIsCreatingBot(false);
    }
  };

  const saveTheme = (nextTheme: ThemeInfo) => {
    themeRef.current = nextTheme;
    setTheme(nextTheme);
    setHexDrafts({ ...nextTheme.colors });
    persistAndApplyTheme(nextTheme);

    if (themeSaveTimerRef.current !== null) {
      window.clearTimeout(themeSaveTimerRef.current);
    }

    themeSaveTimerRef.current = window.setTimeout(() => {
      themeSaveTimerRef.current = null;

      async function savePendingTheme() {
        setIsSavingTheme(true);
        try {
          const ok = await postTheme(themeRef.current);
          if (!ok) {
            setStatusMessage("Could not save theme. Try again.");
            return;
          }
          setStatusMessage("Theme saved.");
        } catch {
          setStatusMessage("Could not save theme. Try again.");
        } finally {
          setIsSavingTheme(false);
        }
      }

      void savePendingTheme();
    }, 400);
  };

  const onSelectPreset = (presetId: NamedPresetId) => {
    saveTheme(themeFromPreset(presetId));
  };

  const onColorPickerChange = (key: keyof ThemeColors, value: string) => {
    if (!isHexColor(value)) {
      return;
    }
    saveTheme(themeWithColorOverride(themeRef.current, key, value));
  };

  const onHexDraftChange = (key: keyof ThemeColors, value: string) => {
    setHexDrafts((previous) => ({ ...previous, [key]: value }));
    const normalized = value.trim();
    if (!isHexColor(normalized)) {
      return;
    }
    saveTheme(themeWithColorOverride(themeRef.current, key, normalized));
  };

  const onResetTheme = () => {
    saveTheme(DEFAULT_THEME);
  };

  const onResetNotificationPrompt = () => {
    window.localStorage.removeItem(PUSH_PROMPT_DISMISSED_KEY);
    setStatusMessage("Notification prompt reset. It will appear again on the next app launch.");
  };

  const onEnableNotifications = async () => {
    if (isEnablingNotifications) {
      return;
    }

    setIsEnablingNotifications(true);
    try {
      if (!isInstalledPwa()) {
        setStatusMessage(
          "Open the app from your home screen icon (installed app), not from the browser, then try again.",
        );
        return;
      }

      const result = await ensurePushSubscription({ requestPermission: true });
      if (result.ok) {
        setStatusMessage("Notifications enabled.");
        return;
      }

      if (result.reason === "permission_denied") {
        setStatusMessage("Notifications were blocked. Enable them in your device settings for this app.");
        return;
      }

      if (result.reason === "unsupported") {
        setStatusMessage("This device or browser does not support push notifications.");
        return;
      }

      setStatusMessage("Could not enable notifications. Try again after reopening the app.");
    } finally {
      setIsEnablingNotifications(false);
    }
  };

  const onTestNotifications = async () => {
    if (isTestingNotifications) {
      return;
    }

    setIsTestingNotifications(true);
    try {
      if (!isInstalledPwa()) {
        setStatusMessage(
          "Open the app from your home screen icon (installed app), not from the browser, then try again.",
        );
        return;
      }

      const subscriptionResult = await ensurePushSubscription({ requestPermission: true });
      if (!subscriptionResult.ok) {
        if (subscriptionResult.reason === "permission_denied") {
          setStatusMessage("Notifications were blocked. Enable them in your device settings for this app.");
          return;
        }
        if (subscriptionResult.reason === "unsupported") {
          setStatusMessage("This device or browser does not support push notifications.");
          return;
        }
        setStatusMessage("Could not register this device for notifications. Enable notifications first.");
        return;
      }

      const response = await fetch("/api/push-test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as
          | { error?: { message?: string } }
          | null;
        setStatusMessage(
          payload?.error?.message ?? "Failed to send test notification. Try again.",
        );
        return;
      }

      setStatusMessage("Test notification sent. Check your device notification tray.");
    } finally {
      setIsTestingNotifications(false);
    }
  };

  const refreshImageCacheStats = async () => {
    const stats = await getImageCacheStats();
    setImageCacheStats(stats);
  };

  const refreshEmojiCacheStats = async () => {
    const stats = await getCustomEmojiCacheStats();
    setEmojiCacheStats(stats);
  };

  const onClearImageCache = async () => {
    if (isClearingImageCache) {
      return;
    }

    setIsClearingImageCache(true);
    try {
      await clearAllCachedImages();
      setImageCacheStats({ count: 0, totalBytes: 0 });
      setStatusMessage("Image cache cleared.");
    } finally {
      setIsClearingImageCache(false);
    }
  };

  const onClearCustomEmojiCache = async () => {
    if (isClearingEmojiCache) {
      return;
    }

    setIsClearingEmojiCache(true);
    try {
      await clearAllCachedCustomEmojis();
      setEmojiCacheStats({ count: 0, totalBytes: 0 });
      setStatusMessage("Custom emoji cache cleared.");
    } finally {
      setIsClearingEmojiCache(false);
    }
  };

  useEffect(() => {
    setShowWorkoutsTab(authUser.show_workouts_tab === true);
  }, [authUser.show_workouts_tab]);

  useEffect(() => {
    void refreshImageCacheStats();
    void refreshEmojiCacheStats();
  }, []);

  const onToggleWorkoutsTab = async () => {
    if (isSavingWorkoutsTab) {
      return;
    }
    const next = !showWorkoutsTab;
    setIsSavingWorkoutsTab(true);
    setShowWorkoutsTab(next);
    try {
      const response = await fetch("/api/workouts-show-tab", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ show_workouts_tab: next }),
      });
      if (!response.ok) {
        setShowWorkoutsTab(!next);
        setStatusMessage("Could not update Workouts tab setting.");
        return;
      }
      onAuthUserUpdated?.({
        ...authUser,
        show_workouts_tab: next,
      });
      setStatusMessage(next ? "Workouts tab enabled." : "Workouts tab hidden.");
    } catch {
      setShowWorkoutsTab(!next);
      setStatusMessage("Could not update Workouts tab setting.");
    } finally {
      setIsSavingWorkoutsTab(false);
    }
  };

  useEffect(() => {
    if (settingsView !== "debug") {
      return;
    }
    const interval = setInterval(() => {
      setDebugDataSnapshot(JSON.stringify(globalDebugData, null, 2));
    }, 1000);
    return () => clearInterval(interval);
  }, [settingsView]);

  useEffect(() => {
    return () => {
      if (themeSaveTimerRef.current === null) {
        return;
      }
      window.clearTimeout(themeSaveTimerRef.current);
      themeSaveTimerRef.current = null;
      void postTheme(themeRef.current);
    };
  }, []);

  const formatCacheStatsLabel = (
    stats: { count: number; totalBytes: number } | null,
    singular: string,
    plural: string,
  ): string => {
    if (!stats) {
      return "";
    }
    const countLabel = stats.count === 1 ? `1 ${singular}` : `${stats.count} ${plural}`;
    const { totalBytes } = stats;
    let sizeLabel = `${totalBytes} B`;
    if (totalBytes >= 1024 * 1024) {
      sizeLabel = `~${(totalBytes / (1024 * 1024)).toFixed(1)} MB`;
    } else if (totalBytes >= 1024) {
      sizeLabel = `~${(totalBytes / 1024).toFixed(0)} KB`;
    }
    return `${countLabel} · ${sizeLabel}`;
  };

  const imageCacheStatsLabel = formatCacheStatsLabel(imageCacheStats, "image", "images");
  const emojiCacheStatsLabel = formatCacheStatsLabel(emojiCacheStats, "emoji", "emojis");

  if (settingsView === "edit_bot" && selectedBotId) {
    return (
      <EditBot
        botId={selectedBotId}
        onBack={() => {
          setSettingsView("bots");
          setSelectedBotId(null);
          void loadBots();
        }}
        swipeBackOverrideRef={swipeBackOverrideRef}
      />
    );
  }

  if (settingsView === "sheet_music") {
    return (
      <SheetMusicPage
        onBack={() => {
          setSettingsView("root");
        }}
        swipeBackOverrideRef={swipeBackOverrideRef}
      />
    );
  }

  if (settingsView === "tuner") {
    return (
      <TunerPage
        onBack={() => {
          setSettingsView("root");
        }}
        swipeBackOverrideRef={swipeBackOverrideRef}
        isActive={isActive}
      />
    );
  }

  if (settingsView === "e_reader") {
    return (
      <EReaderPage
        onBack={() => {
          setSettingsView("root");
        }}
        swipeBackOverrideRef={swipeBackOverrideRef}
      />
    );
  }

  const headerTitle =
    settingsView === "root"
      ? "Settings"
      : settingsView === "dev_account_switcher"
        ? "Dev Account Switcher"
        : SETTINGS_MENU_ITEMS.find((item) => item.view === settingsView)?.label ?? "Settings";

  return (
    <div className="flex h-full min-h-0 flex-col bg-bg">
      <div className="flex items-center justify-between border-b border-border px-3 py-3">
        <BackButton onBack={settingsView === "root" ? onBack : onSettingsBack} />
        <h1 className="text-lg font-semibold text-foreground">{headerTitle}</h1>
        <div className="w-20" />
      </div>

      <div className="flex-1 overflow-y-auto overscroll-contain touch-pan-y px-4 py-4">
        {settingsView === "root" ? (
          <section className="space-y-2">
            {SETTINGS_MENU_ITEMS.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.view}
                  type="button"
                  onClick={() => {
                    setSettingsView(item.view);
                  }}
                  className="flex w-full items-center justify-between rounded-lg border border-border bg-surface px-4 py-3 text-left text-sm text-foreground hover:bg-border/30 transition"
                >
                  <span className="flex items-center gap-3">
                    <Icon className="h-4 w-4 shrink-0 text-muted" />
                    <span className="font-medium">{item.label}</span>
                  </span>
                  <ChevronRightIcon className="h-4 w-4 shrink-0 text-muted" />
                </button>
              );
            })}

            <button
              type="button"
              onClick={() => {
                void onToggleWorkoutsTab();
              }}
              disabled={isSavingWorkoutsTab}
              className="flex w-full items-center justify-between rounded-lg border border-border bg-surface px-4 py-3 text-left text-sm text-foreground hover:bg-border/30 transition disabled:opacity-60"
            >
              <span className="flex items-center gap-3">
                <WorkoutsIcon className="h-4 w-4 shrink-0 text-muted" />
                <span className="font-medium">Show Workouts tab</span>
              </span>
              <span
                className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                  showWorkoutsTab
                    ? "bg-accent text-on-accent"
                    : "bg-border text-muted"
                }`}
              >
                {showWorkoutsTab ? "On" : "Off"}
              </span>
            </button>

            {/* Developer-only: create/switch linked accounts without re-logging in. */}
            {showDevAccountSwitcher ? (
              <button
                type="button"
                onClick={() => {
                  setSettingsView("dev_account_switcher");
                }}
                className="flex w-full items-center justify-between rounded-lg border border-border bg-surface px-4 py-3 text-left text-sm text-foreground hover:bg-border/30 transition"
              >
                <span className="flex items-center gap-3">
                  <DevAccountsIcon className="h-4 w-4 shrink-0 text-muted" />
                  <span className="font-medium">Dev Account Switcher</span>
                </span>
                <ChevronRightIcon className="h-4 w-4 shrink-0 text-muted" />
              </button>
            ) : null}

            <Button
              type="button"
              variant="danger"
              size="md"
              className="mt-4 flex w-full items-center gap-2 text-left"
              onClick={onLogout}
            >
              <LogOutIcon className="h-4 w-4" />
              <span className="font-medium">Log out</span>
            </Button>
          </section>
        ) : null}

        {settingsView === "bots" ? (
          <section className="space-y-3">
            <div className="space-y-2 rounded-lg border border-border bg-surface px-3 py-3">
              <p className="text-sm font-medium text-foreground">Create a bot</p>
              {bots.length >= MAX_BOTS_PER_USER ? (
                <p className="text-sm text-muted">
                  You already have {MAX_BOTS_PER_USER} bots (the maximum).
                </p>
              ) : (
                <div className="flex gap-2">
                  <TextField
                    type="text"
                    value={newBotUsername}
                    onChange={(event) => setNewBotUsername(event.target.value)}
                    placeholder="username"
                    className="min-w-0 flex-1"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                  />
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    className="inline-flex items-center gap-1"
                    onClick={() => {
                      void onCreateBot();
                    }}
                    disabled={isCreatingBot}
                  >
                    <AddIcon className="h-4 w-4" />
                    {isCreatingBot ? "…" : "Create"}
                  </Button>
                </div>
              )}
            </div>

            {isLoadingBots ? <p className="text-sm text-muted">Loading bots…</p> : null}
            {!isLoadingBots && bots.length === 0 ? (
              <p className="text-sm text-muted">No bots yet. Create one to get started.</p>
            ) : null}
            {bots.map((bot) => (
              <button
                key={bot.id}
                type="button"
                onClick={() => {
                  setSelectedBotId(bot.id);
                  setSettingsView("edit_bot");
                }}
                className="flex w-full items-center justify-between rounded-lg border border-border bg-surface px-4 py-3 text-left text-sm text-foreground hover:bg-border/30 transition"
              >
                <span className="flex min-w-0 items-center gap-3">
                  <span className="relative h-10 w-10 shrink-0 overflow-hidden rounded-full border border-border bg-bg">
                    {bot.profile_image_url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={bot.profile_image_url}
                        alt=""
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <span className="flex h-full w-full items-center justify-center text-muted">
                        <UserPlaceholderIcon className="h-5 w-5" />
                      </span>
                    )}
                  </span>
                  <span className="min-w-0">
                    <span className="block font-medium truncate">@{bot.username}</span>
                    <span className="block text-xs text-muted">
                      Wake{" "}
                      {bot.wake_period === "1w"
                        ? `${WEEKDAY_LABELS[bot.wake_weekday] ?? "weekly"}s`
                        : "daily"}{" "}
                      at{" "}
                      {`${((Number(bot.wake_time.slice(0, 2)) + 11) % 12) + 1}:00 ${
                        Number(bot.wake_time.slice(0, 2)) >= 12 ? "PM" : "AM"
                      }`}
                      {bot.last_woke_at
                        ? ` · last ${new Date(bot.last_woke_at).toLocaleDateString()}`
                        : " · never woken"}
                    </span>
                  </span>
                </span>
                <ChevronRightIcon className="h-4 w-4 shrink-0 text-muted" />
              </button>
            ))}
          </section>
        ) : null}

        {settingsView === "appearance" ? (
          <section className="space-y-3">
            <p className="text-xs text-muted">
              Choose a preset or customize individual colors
              {isSavingTheme ? " · Saving…" : ""}
            </p>
            <div className="grid grid-cols-2 gap-2">
              {NAMED_THEME_PRESETS.map((preset) => {
                const isSelected = theme.presetId === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => {
                      onSelectPreset(preset.id);
                    }}
                    className={`rounded-lg border px-3 py-3 text-left transition ${
                      isSelected
                        ? "border-accent bg-accent/15"
                        : "border-border bg-surface hover:bg-border/30"
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className="h-8 w-8 shrink-0 rounded-md border border-border"
                        style={{
                          background: `linear-gradient(135deg, ${preset.colors.bg} 45%, ${preset.colors.accent} 45%)`,
                        }}
                        aria-hidden
                      />
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-foreground truncate">{preset.label}</p>
                        <p className="text-xs text-muted truncate">{preset.colors.accent}</p>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
            {theme.presetId === "custom" ? (
              <p className="text-xs text-muted">Custom palette</p>
            ) : null}

            <div className="space-y-2 rounded-lg border border-border bg-surface px-3 py-3">
              <p className="text-sm font-medium text-foreground">Customize colors</p>
              {THEME_COLOR_KEYS.map((key) => (
                <div key={key} className="flex items-center gap-2">
                  <label className="w-24 shrink-0 text-xs text-muted" htmlFor={`theme-color-${key}`}>
                    {THEME_COLOR_LABELS[key]}
                  </label>
                  <input
                    id={`theme-color-${key}`}
                    type="color"
                    value={theme.colors[key]}
                    onChange={(event) => {
                      onColorPickerChange(key, event.target.value);
                    }}
                    className="h-9 w-10 shrink-0 cursor-pointer rounded border border-border bg-bg p-0.5"
                  />
                  <TextField
                    type="text"
                    value={hexDrafts[key]}
                    onChange={(event) => {
                      onHexDraftChange(key, event.target.value);
                    }}
                    spellCheck={false}
                    maxLength={7}
                    className="min-w-0 flex-1 px-2 py-1.5 font-mono text-xs"
                    aria-label={`${THEME_COLOR_LABELS[key]} hex`}
                  />
                </div>
              ))}
            </div>

            <button
              type="button"
              onClick={onResetTheme}
              className="w-full rounded-lg border border-border bg-surface px-4 py-3 text-left text-sm text-foreground hover:bg-border/30 transition"
            >
              <p className="font-medium">Reset to default theme</p>
              <p className="text-xs text-muted mt-1">Restore the original dark purple palette</p>
            </button>
          </section>
        ) : null}

        {settingsView === "notifications" ? (
          <section className="space-y-2">
            <button
              type="button"
              onClick={() => {
                void onEnableNotifications();
              }}
              disabled={isEnablingNotifications}
              className="w-full rounded-lg border border-border bg-surface px-4 py-3 text-left text-sm text-foreground hover:bg-border/30 transition disabled:cursor-not-allowed disabled:opacity-60"
            >
              <p className="font-medium">
                {isEnablingNotifications ? "Enabling notifications..." : "Enable notifications"}
              </p>
              <p className="text-xs text-muted mt-1">
                Register this device for post, reply, and thread message alerts
              </p>
            </button>
            <button
              type="button"
              onClick={() => {
                void onTestNotifications();
              }}
              disabled={isTestingNotifications}
              className="w-full rounded-lg border border-border bg-surface px-4 py-3 text-left text-sm text-foreground hover:bg-border/30 transition disabled:cursor-not-allowed disabled:opacity-60"
            >
              <p className="font-medium">
                {isTestingNotifications ? "Sending test notification..." : "Send test notification"}
              </p>
              <p className="text-xs text-muted mt-1">
                Push a sample alert to this device to verify notifications work
              </p>
            </button>
            <button
              type="button"
              onClick={onResetNotificationPrompt}
              className="w-full rounded-lg border border-border bg-surface px-4 py-3 text-left text-sm text-foreground hover:bg-border/30 transition"
            >
              <p className="font-medium">Reset notification prompt</p>
              <p className="text-xs text-muted mt-1">
                Make the notification permission prompt appear again
              </p>
            </button>
          </section>
        ) : null}

        {settingsView === "storage" ? (
          <section className="space-y-2">
            <button
              type="button"
              onClick={() => { void onClearImageCache(); }}
              disabled={isClearingImageCache}
              className="w-full rounded-lg border border-border bg-surface px-4 py-3 text-left text-sm text-foreground hover:bg-border/30 transition disabled:cursor-not-allowed disabled:opacity-60"
            >
              <div className="flex items-baseline justify-between gap-3">
                <p className="font-medium">{isClearingImageCache ? "Clearing image cache..." : "Clear cached images"}</p>
                {imageCacheStatsLabel ? (
                  <p className="shrink-0 text-xs text-muted">{imageCacheStatsLabel}</p>
                ) : null}
              </div>
              <p className="text-xs text-muted mt-1">
                Remove all locally cached images and reload them as needed
              </p>
            </button>
            <button
              type="button"
              onClick={() => { void onClearCustomEmojiCache(); }}
              disabled={isClearingEmojiCache}
              className="w-full rounded-lg border border-border bg-surface px-4 py-3 text-left text-sm text-foreground hover:bg-border/30 transition disabled:cursor-not-allowed disabled:opacity-60"
            >
              <div className="flex items-baseline justify-between gap-3">
                <p className="font-medium">{isClearingEmojiCache ? "Clearing custom emoji cache..." : "Clear cached custom emojis"}</p>
                {emojiCacheStatsLabel ? (
                  <p className="shrink-0 text-xs text-muted">{emojiCacheStatsLabel}</p>
                ) : null}
              </div>
              <p className="text-xs text-muted mt-1">
                Remove locally cached custom emoji pixel data (they reload from the server when needed)
              </p>
            </button>
          </section>
        ) : null}

        {settingsView === "dev_account_switcher" ? (
          <DevAccountSwitcher authUser={authUser} setStatusMessage={setStatusMessage} />
        ) : null}

        {settingsView === "debug" ? (
          <section className="space-y-4">
            <div>
              <h2 className="text-sm font-semibold text-foreground mb-3">Logo</h2>
              <div className="flex justify-center">
                <div
                  className="logo-rgb-bg h-48 w-48"
                  aria-label="So logo"
                >
                  <span className="logo-so-mark text-[3.25rem]" data-text="So">
                    <span className="logo-so-face">So</span>
                  </span>
                </div>
              </div>
              <p className="mt-2 text-center text-xs text-muted">
                Screenshot this mark for favicon and app icons
              </p>
            </div>

            <div>
              <h2 className="text-sm font-semibold text-foreground mb-3">Debug data</h2>
              <textarea
                className="min-h-[100vh] w-full overflow-y-scroll rounded-lg border border-border bg-surface p-3 font-mono text-xs text-foreground"
                value={debugDataSnapshot}
                readOnly
              />
            </div>
          </section>
        ) : null}
      </div>

      {statusMessage ? (
        <div className="border-t border-border px-4 py-3">
          <p className="text-xs text-muted">{statusMessage}</p>
        </div>
      ) : null}
    </div>
  );
}
