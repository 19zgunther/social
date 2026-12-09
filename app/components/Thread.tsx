"use client";

import {
  FormEvent,
  KeyboardEvent,
  MouseEvent,
  SetStateAction,
  TouchEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { CloseIcon, CopyIcon, EditIcon, VideoIcon } from "@/app/components/Icons";
import CameraModal from "@/app/components/Camera";
import ThreadComposerAttachMenu from "@/app/components/ThreadComposerAttachMenu";
import { DONT_SWIPE_TABS_CLASSNAME } from "@/app/components/utils/useTabNavigation";
import ImageViewerModal from "@/app/components/ImageViewerModal";
import CachedImage from "@/app/components/utils/CachedImage";
import EmojiPicker from "@/app/components/utils/EmojiPicker";
import {
  prepareImageForUpload,
  type PreparedImageUpload,
} from "@/app/components/utils/client_file_storage_utils";
import VideoCall from "@/app/components/VideoCall";
import { reportClientError } from "@/app/lib/errorReport";
import {
  ThreadMessageBubbleContent,
  threadMessageBubbleShellClassName,
  threadMessageBubbleShellStyle,
} from "@/app/components/ThreadMessageBubbleContent";
import MentionComposer from "@/app/components/utils/MentionComposer";
import {
  primeMentionUsernameCache,
  resolveMentionUsernameToUserId,
} from "@/app/lib/mentionResolveClient";
import {
  ApiError,
  ImageOverlayData,
  MessageData,
  SyncResponse,
  ThreadItem,
  ThreadMember,
  ThreadMembersResponse,
  ThreadMessage,
  ThreadMessagesResponse,
  ThreadSendResponse,
} from "@/app/types/interfaces";
import { readCacheValue, writeCacheValue } from "@/app/lib/cacheSystem";
import {
  CustomEmoji,
  customEmojiUuidFromToken,
} from "@/app/lib/customEmojiCanvas";
import { isEmojiOnlyText } from "@/app/lib/notification_text";
import {
  deleteThreadReplyCollapsed,
  readThreadReplyCollapsedSet,
  writeThreadReplyCollapsed,
} from "@/app/lib/threadReplyCollapseCache";
import ThreadAvatar from "@/app/components/ThreadAvatar";
import UserProfileImage from "@/app/components/UserProfileImage";
import BackButton from "./utils/BackButton";
import { Button, IconButton } from "@/app/ui-components";

type ThreadProps = {
  currentUserId: string;
  currentUsername: string;
  onBack: () => void;
  setThreadSettingsOpen: () => void;
  selectedThread: ThreadItem;
  setSelectedThread: (value: SetStateAction<ThreadItem | null>) => void;
  onViewUserProfile?: (userId: string) => void;
};

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const BOTTOM_FOLLOW_THRESHOLD_PX = 80;
const BOTTOM_SWIPE_TRIGGER_PX = 48;
const MIN_BOTTOM_SWIPE_SPINNER_MS = 1_000;
/** Hold duration before opening message actions (reply, etc.). */
const MESSAGE_LONG_PRESS_TO_REPLY_MS = 500;
/** Quick reactions shown on the message options overlay (before EmojiPicker). */
const MESSAGE_OPTIONS_QUICK_EMOJIS = ["❤️", "👍", "😄", "😂", "❓", "‼️"] as const;
/** Portal stack: below EmojiPicker (2000). */
const MESSAGE_OPTIONS_OVERLAY_Z = 1950;
const THREAD_MESSAGES_CACHE_KEY_PREFIX = "thread_messages_v1_";
const TIMESTAMP_REVEAL_MAX_PX = 68;
const TIMESTAMP_REVEAL_SETTLE_MS = 180;
const DATE_SEPARATOR_GAP_MS = 3 * 60 * 60 * 1000;
const MESSAGE_AVATAR_SIZE_PX = 28;

type ThreadMessagesCachePayload = ThreadMessagesResponse & {
  cached_at: number;
};

const isNearBottom = (element: HTMLDivElement): boolean =>
  element.scrollHeight - element.scrollTop - element.clientHeight < BOTTOM_FOLLOW_THRESHOLD_PX;
const formatMessageTimestamp = (value: string): string => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  return date.toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
};
const ONE_WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const FOUR_MONTHS_MS = 120 * 24 * 60 * 60 * 1000;
const formatDateSeparator = (value: string): string => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  const ageMs = Date.now() - date.getTime();
  if (ageMs >= FOUR_MONTHS_MS) {
    return date.toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
  }
  if (ageMs >= ONE_WEEK_MS) {
    return date.toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
  }
  return date.toLocaleString(undefined, {
    weekday: "long",
    hour: "numeric",
    minute: "2-digit",
  });
};
const shouldShowDateSeparator = (
  previousCreatedAt: string | null,
  currentCreatedAt: string,
): boolean => {
  if (!previousCreatedAt) {
    return true;
  }
  const previousMs = new Date(previousCreatedAt).getTime();
  const currentMs = new Date(currentCreatedAt).getTime();
  if (Number.isNaN(previousMs) || Number.isNaN(currentMs)) {
    return false;
  }
  return currentMs - previousMs >= DATE_SEPARATOR_GAP_MS;
};
const postWithAuth = async (path: string, body: unknown): Promise<Response> => {
  return fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
};

const mergeMessagesById = (
  currentMessages: ThreadMessage[],
  newMessages: ThreadMessage[],
): ThreadMessage[] => {
  const byId = new Map<string, ThreadMessage>();
  for (const message of currentMessages) {
    byId.set(message.id, message);
  }
  for (const message of newMessages) {
    const existingMessage = byId.get(message.id);
    byId.set(message.id, {
      ...existingMessage,
      ...message,
      image_url: message.image_url ?? existingMessage?.image_url ?? null,
      image_access_grant: message.image_access_grant ?? existingMessage?.image_access_grant ?? null,
    });
  }

  return Array.from(byId.values()).sort((a, b) => {
    const createdAtDiff = new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
    if (createdAtDiff !== 0) {
      return createdAtDiff;
    }
    return a.id.localeCompare(b.id);
  });
};

const threadMessageHasRenderableImage = (message: ThreadMessage): boolean =>
  Boolean(
    message.image_id &&
      (message.image_url || (message.image_access_grant && message.created_by)),
  );

const clampOverlayYRatio = (value: number): number => {
  if (Number.isNaN(value)) {
    return 0.5;
  }
  return Math.min(0.9, Math.max(0.1, value));
};

const toImageOverlayData = (data: MessageData | null | undefined): ImageOverlayData | null => {
  if (!data || typeof data !== "object" || !data.image_overlay) {
    return null;
  }

  const overlay = data.image_overlay;
  if (!overlay || typeof overlay.text !== "string" || typeof overlay.y_ratio !== "number") {
    return null;
  }

  const trimmedText = overlay.text.trim();
  if (!trimmedText) {
    return null;
  }

  return {
    text: trimmedText,
    y_ratio: clampOverlayYRatio(overlay.y_ratio),
  };
};

export default function Thread({
  currentUserId,
  currentUsername,
  onBack,
  setThreadSettingsOpen,
  selectedThread,
  setSelectedThread,
  onViewUserProfile,
}: ThreadProps) {
  const [messages, setMessages] = useState<ThreadMessage[]>([]);
  const [messageDraft, setMessageDraft] = useState("");
  const [memberIdentifier, setMemberIdentifier] = useState("");
  const [isLoadingMessages, setIsLoadingMessages] = useState(false);
  const [isLoadingOlderMessages, setIsLoadingOlderMessages] = useState(false);
  const [isLoadingBottomSwipeRefresh, setIsLoadingBottomSwipeRefresh] = useState(false);
  const [hasMoreOlderMessages, setHasMoreOlderMessages] = useState(false);
  const [oldestLoadedMessageId, setOldestLoadedMessageId] = useState<string | null>(null);
  const [isSendingMessage, setIsSendingMessage] = useState(false);
  const [isLoadingMembers, setIsLoadingMembers] = useState(false);
  const [isUpdatingMembers, setIsUpdatingMembers] = useState(false);
  const [members, setMembers] = useState<ThreadMember[]>([]);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isVideoCallOpen, setIsVideoCallOpen] = useState(false);
  const [memberFormError, setMemberFormError] = useState("");
  const [statusMessage, setStatusMessage] = useState("");
  const [isComposerFocused, setIsComposerFocused] = useState(false);
  const [isCameraModalOpen, setIsCameraModalOpen] = useState(false);
  const [cameraInitialFile, setCameraInitialFile] = useState<File | null>(null);
  const [pendingPhotos, setPendingPhotos] = useState<
    Array<PreparedImageUpload & { id: string }>
  >([]);
  const isFollowingBottomRef = useRef(true);
  const [showNewMessagesButton, setShowNewMessagesButton] = useState(false);
  const [replyTargetMessageId, setReplyTargetMessageId] = useState<string | null>(null);
  const [editTargetMessageId, setEditTargetMessageId] = useState<string | null>(null);
  const [activeOptionsMessageId, setActiveOptionsMessageId] = useState<string | null>(null);
  const [collapsedReplyMessageIds, setCollapsedReplyMessageIds] = useState<string[]>([]);
  const [imageViewer, setImageViewer] = useState<{
    signedUrl: string | null;
    imageId: string | null;
    imageAccessGrant?: string | null;
    imageStorageUserId?: string | null;
    imageThreadId?: string | null;
    alt: string;
  } | null>(null);
  const chatContainerRef = useRef<HTMLDivElement | null>(null);
  const composerTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const activeOptionsMessageIdRef = useRef<string | null>(null);
  const editTargetMessageIdRef = useRef<string | null>(null);
  const pendingBottomScrollRef = useRef<ScrollBehavior | null>(null);
  const pressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const messagesRef = useRef<ThreadMessage[]>([]);
  const timestampSwipeStartXRef = useRef(0);
  const timestampSwipeStartYRef = useRef(0);
  const timestampSwipeTrackingRef = useRef(false);
  const bottomSwipeStartYRef = useRef<number | null>(null);
  const bottomSwipeTriggeredRef = useRef(false);
  const timestampRevealPercentRef = useRef(0);
  const timestampRevealRafRef = useRef<number | null>(null);
  const [timestampRevealPercent, setTimestampRevealPercent] = useState(0);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  useLayoutEffect(() => {
    const element = composerTextareaRef.current;
    if (!element) {
      return;
    }
    element.style.height = "auto";
    element.style.height = `${element.scrollHeight}px`;
  }, [messageDraft]);

  const readErrorMessage = async (response: Response): Promise<string> => {
    try {
      const body = (await response.json()) as ApiError;
      return body.error?.message ?? "Request failed.";
    } catch {
      return "Request failed.";
    }
  };

  const cacheKeyForThread = (threadId: string): string =>
    `${THREAD_MESSAGES_CACHE_KEY_PREFIX}${threadId}`;

  const readThreadMessagesCache = useCallback(
    async (threadId: string): Promise<ThreadMessagesCachePayload | null> => {
      try {
        const cached = await readCacheValue<ThreadMessagesCachePayload>(cacheKeyForThread(threadId));
        if (!cached || !Array.isArray(cached.messages)) {
          return null;
        }
        return cached;
      } catch {
        return null;
      }
    },
    [],
  );

  const writeThreadMessagesCache = useCallback(
    async (threadId: string, payload: ThreadMessagesResponse): Promise<void> => {
      try {
        await writeCacheValue(cacheKeyForThread(threadId), {
          ...payload,
          cached_at: Date.now(),
        } satisfies ThreadMessagesCachePayload);
      } catch {
        // Best effort only.
      }
    },
    [],
  );

  useEffect(() => {
    if (!pendingBottomScrollRef.current) {
      return;
    }

    const behavior = pendingBottomScrollRef.current;
    pendingBottomScrollRef.current = null;

    requestAnimationFrame(() => {
      const container = chatContainerRef.current;
      if (!container) {
        return;
      }
      container.scrollTo({
        top: container.scrollHeight,
        behavior,
      });
      isFollowingBottomRef.current = true;
    });
  }, [messages.length]);

  useEffect(() => {
    return () => {
      if (pressTimerRef.current) {
        clearTimeout(pressTimerRef.current);
      }
      if (timestampRevealRafRef.current !== null) {
        cancelAnimationFrame(timestampRevealRafRef.current);
      }
    };
  }, []);

  const cancelTimestampRevealAnimation = () => {
    if (timestampRevealRafRef.current !== null) {
      cancelAnimationFrame(timestampRevealRafRef.current);
      timestampRevealRafRef.current = null;
    }
  };

  const setTimestampReveal = (value: number) => {
    const clamped = Math.max(0, Math.min(1, value));
    timestampRevealPercentRef.current = clamped;
    setTimestampRevealPercent(clamped);
  };

  const settleTimestampReveal = () => {
    const from = timestampRevealPercentRef.current;
    cancelTimestampRevealAnimation();
    if (from <= 0) {
      setTimestampReveal(0);
      return;
    }

    const start = performance.now();
    const step = (now: number) => {
      const progress = Math.min(1, (now - start) / TIMESTAMP_REVEAL_SETTLE_MS);
      const eased = 1 - Math.pow(1 - progress, 3);
      const next = from * (1 - eased);
      setTimestampReveal(next);
      if (progress < 1) {
        timestampRevealRafRef.current = requestAnimationFrame(step);
      } else {
        timestampRevealRafRef.current = null;
      }
    };
    timestampRevealRafRef.current = requestAnimationFrame(step);
  };

  useEffect(() => {
    let isCancelled = false;

    setMessages([]);
    setMembers([]);
    setMessageDraft("");
    setMemberIdentifier("");
    setIsSettingsOpen(false);
    setStatusMessage("");
    setMemberFormError("");
    setShowNewMessagesButton(false);
    setHasMoreOlderMessages(false);
    setOldestLoadedMessageId(null);
    setIsLoadingOlderMessages(false);
    setIsCameraModalOpen(false);
    setCameraInitialFile(null);
    setPendingPhotos([]);
    setImageViewer(null);
    setCollapsedReplyMessageIds([]);

    const loadThread = async () => {
      setIsLoadingMessages(true);
      setIsLoadingMembers(true);
      const thread = selectedThread;

      try {
        const cached = await readThreadMessagesCache(thread.id);
        if (!isCancelled && cached) {
          setSelectedThread((previousThread: ThreadItem | null) => ({
            ...previousThread as ThreadItem,
            name: cached.thread.name,
            owner_user_id: cached.thread.owner_user_id,
            image_id: cached.thread.image_id ?? previousThread?.image_id ?? null,
            image_url: cached.thread.image_url ?? null,
            image_access_grant: cached.thread.image_access_grant ?? null,
            event_background_image_id: cached.thread.event_background_image_id ?? null,
            event_background_image_access_grant: cached.thread.event_background_image_access_grant ?? null,
            is_direct: cached.thread.is_direct ?? previousThread?.is_direct,
            member_user_ids: previousThread?.member_user_ids,
          }));
          setMessages(cached.messages);
          setHasMoreOlderMessages(cached.has_more_older);
          setOldestLoadedMessageId(cached.next_cursor_message_id);
          pendingBottomScrollRef.current = "instant";
          setIsLoadingMessages(false);
        }

        const response = await postWithAuth("/api/thread-messages", { thread_id: thread.id });
        if (!response.ok) {
          if (!isCancelled) {
            const message = await readErrorMessage(response);
            reportClientError(
              "thread_messages_client",
              new Error(`thread-messages HTTP ${response.status}: ${message}`),
              { thread_id: thread.id, httpStatus: response.status },
            );
            setStatusMessage(message);
            setMessages([]);
          }
        } else {
          const payload = (await response.json()) as ThreadMessagesResponse;

          if (!isCancelled) {
            setSelectedThread((previousThread: ThreadItem | null) => ({
              ...previousThread as ThreadItem,
              name: payload.thread.name,
              owner_user_id: payload.thread.owner_user_id,
              image_id: payload.thread.image_id ?? previousThread?.image_id ?? null,
              image_url: payload.thread.image_url ?? null,
              image_access_grant: payload.thread.image_access_grant ?? null,
              event_background_image_id: payload.thread.event_background_image_id ?? null,
              event_background_image_access_grant: payload.thread.event_background_image_access_grant ?? null,
              is_direct: payload.thread.is_direct ?? previousThread?.is_direct,
              member_user_ids: previousThread?.member_user_ids,
            }));
            setMessages(payload.messages);
            setHasMoreOlderMessages(payload.has_more_older);
            setOldestLoadedMessageId(payload.next_cursor_message_id);
            pendingBottomScrollRef.current = "instant";
          }

          void writeThreadMessagesCache(thread.id, payload);
        }
      } catch (error) {
        if (!isCancelled) {
          reportClientError("thread_messages_client", error, { thread_id: thread.id });
          setStatusMessage(error instanceof Error ? error.message : "Failed to load thread.");
          setMessages([]);
        }
      } finally {
        if (!isCancelled) {
          setIsLoadingMessages(false);
        }
      }

      try {
        const membersResponse = await postWithAuth("/api/thread-members", { thread_id: thread.id });
        if (!membersResponse.ok) {
          if (!isCancelled) {
            setStatusMessage(await readErrorMessage(membersResponse));
            setMembers([]);
          }
          return;
        }

        const membersPayload = (await membersResponse.json()) as ThreadMembersResponse;
        if (!isCancelled) {
          setMembers(membersPayload.members);
          primeMentionUsernameCache(
            membersPayload.members.map((member) => ({
              user_id: member.user_id,
              username: member.username,
            })),
          );
          setSelectedThread((previousThread: ThreadItem | null) => {
            if (!previousThread) {
              return previousThread;
            }
            return {
              ...previousThread,
              member_user_ids: membersPayload.members.map((member) => member.user_id),
            };
          });
        }
      } catch (error) {
        if (!isCancelled) {
          setStatusMessage(error instanceof Error ? error.message : "Failed to load members.");
          setMembers([]);
        }
      } finally {
        if (!isCancelled) {
          setIsLoadingMembers(false);
        }
      }
    };

    void loadThread();

    return () => {
      isCancelled = true;
    };
  }, [readThreadMessagesCache, writeThreadMessagesCache]);

  const loadOlderMessages = async () => {
    if (
      !hasMoreOlderMessages ||
      !oldestLoadedMessageId ||
      isLoadingOlderMessages ||
      isLoadingMessages
    ) {
      return;
    }

    const container = chatContainerRef.current;
    const previousScrollHeight = container?.scrollHeight ?? 0;
    const previousScrollTop = container?.scrollTop ?? 0;
    setIsLoadingOlderMessages(true);

    try {
      const response = await postWithAuth("/api/thread-messages", {
        thread_id: selectedThread.id,
        cursor_message_id: oldestLoadedMessageId,
      });

      if (!response.ok) {
        const message = await readErrorMessage(response);
        reportClientError(
          "thread_messages_client",
          new Error(`thread-messages older HTTP ${response.status}: ${message}`),
          {
            thread_id: selectedThread.id,
            cursor_message_id: oldestLoadedMessageId,
            httpStatus: response.status,
          },
        );
        setStatusMessage(message);
        return;
      }

      const payload = (await response.json()) as ThreadMessagesResponse;

      if (payload.messages.length > 0) {
        setMessages((previousMessages) => [...payload.messages, ...previousMessages]);
        setOldestLoadedMessageId(payload.next_cursor_message_id);
      }
      setHasMoreOlderMessages(payload.has_more_older);

      requestAnimationFrame(() => {
        const activeContainer = chatContainerRef.current;
        if (!activeContainer) {
          return;
        }
        const newScrollHeight = activeContainer.scrollHeight;
        activeContainer.scrollTop = newScrollHeight - previousScrollHeight + previousScrollTop;
      });
    } catch (error) {
      reportClientError("thread_messages_client", error, {
        thread_id: selectedThread.id,
        cursor_message_id: oldestLoadedMessageId,
        older: true,
      });
      setStatusMessage(error instanceof Error ? error.message : "Failed to load older messages.");
    } finally {
      setIsLoadingOlderMessages(false);
    }
  };

  const onChatScroll = () => {
    const container = chatContainerRef.current;
    if (!container) {
      return;
    }

    isFollowingBottomRef.current = isNearBottom(container);

    if (isNearBottom(container)) {
      setShowNewMessagesButton(false);
    }

    if (container.scrollTop > 40) {
      return;
    }
    void loadOlderMessages();
  };

  const onTimestampSwipeStart = (event: TouchEvent<HTMLDivElement>) => {
    const touch = event.touches[0];
    if (!touch) {
      return;
    }
    timestampSwipeStartXRef.current = touch.clientX;
    timestampSwipeStartYRef.current = touch.clientY;
    timestampSwipeTrackingRef.current = true;
    cancelTimestampRevealAnimation();
  };

  const triggerBottomSwipeRefresh = async (): Promise<void> => {
    if (isLoadingBottomSwipeRefresh || isLoadingMessages || isLoadingOlderMessages) {
      return;
    }

    const startedAt = Date.now();
    setIsLoadingBottomSwipeRefresh(true);
    try {
      await applyLatestMessagesFromServer("always");
    } finally {
      const elapsed = Date.now() - startedAt;
      if (elapsed < MIN_BOTTOM_SWIPE_SPINNER_MS) {
        await sleep(MIN_BOTTOM_SWIPE_SPINNER_MS - elapsed);
      }
      setIsLoadingBottomSwipeRefresh(false);
    }
  };

  const onBottomSwipeStart = (event: TouchEvent<HTMLDivElement>) => {
    const touch = event.touches[0];
    if (!touch) {
      bottomSwipeStartYRef.current = null;
      bottomSwipeTriggeredRef.current = false;
      return;
    }
    const container = chatContainerRef.current;
    if (!container || !isNearBottom(container)) {
      bottomSwipeStartYRef.current = null;
      bottomSwipeTriggeredRef.current = false;
      return;
    }
    bottomSwipeStartYRef.current = touch.clientY;
    bottomSwipeTriggeredRef.current = false;
  };

  const onBottomSwipeMove = (event: TouchEvent<HTMLDivElement>) => {
    const startY = bottomSwipeStartYRef.current;
    if (startY === null || bottomSwipeTriggeredRef.current) {
      return;
    }
    const touch = event.touches[0];
    if (!touch) {
      return;
    }
    const deltaY = touch.clientY - startY;
    if (deltaY > -BOTTOM_SWIPE_TRIGGER_PX) {
      return;
    }
    bottomSwipeTriggeredRef.current = true;
    void triggerBottomSwipeRefresh();
  };

  const onBottomSwipeEnd = () => {
    bottomSwipeStartYRef.current = null;
    bottomSwipeTriggeredRef.current = false;
  };

  const onTimestampSwipeMove = (event: TouchEvent<HTMLDivElement>) => {
    if (!timestampSwipeTrackingRef.current) {
      return;
    }
    const touch = event.touches[0];
    if (!touch) {
      return;
    }

    const deltaX = touch.clientX - timestampSwipeStartXRef.current;
    const deltaY = touch.clientY - timestampSwipeStartYRef.current;

    // Keep regular vertical scrolling responsive and only react to mostly-horizontal drags.
    if (Math.abs(deltaY) > Math.abs(deltaX) * 1.2) {
      return;
    }

    const nextPercent = Math.max(0, Math.min(1, -deltaX / TIMESTAMP_REVEAL_MAX_PX));
    setTimestampReveal(nextPercent);
  };

  const onTimestampSwipeEnd = () => {
    if (!timestampSwipeTrackingRef.current) {
      return;
    }
    timestampSwipeTrackingRef.current = false;
    settleTimestampReveal();
  };

  const applyLatestMessagesFromServer = useCallback(
    async (scrollHintMode: "always" | "onlyWhenNew") => {
      const threadId = selectedThread.id;
      const container = chatContainerRef.current;
      const wasNearBottom = container ? isNearBottom(container) : false;

      const latestResponse = await postWithAuth("/api/thread-messages", {
        thread_id: threadId,
      });

      if (!latestResponse.ok) {
        return;
      }

      const latestPayload = (await latestResponse.json()) as ThreadMessagesResponse;

      setSelectedThread((previousThread: ThreadItem | null) => ({
        ...(previousThread as ThreadItem),
        name: latestPayload.thread.name,
        owner_user_id: latestPayload.thread.owner_user_id,
        image_id: latestPayload.thread.image_id ?? previousThread?.image_id ?? null,
        image_url: latestPayload.thread.image_url ?? null,
        image_access_grant: latestPayload.thread.image_access_grant ?? null,
        event_background_image_id: latestPayload.thread.event_background_image_id ?? null,
        event_background_image_access_grant: latestPayload.thread.event_background_image_access_grant ?? null,
        is_direct: latestPayload.thread.is_direct ?? previousThread?.is_direct,
        member_user_ids: previousThread?.member_user_ids,
      }));

      const previousSnapshot = messagesRef.current;
      const prevIds = new Set(previousSnapshot.map((message) => message.id));
      const hasNewMessage = latestPayload.messages.some((message) => !prevIds.has(message.id));

      setMessages((previousMessages) => mergeMessagesById(previousMessages, latestPayload.messages));
      setHasMoreOlderMessages((previousValue) => previousValue || latestPayload.has_more_older);
      setOldestLoadedMessageId(
        (previousCursorId) => previousCursorId ?? latestPayload.next_cursor_message_id,
      );

      void writeThreadMessagesCache(threadId, latestPayload);

      const shouldUpdateScrollHints =
        scrollHintMode === "always" ||
        (scrollHintMode === "onlyWhenNew" && hasNewMessage);

      if (!shouldUpdateScrollHints) {
        return;
      }

      if (wasNearBottom) {
        pendingBottomScrollRef.current = "smooth";
        setShowNewMessagesButton(false);
        isFollowingBottomRef.current = true;
      } else {
        setShowNewMessagesButton(true);
        isFollowingBottomRef.current = false;
      }
    },
    [selectedThread.id, writeThreadMessagesCache],
  );

  useEffect(() => {
    let isCancelled = false;

    const pollSyncEvents = async () => {
      while (!isCancelled) {
        try {
          const syncResponse = await postWithAuth("/api/sync", {
            timeout_ms: 25_000,
            max_events: 20,
          });

          if (!syncResponse.ok) {
            if (syncResponse.status === 401) {
              return;
            }
            await sleep(1_000);
            continue;
          }

          const payload = (await syncResponse.json()) as SyncResponse;
          if (payload.events.length === 0) {
            continue;
          }

          const needsThreadRefresh = payload.events.some(
            (event) =>
              (event.type === "thread_message_posted" ||
                event.type === "thread_message_updated") &&
              event.thread_id === selectedThread.id,
          );

          if (!needsThreadRefresh) {
            continue;
          }

          await applyLatestMessagesFromServer("always");
        } catch {
          await sleep(1_000);
        }
      }
    };

    void pollSyncEvents();

    return () => {
      isCancelled = true;
    };
  }, [applyLatestMessagesFromServer, selectedThread.id, currentUserId]);

  useEffect(() => {
    if (isLoadingMessages) {
      return;
    }

    let cancelled = false;
    const tick = async () => {
      if (cancelled) {
        return;
      }
      await applyLatestMessagesFromServer("onlyWhenNew");
    };

    const intervalId = window.setInterval(() => {
      void tick();
    }, 20_000);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, [applyLatestMessagesFromServer, isLoadingMessages, selectedThread.id]);

  const sendThreadMessage = async ({
    text,
    imageBase64Data,
    imageMimeType,
    imagePreviewDataUrl,
    imageOverlay,
    replyToMessageId,
    clearDraftOnSuccess,
  }: {
    text: string;
    imageBase64Data?: string;
    imageMimeType?: string;
    imagePreviewDataUrl?: string;
    imageOverlay?: ImageOverlayData;
    replyToMessageId?: string;
    clearDraftOnSuccess?: boolean;
  }): Promise<void> => {
    setIsSendingMessage(true);
    setStatusMessage("");
    const effectiveReplyTargetMessageId = replyToMessageId ?? replyTargetMessageId;

    const trimmedText = text.trim();
    const messageData = imageOverlay
      ? {
        image_overlay: {
          text: imageOverlay.text.trim(),
          y_ratio: clampOverlayYRatio(imageOverlay.y_ratio),
        },
      }
      : undefined;

    try {
      const response = await postWithAuth("/api/thread-send", {
        thread_id: selectedThread.id,
        text: trimmedText,
        ...(effectiveReplyTargetMessageId
          ? { reply_to_message_id: effectiveReplyTargetMessageId }
          : {}),
        ...(imageBase64Data && imageMimeType
          ? {
            image_base64_data: imageBase64Data,
            image_mime_type: imageMimeType,
          }
          : {}),
        ...(messageData ? { message_data: messageData } : {}),
      });

      if (!response.ok) {
        throw new Error(await readErrorMessage(response));
      }

      const payload = (await response.json()) as ThreadSendResponse;
      const newMessage = {
        ...payload.message,
        image_url: payload.message.image_url ?? imagePreviewDataUrl ?? null,
        data: payload.message.data ?? messageData ?? null,
        direct_reply_count: 0,
      };

      setMessages((previous) => [...previous, newMessage]);
      if (!oldestLoadedMessageId) {
        setOldestLoadedMessageId(payload.message.id);
      }

      if (clearDraftOnSuccess) {
        setMessageDraft("");
      }

      setShowNewMessagesButton(false);
      isFollowingBottomRef.current = true;
      if (effectiveReplyTargetMessageId) {
        const toUncollapse: string[] = [];
        let cursor: ThreadMessage | undefined = messageById.get(effectiveReplyTargetMessageId);
        let safety = 0;
        while (cursor && safety < 100) {
          toUncollapse.push(cursor.id);
          if (!cursor.parent_id || cursor.parent_id === selectedThread.id) {
            break;
          }
          cursor = messageById.get(cursor.parent_id);
          safety += 1;
        }
        for (const id of toUncollapse) {
          void deleteThreadReplyCollapsed(id);
        }
        setCollapsedReplyMessageIds((previous) => {
          const drop = new Set(toUncollapse);
          return previous.filter((id) => !drop.has(id));
        });
      }
      setReplyTargetMessageId(null);
      setActiveOptionsMessageId(null);
      pendingBottomScrollRef.current = "smooth";
    } finally {
      setIsSendingMessage(false);
    }
  };

  const onSendMessage = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!messageDraft.trim() && pendingPhotos.length === 0) {
      return;
    }

    if (editTargetMessageId) {
      await onEditMessage();
      return;
    }

    const photosToSend = [...pendingPhotos];
    const caption = messageDraft;

    try {
      if (photosToSend.length === 0) {
        await sendThreadMessage({
          text: caption,
          clearDraftOnSuccess: true,
        });
        return;
      }

      for (let index = 0; index < photosToSend.length; index += 1) {
        const photo = photosToSend[index];
        await sendThreadMessage({
          text: index === 0 ? caption : "",
          imageBase64Data: photo.base64Data,
          imageMimeType: photo.mimeType,
          imagePreviewDataUrl: photo.previewDataUrl,
          clearDraftOnSuccess: index === 0,
        });
        setPendingPhotos((previous) => previous.filter((entry) => entry.id !== photo.id));
      }
    } catch (error) {
      reportClientError("thread_send_client", error, {
        kind: photosToSend.length > 0 ? "photo" : "text",
        thread_id: selectedThread.id,
        textLength: caption.trim().length,
        photoCount: photosToSend.length,
      });
      setStatusMessage(error instanceof Error ? error.message : "Failed to send message.");
    }
  };

  const openCameraModal = (initialFile: File | null = null) => {
    if (editTargetMessageId) {
      return;
    }
    setPendingPhotos([]);
    setCameraInitialFile(initialFile);
    setIsCameraModalOpen(true);
  };

  const onAttachUploadedPhotos = async (files: File[]) => {
    if (editTargetMessageId || files.length === 0) {
      return;
    }
    try {
      const preparedPhotos: Array<PreparedImageUpload & { id: string }> = [];
      for (const file of files) {
        const prepared = await prepareImageForUpload(file);
        preparedPhotos.push({
          ...prepared,
          id: crypto.randomUUID(),
        });
      }
      setPendingPhotos((previous) => [...previous, ...preparedPhotos]);
      setIsComposerFocused(true);
      requestAnimationFrame(() => {
        composerTextareaRef.current?.focus();
      });
    } catch (error) {
      reportClientError("thread_send_client", error, {
        kind: "photo_attach",
        thread_id: selectedThread.id,
        fileCount: files.length,
      });
      setStatusMessage(error instanceof Error ? error.message : "Could not use that image.");
    }
  };

  const closeCameraModal = () => {
    setIsCameraModalOpen(false);
    setCameraInitialFile(null);
  };

  const onSendComposerEmoji = async (emoji: string) => {
    if (!emoji.trim()) {
      return;
    }

    try {
      await sendThreadMessage({
        text: emoji,
        replyToMessageId: replyTargetMessageId ?? undefined,
        clearDraftOnSuccess: false,
      });
    } catch (error) {
      reportClientError("thread_send_client", error, {
        kind: "emoji",
        thread_id: selectedThread.id,
      });
      setStatusMessage(error instanceof Error ? error.message : "Failed to send emoji.");
    }
  };

  const onSendPhotoFromCamera = async (payload: {
    file: File;
    overlayText: string;
    overlayYRatio: number;
  }) => {
    try {
      const preparedImage = await prepareImageForUpload(payload.file);
      await sendThreadMessage({
        text: "",
        imageBase64Data: preparedImage.base64Data,
        imageMimeType: preparedImage.mimeType,
        imagePreviewDataUrl: preparedImage.previewDataUrl,
        imageOverlay: payload.overlayText.trim()
          ? {
            text: payload.overlayText.trim(),
            y_ratio: payload.overlayYRatio,
          }
          : undefined,
        clearDraftOnSuccess: false,
      });
    } catch (error) {
      reportClientError("thread_send_client", error, {
        kind: "photo",
        thread_id: selectedThread.id,
        fileType: payload.file.type,
        fileSize: payload.file.size,
      });
      setStatusMessage(error instanceof Error ? error.message : "Failed to send photo.");
      throw error;
    }
  };

  const messageById = new Map(messages.map((message) => [message.id, message]));

  const activeOptionsMessage = useMemo(
    () =>
      activeOptionsMessageId ? messages.find((m) => m.id === activeOptionsMessageId) ?? null : null,
    [activeOptionsMessageId, messages],
  );

  const messageIdsFingerprint = useMemo(
    () =>
      [...new Set(messages.map((message) => message.id))]
        .sort()
        .join(","),
    [messages],
  );

  const collapsedReplyIdSet = useMemo(
    () => new Set(collapsedReplyMessageIds),
    [collapsedReplyMessageIds],
  );

  useEffect(() => {
    const unique = [...new Set(messages.map((message) => message.id))];
    if (unique.length === 0) {
      setCollapsedReplyMessageIds([]);
      return;
    }

    let cancelled = false;
    void readThreadReplyCollapsedSet(unique).then((fromDb) => {
      if (cancelled) {
        return;
      }
      setCollapsedReplyMessageIds((previous) => {
        const next = new Set<string>(fromDb);
        for (const id of previous) {
          if (unique.includes(id)) {
            next.add(id);
          }
        }
        return [...next];
      });
    });

    return () => {
      cancelled = true;
    };
  }, [selectedThread.id, messageIdsFingerprint]);

  activeOptionsMessageIdRef.current = activeOptionsMessageId;
  editTargetMessageIdRef.current = editTargetMessageId;

  const closeMessageOptionsOverlay = useCallback(() => {
    const activeId = activeOptionsMessageIdRef.current;
    const editId = editTargetMessageIdRef.current;
    setActiveOptionsMessageId(null);
    if (activeId !== null) {
      setReplyTargetMessageId((reply) => (reply === activeId ? null : reply));
      if (editId === activeId) {
        setEditTargetMessageId(null);
        setMessageDraft("");
      }
    }
  }, []);

  useEffect(() => {
    if (!activeOptionsMessageId) {
      return;
    }
    const exists = messages.some((m) => m.id === activeOptionsMessageId);
    if (!exists) {
      const missingId = activeOptionsMessageId;
      setActiveOptionsMessageId(null);
      setReplyTargetMessageId((reply) => (reply === missingId ? null : reply));
      setEditTargetMessageId((edit) => (edit === missingId ? null : edit));
      if (editTargetMessageId === missingId) {
        setMessageDraft("");
      }
    }
  }, [activeOptionsMessageId, messages, editTargetMessageId]);

  useEffect(() => {
    if (!activeOptionsMessageId) {
      return;
    }
    const onKeyDown = (event: WindowEventMap["keydown"]) => {
      if (event.key === "Escape") {
        closeMessageOptionsOverlay();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [activeOptionsMessageId, closeMessageOptionsOverlay]);

  useEffect(() => {
    if (!activeOptionsMessageId) {
      return;
    }
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [activeOptionsMessageId]);

  const isHiddenUnderCollapsedParent = (message: ThreadMessage): boolean => {
    let cursorId: string | null = message.parent_id;
    let safety = 0;
    while (cursorId && cursorId !== selectedThread.id && safety < 100) {
      if (collapsedReplyIdSet.has(cursorId)) {
        return true;
      }
      cursorId = messageById.get(cursorId)?.parent_id ?? null;
      safety += 1;
    }
    return false;
  };

  const toggleRepliesCollapsedForMessageId = (messageId: string) => {
    setCollapsedReplyMessageIds((previous) => {
      if (previous.includes(messageId)) {
        void deleteThreadReplyCollapsed(messageId);
        return previous.filter((id) => id !== messageId);
      }
      void writeThreadReplyCollapsed(messageId);
      return [...previous, messageId];
    });
  };

  const visibleMessages = messages.filter((message) => {
    const hasText = message.text.trim().length > 0;
    const hasImage = threadMessageHasRenderableImage(message);
    const hasOverlay = Boolean(toImageOverlayData(message.data));
    // Hide pure signaling / data-only messages (e.g., video call signals) from the chat UI.
    return hasText || hasImage || hasOverlay;
  });

  const rootMessages = visibleMessages.filter((message) => message.parent_id === selectedThread.id);
  const childMessagesByParentId = new Map<string, ThreadMessage[]>();
  for (const message of visibleMessages) {
    if (!message.parent_id || message.parent_id === selectedThread.id) {
      continue;
    }

    const existing = childMessagesByParentId.get(message.parent_id) ?? [];
    existing.push(message);
    childMessagesByParentId.set(message.parent_id, existing);
  }

  const cancelPressTimer = () => {
    if (pressTimerRef.current) {
      clearTimeout(pressTimerRef.current);
      pressTimerRef.current = null;
    }
  };

  const startLongPress = (messageId: string) => {
    cancelPressTimer();
    pressTimerRef.current = setTimeout(() => {
      setActiveOptionsMessageId(messageId);
      setReplyTargetMessageId(messageId);
      setEditTargetMessageId(null);
    }, MESSAGE_LONG_PRESS_TO_REPLY_MS);
  };

  const onEditMessage = async () => {
    const editingId = editTargetMessageId;
    if (!editingId || !messageDraft.trim()) {
      return;
    }

    setIsSendingMessage(true);
    setStatusMessage("");

    try {
      const response = await postWithAuth("/api/thread-edit", {
        thread_id: selectedThread.id,
        message_id: editingId,
        text: messageDraft,
      });
      if (!response.ok) {
        setStatusMessage(await readErrorMessage(response));
        return;
      }

      const payload = (await response.json()) as ThreadSendResponse;
      setMessages((previousMessages) =>
        previousMessages.map((message) =>
          message.id === payload.message.id
            ? {
              ...message,
              text: payload.message.text,
            }
            : message,
        ),
      );
      setMessageDraft("");
      setEditTargetMessageId(null);
      setActiveOptionsMessageId((active) => (active === editingId ? null : active));
      setReplyTargetMessageId((reply) => (reply === editingId ? null : reply));
    } catch (error) {
      setStatusMessage(error instanceof Error ? error.message : "Failed to edit message.");
    } finally {
      setIsSendingMessage(false);
    }
  };

  const onSendEmojiReply = async (replyToMessageId: string, emoji: string) => {
    if (!emoji.trim()) {
      return;
    }

    setActiveOptionsMessageId(null);
    setEditTargetMessageId(null);
    setReplyTargetMessageId(null);

    try {
      await sendThreadMessage({
        text: emoji,
        replyToMessageId,
        clearDraftOnSuccess: false,
      });
    } catch (error) {
      setStatusMessage(error instanceof Error ? error.message : "Failed to send emoji reply.");
    }
  };

  const onMessageOptionsOverlayRootClick = (event: MouseEvent<HTMLDivElement>) => {
    const { target } = event;
    if (!(target instanceof Element)) {
      return;
    }
    if (
      target.closest(
        'button, a, input, textarea, select, label, [role="button"], [contenteditable="true"], canvas, form',
      )
    ) {
      return;
    }
    closeMessageOptionsOverlay();
  };

  const copyActiveOptionsMessage = async (message: ThreadMessage) => {
    const text = message.text.trim();
    const fallback = message.image_url?.trim() ?? "";
    const toCopy =
      text ||
      fallback ||
      (threadMessageHasRenderableImage(message) ? "[Image]" : "");
    if (!toCopy) {
      setStatusMessage("Nothing to copy.");
      closeMessageOptionsOverlay();
      return;
    }
    try {
      await navigator.clipboard.writeText(toCopy);
      setStatusMessage("Copied.");
      closeMessageOptionsOverlay();
    } catch {
      setStatusMessage("Could not copy.");
    }
  };

  const renderOptionsTargetBubble = (message: ThreadMessage, depth: number) => {
    const isOwnMessage = message.created_by === currentUserId;
    const hasText = message.text.trim().length > 0;
    const hasImage = threadMessageHasRenderableImage(message);
    const isImageOnly = hasImage && !hasText;
    const isEmojiOnly = !hasImage && isEmojiOnlyText(message.text);
    const messageImageOverlay = toImageOverlayData(message.data);

    return (
      <div
        className={threadMessageBubbleShellClassName(isOwnMessage, isImageOnly, depth, "static", isEmojiOnly)}
        style={threadMessageBubbleShellStyle(depth)}
      >
        <ThreadMessageBubbleContent
          message={message}
          messageImageOverlay={messageImageOverlay}
          imageInteraction="options"
          onMentionClick={onViewUserProfile ? onMentionClick : undefined}
          onOpenImageViewer={() => {
            setImageViewer({
              signedUrl: message.image_url,
              imageId: message.image_id,
              imageAccessGrant: message.image_access_grant ?? null,
              imageStorageUserId: message.created_by,
              alt: "Thread message attachment",
            });
          }}
        />
      </div>
    );
  };

  const renderMessage = (
    message: ThreadMessage,
    depth: number,
    options?: {
      showDateSeparator?: boolean;
      showSenderName?: boolean;
      showSenderAvatar?: boolean;
    },
  ) => {
    const isOwnMessage = message.created_by === currentUserId;
    const hasText = message.text.trim().length > 0;
    const hasImage = threadMessageHasRenderableImage(message);
    const isImageOnly = hasImage && !hasText;
    const isEmojiOnly = !hasImage && isEmojiOnlyText(message.text);
    const messageImageOverlay = toImageOverlayData(message.data);
    const showDateSeparator = options?.showDateSeparator === true;
    const showSenderName = !isOwnMessage && depth === 0 && options?.showSenderName === true;
    const showSenderAvatar = !isOwnMessage && depth === 0 && options?.showSenderAvatar !== false;

    if (depth > 0 && isHiddenUnderCollapsedParent(message)) {
      return null;
    }

    const children = childMessagesByParentId.get(message.id) ?? [];
    const emojiOnlyChildren = children.filter((childMessage) => isEmojiOnlyText(childMessage.text));
    const threadedChildren = children.filter((childMessage) => !isEmojiOnlyText(childMessage.text));
    const isRepliesSubtreeExpanded = !collapsedReplyIdSet.has(message.id);
    const isReplyTargetMessage = replyTargetMessageId === message.id;

    const messageBubble = (
      <div
        onMouseDown={() => startLongPress(message.id)}
        onMouseUp={cancelPressTimer}
        onMouseLeave={cancelPressTimer}
        onMouseMove={(event) => {
          if (event.buttons === 1) {
            cancelPressTimer();
          }
        }}
        onTouchStart={() => startLongPress(message.id)}
        onTouchEnd={cancelPressTimer}
        onTouchMove={cancelPressTimer}
        onTouchCancel={cancelPressTimer}
        onContextMenu={(event) => {
          event.preventDefault();
          event.stopPropagation();
          setActiveOptionsMessageId(message.id);
          setReplyTargetMessageId(message.id);
          setEditTargetMessageId(null);
        }}
        className={threadMessageBubbleShellClassName(isOwnMessage, isImageOnly, depth, "chat", isEmojiOnly)}
        style={threadMessageBubbleShellStyle(depth)}
      >
        <ThreadMessageBubbleContent
          message={message}
          messageImageOverlay={messageImageOverlay}
          imageInteraction="chat"
          onMentionClick={onViewUserProfile ? onMentionClick : undefined}
          onOpenImageViewer={() => {
            setImageViewer({
              signedUrl: message.image_url,
              imageId: message.image_id,
              imageAccessGrant: message.image_access_grant ?? null,
              imageStorageUserId: message.created_by,
              alt: "Thread message attachment",
            });
          }}
          onImageLoaded={handleMessageImageLoad}
        />
        <p
          className="pointer-events-none absolute right-[-68px] top-1/2 w-16 -translate-y-1/2 text-right text-[11px] text-muted/90 transition-opacity duration-75"
          style={{ opacity: timestampRevealPercent }}
        >
          {formatMessageTimestamp(message.created_at)}
        </p>
      </div>
    );

    return (
      <div key={message.id}>
        {showDateSeparator ? (
          <p className="py-2 text-center text-[11px] text-muted">
            {formatDateSeparator(message.created_at)}
          </p>
        ) : null}

        {depth === 0 && !isOwnMessage ? (
          <div className={`flex items-end gap-2 ${showSenderName ? "mt-1" : ""}`}>
            <div
              className="shrink-0"
              style={{ width: MESSAGE_AVATAR_SIZE_PX, height: MESSAGE_AVATAR_SIZE_PX }}
            >
              {showSenderAvatar ? (
                <UserProfileImage
                  userId={message.created_by}
                  sizePx={MESSAGE_AVATAR_SIZE_PX}
                  alt={`${message.username} profile`}
                  username={message.username}
                />
              ) : null}
            </div>
            <div className="min-w-0 flex-1">
              {showSenderName ? (
                <p className="mb-0.5 px-1 text-xs text-muted [-webkit-touch-callout:none]">
                  {message.username}
                </p>
              ) : null}
              {messageBubble}
            </div>
          </div>
        ) : (
          messageBubble
        )}

        {emojiOnlyChildren.length > 0 && (
          <div
            className={`ml-1 flex flex-wrap items-center gap-1 transform translate-y-[-4px] ${
              depth === 0 && !isOwnMessage ? "pl-9" : ""
            }`}
          >
            {emojiOnlyChildren.map((childMessage) => {
              const childCustomEmojiUuid = customEmojiUuidFromToken(childMessage.text);
              if (childCustomEmojiUuid) {
                return <CustomEmoji key={childMessage.id} uuid={childCustomEmojiUuid} />;
              }
              return (
                <span key={childMessage.id} className="text-base leading-none">
                  {childMessage.text.trim()}
                </span>
              );
            })}
          </div>
        )}

        {threadedChildren.length > 0 ? (
          <button
            type="button"
            onClick={() => toggleRepliesCollapsedForMessageId(message.id)}
            className="mt-1 ml-1 text-xs text-muted underline underline-offset-2 hover:text-foreground"
          >
            {isRepliesSubtreeExpanded ? "Hide replies" : `${threadedChildren.length} replies`}
          </button>
        ) : null}

        {threadedChildren.length > 0 && isRepliesSubtreeExpanded ? (
          <div className="mt-1 mx-2 space-y-1 border-l border-r border-border/60">
            {threadedChildren.map((childMessage) => renderMessage(childMessage, depth + 1))}
          </div>
        ) : null}

        {isReplyTargetMessage ? (
          <div className="mt-1 ml-1 text-xs text-muted">
            Replying to this message
            <button
              type="button"
              onClick={() => setReplyTargetMessageId(null)}
              className="ml-2 p-4 underline underline-offset-2 hover:text-foreground"
            >
              Cancel
            </button>
          </div>
        ) : null}
      </div>
    );
  };

  const isComposerExpanded =
    isComposerFocused ||
    Boolean(editTargetMessageId) ||
    messageDraft.trim().length > 0 ||
    pendingPhotos.length > 0;
  const mentionCandidates = useMemo(
    () =>
      members
        .filter((member) => member.user_id !== currentUserId)
        .map((member) => ({
          user_id: member.user_id,
          username: member.username,
        })),
    [members, currentUserId],
  );
  const onMentionClick = useCallback(
    (username: string) => {
      if (!onViewUserProfile) {
        return;
      }
      void resolveMentionUsernameToUserId(username, mentionCandidates).then((userId) => {
        if (userId) {
          onViewUserProfile(userId);
        }
      });
    },
    [mentionCandidates, onViewUserProfile],
  );
  const messagesRevealOffsetPx = Math.round(timestampRevealPercent * TIMESTAMP_REVEAL_MAX_PX);

  const handleMessageImageLoad = () => {
    const container = chatContainerRef.current;
    if (!container || !isFollowingBottomRef.current) {
      return;
    }

    requestAnimationFrame(() => {
      const activeContainer = chatContainerRef.current;
      if (!activeContainer) {
        return;
      }
      activeContainer.scrollTop = activeContainer.scrollHeight;
    });
  };

  if (isVideoCallOpen) {
    return (
      <VideoCall
        threadId={selectedThread.id}
        currentUserId={currentUserId}
        onBack={() => setIsVideoCallOpen(false)}
      />
    );
  }

  const messageComposerForm = (
    <>
      {pendingPhotos.length > 0 && !editTargetMessageId ? (
        <div className="mx-2 mb-1 flex overflow-x-auto">
          <div className="ml-auto flex items-start gap-2">
            {pendingPhotos.map((photo) => (
              <div key={photo.id} className="relative shrink-0">
                {/* eslint-disable-next-line @next/next/no-img-element -- local compose preview */}
                <img
                  src={photo.previewDataUrl}
                  alt="Photo to send"
                  className="h-20 max-w-[10rem] rounded-lg border border-border object-cover"
                />
                <IconButton
                  type="button"
                  variant="bordered"
                  onClick={() => {
                    setPendingPhotos((previous) =>
                      previous.filter((entry) => entry.id !== photo.id),
                    );
                  }}
                  className="absolute -right-1 -top-1 shadow"
                  aria-label="Remove photo"
                >
                  <CloseIcon className="h-3.5 w-3.5" aria-hidden />
                </IconButton>
              </div>
            ))}
          </div>
        </div>
      ) : null}
      <form onSubmit={onSendMessage} className="relative mx-2 mb-6 mt-1 flex items-end gap-2">
        <ThreadComposerAttachMenu
          disabled={Boolean(editTargetMessageId || activeOptionsMessageId)}
          onTakePhoto={() => {
            openCameraModal(null);
          }}
          onUploadPhotos={(files) => {
            void onAttachUploadedPhotos(files);
          }}
          onSendEmoji={(emoji) => {
            void onSendComposerEmoji(emoji);
          }}
        />
        <MentionComposer
          as="textarea"
          inputRef={composerTextareaRef}
          rows={1}
          containerClassName="min-w-0 flex-1"
          className="min-h-10 w-full resize-none overflow-hidden rounded-2xl border border-border bg-surface px-4 py-2 text-sm leading-normal text-foreground break-words outline-none focus:border-muted transition-[border-color] duration-200"
          placeholder={
            editTargetMessageId
              ? "Edit message..."
              : activeOptionsMessageId
                ? "Reply to message..."
                : "Type a message..."
          }
          value={messageDraft}
          onValueChange={setMessageDraft}
          candidates={mentionCandidates}
          onKeyDown={(event: KeyboardEvent<HTMLTextAreaElement>) => {
            if (event.key !== "Enter" || (!event.metaKey && !event.ctrlKey)) {
              return;
            }
            event.preventDefault();
            const form = event.currentTarget.form;
            if (!form || isSendingMessage || (!messageDraft.trim() && pendingPhotos.length === 0)) {
              return;
            }
            form.requestSubmit();
          }}
          onFocus={() => setIsComposerFocused(true)}
          onBlur={() => {
            if (!messageDraft.trim() && !editTargetMessageId && pendingPhotos.length === 0) {
              setIsComposerFocused(false);
            }
          }}
        />

        {isComposerExpanded ? (
          <Button
            type="submit"
            variant="primary"
            size="sm"
            className="rounded-full py-3"
            disabled={isSendingMessage || (!messageDraft.trim() && pendingPhotos.length === 0)}
          >
            {isSendingMessage ? "Saving..." : editTargetMessageId ? "Save" : "Send"}
          </Button>
        ) : null}
      </form>
    </>
  );

  const activeOptionsTargetDepth = (() => {
    if (!activeOptionsMessage) {
      return 0;
    }
    let depth = 0;
    let cursor: ThreadMessage | undefined = activeOptionsMessage;
    let safety = 0;
    while (cursor?.parent_id && cursor.parent_id !== selectedThread.id && safety < 100) {
      depth += 1;
      const parentId = cursor.parent_id;
      cursor = messageById.get(parentId);
      safety += 1;
    }
    return depth;
  })();

  return (
    <div
      className="relative flex h-full min-h-0 w-full flex-col overflow-hidden bg-bg"
    >
      {selectedThread.event_background_image_id &&
      selectedThread.event_background_image_access_grant ? (
        <div className="pointer-events-none absolute inset-0 z-0 overflow-hidden">
          <CachedImage
            signedUrl={null}
            imageAccessGrant={selectedThread.event_background_image_access_grant}
            imageThreadId={selectedThread.id}
            imageId={selectedThread.event_background_image_id}
            alt=""
            aria-hidden
            className="h-full w-full object-cover object-center"
          />
          <div className="absolute inset-0 bg-bg/62" aria-hidden />
        </div>
      ) : null}
      <div className="relative z-10 flex min-h-0 flex-1 flex-col">
      <div className="flex items-center justify-between border-b border-border bg-surface px-3 pb-3 pt-[calc(2rem+0.75rem)]">
        <BackButton onBack={onBack} backLabel="" />
        <div
          className="min-w-0 text-center flex items-center gap-2"
          onClick={setThreadSettingsOpen}
        >
          {selectedThread.image_id &&
          (selectedThread.image_url || selectedThread.image_access_grant) ? (
            <button
              type="button"
              className="h-10 w-10 shrink-0 rounded-full border-0 bg-transparent p-0"
              onClick={(event) => {
                event.stopPropagation();
                setImageViewer({
                  signedUrl: selectedThread.image_url ?? null,
                  imageId: selectedThread.image_id ?? null,
                  imageAccessGrant: selectedThread.image_access_grant ?? null,
                  imageThreadId: selectedThread.id,
                  alt: "Chat photo",
                });
              }}
            >
              <ThreadAvatar
                sizePx={40}
                threadId={selectedThread.id}
                imageId={selectedThread.image_id}
                imageUrl={selectedThread.image_url}
                imageAccessGrant={selectedThread.image_access_grant}
                memberUserIds={
                  members.length > 0
                    ? members.map((member) => member.user_id)
                    : selectedThread.member_user_ids
                }
                currentUserId={currentUserId}
                alt="Chat photo"
              />
            </button>
          ) : (
            <div className="h-10 w-10 shrink-0">
              <ThreadAvatar
                sizePx={40}
                threadId={selectedThread.id}
                imageId={selectedThread.image_id}
                imageUrl={selectedThread.image_url}
                imageAccessGrant={selectedThread.image_access_grant}
                memberUserIds={
                  members.length > 0
                    ? members.map((member) => member.user_id)
                    : selectedThread.member_user_ids
                }
                currentUserId={currentUserId}
                alt="Chat photo"
              />
            </div>
          )}
          <p className="truncate text-sm font-semibold text-foreground">
            {selectedThread.name}
          </p>
        </div>
        <IconButton
          type="button"
          variant="ghost"
          aria-label="Start video call"
          onClick={() => setIsVideoCallOpen(true)}
          className="flex h-12 w-12 items-center justify-center hover:bg-border/30"
        >
          <VideoIcon className="h-8 w-8" />
        </IconButton>
      </div>

      <div className="relative flex-1 min-h-0">
        <div
          ref={chatContainerRef}
          onScroll={onChatScroll}
          onTouchStart={(event) => {
            onTimestampSwipeStart(event);
            onBottomSwipeStart(event);
          }}
          onTouchMove={(event) => {
            onTimestampSwipeMove(event);
            onBottomSwipeMove(event);
          }}
          onTouchEnd={() => {
            onTimestampSwipeEnd();
            onBottomSwipeEnd();
          }}
          onTouchCancel={() => {
            onTimestampSwipeEnd();
            onBottomSwipeEnd();
          }}
          className="h-full min-h-0 space-y-2 overflow-x-hidden overflow-y-auto overscroll-contain px-3 py-3 touch-pan-y"
        >
          {isLoadingMessages ? (
            <div className="flex items-center gap-2 rounded-lg border border-border bg-surface px-3 py-2">
              <span
                aria-hidden
                className="h-3 w-3 animate-spin rounded-full border-2 border-muted border-t-transparent"
              />
              <p className="text-xs text-muted">Loading messages...</p>
            </div>
          ) : null}

          {isLoadingOlderMessages ? (
            <div className="flex items-center justify-center py-1">
              <span
                aria-hidden
                className="h-3 w-3 animate-spin rounded-full border-2 border-muted border-t-transparent"
              />
            </div>
          ) : null}

          {!isLoadingMessages && messages.length === 0 ? (
            <p className="text-xs text-muted">No messages yet. Send the first one.</p>
          ) : null}

          <div
            className="space-y-1 transition-transform duration-75"
            style={{ transform: `translateX(${-messagesRevealOffsetPx}px)` }}
          >
            {rootMessages.map((message, index) => {
              const previousMessage = index > 0 ? rootMessages[index - 1] : null;
              const nextMessage = index < rootMessages.length - 1 ? rootMessages[index + 1] : null;
              const showDateSeparator = shouldShowDateSeparator(
                previousMessage?.created_at ?? null,
                message.created_at,
              );
              const showSenderName =
                showDateSeparator ||
                !previousMessage ||
                previousMessage.created_by !== message.created_by;
              const nextOpensDateSeparator = nextMessage
                ? shouldShowDateSeparator(message.created_at, nextMessage.created_at)
                : true;
              const showSenderAvatar =
                nextOpensDateSeparator ||
                !nextMessage ||
                nextMessage.created_by !== message.created_by;
              return renderMessage(message, 0, {
                showDateSeparator,
                showSenderName,
                showSenderAvatar,
              });
            })}
          </div>
        </div>

        {showNewMessagesButton ? (
          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={() => {
              setShowNewMessagesButton(false);
              const container = chatContainerRef.current;
              if (!container) {
                return;
              }
              container.scrollTo({
                top: container.scrollHeight,
                behavior: "smooth",
              });
            }}
            className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full shadow-lg shadow-black/30"
          >
            New messages
          </Button>
        ) : null}
      </div>

      {isLoadingBottomSwipeRefresh ? (
        <div className="mx-3 mb-1 flex items-center justify-center gap-2 rounded-lg px-3 py-2">
          <span
            aria-hidden
            className="h-3 w-3 animate-spin rounded-full border-2 border-muted border-t-transparent"
          />
          <p className="text-xs text-muted">Loading latest messages...</p>
        </div>
      ) : null}

      {editTargetMessageId && !activeOptionsMessageId ? (
        <div className="mx-2 mb-1 rounded-lg border border-border bg-surface px-3 py-2 text-xs text-muted">
          Editing message
          <button
            type="button"
            onClick={() => {
              setEditTargetMessageId(null);
              setMessageDraft("");
              setIsComposerFocused(false);
            }}
            className="ml-2 p-2 underline underline-offset-2 hover:text-foreground"
          >
            Cancel
          </button>
        </div>
      ) : null}

      <ImageViewerModal
        key={
          imageViewer
            ? `${imageViewer.imageId ?? ""}-${imageViewer.imageAccessGrant?.slice(0, 12) ?? imageViewer.signedUrl ?? ""}`
            : "image-viewer-closed"
        }
        open={imageViewer !== null}
        onClose={() => setImageViewer(null)}
        signedUrl={imageViewer?.signedUrl ?? null}
        imageId={imageViewer?.imageId ?? null}
        imageAccessGrant={imageViewer?.imageAccessGrant ?? null}
        imageStorageUserId={imageViewer?.imageStorageUserId ?? null}
        imageThreadId={imageViewer?.imageThreadId ?? null}
        alt={imageViewer?.alt}
      />

      <CameraModal
        isOpen={isCameraModalOpen}
        onClose={closeCameraModal}
        onSendPhoto={onSendPhotoFromCamera}
        isSending={isSendingMessage}
        initialFile={cameraInitialFile}
      />

      {activeOptionsMessage && activeOptionsMessageId
        ? createPortal(
          <div
            className={`${DONT_SWIPE_TABS_CLASSNAME} fixed inset-0 flex flex-col`}
            style={{ zIndex: MESSAGE_OPTIONS_OVERLAY_Z }}
            onClick={onMessageOptionsOverlayRootClick}
          >
            <div className="absolute inset-0 bg-black/35 backdrop-blur-md" aria-hidden />
            <div className="relative z-10 flex min-h-0 flex-1 flex-col pointer-events-none">
              <div
                role="dialog"
                aria-modal="true"
                aria-label="Message options"
                className="pointer-events-auto flex min-h-0 flex-1 flex-col overflow-hidden"
              >
                {/** Reactions + message centered when short; top stays on-screen when tall. */}
                <div className="flex min-h-0 w-full flex-1 flex-col overflow-hidden px-4 pt-[max(1rem,env(safe-area-inset-top))]">
                  <div className="mx-auto flex min-h-0 w-full max-w-lg flex-1 flex-col">
                    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden">
                      <div className="my-auto w-full">
                        <div className="w-full overflow-x-auto overflow-y-hidden [scrollbar-width:thin]">
                          <div className="mx-auto flex w-max flex-nowrap items-center justify-center gap-2 py-0.5">
                            {MESSAGE_OPTIONS_QUICK_EMOJIS.map((emoji) => (
                              <button
                                key={emoji}
                                type="button"
                                className="flex h-7 w-7 shrink-0 items-center justify-center text-xl bg-transparent border-none"
                                aria-label={`React with ${emoji}`}
                                onClick={() => { onSendEmojiReply(activeOptionsMessage.id, emoji); }}
                              >
                                {emoji}
                              </button>
                            ))}
                            <EmojiPicker
                              onSelectEmoji={(emoji) => {
                                void onSendEmojiReply(activeOptionsMessage.id, emoji);
                              }}
                              className="shrink-0"
                              buttonClassName="flex h-11 w-11 shrink-0 items-center justify-center bg-transparent border-none"
                              buttonSmileIconClassName="h-5 w-5"
                            />
                          </div>
                        </div>

                        <div className="px-3 py-2">
                          <div
                            className={`flex w-full ${activeOptionsMessage.created_by === currentUserId ? "justify-end" : "justify-start"}`}
                          >
                            {renderOptionsTargetBubble(activeOptionsMessage, activeOptionsTargetDepth)}
                          </div>
                        </div>
                      </div>
                    </div>

                    {/** Actions row — pinned above composer */}
                    <div className="mb-3 flex shrink-0 flex-col gap-1 px-2 py-2 shadow-lg">
                      {activeOptionsMessage.created_by === currentUserId ? (
                        <button
                          type="button"
                          className="flex w-full items-center gap-3 px-4 py-1 text-left text-sm font-medium text-foreground"
                          onClick={() => {
                            setPendingPhotos([]);
                            setMessageDraft(activeOptionsMessage.text);
                            setEditTargetMessageId(activeOptionsMessage.id);
                            setReplyTargetMessageId(null);
                            setIsComposerFocused(true);
                            requestAnimationFrame(() => {
                              const area = composerTextareaRef.current;
                              area?.focus();
                              const len = area?.value.length ?? 0;
                              area?.setSelectionRange(len, len);
                            });
                          }}
                        >
                          <EditIcon className="h-4 w-4 shrink-0 text-muted" aria-hidden />
                          Edit message
                        </button>
                      ) : null}
                      <button
                        type="button"
                        className="flex w-full items-center gap-3 border-none px-4 py-1 text-left text-sm font-medium text-foreground"
                        onClick={() => { copyActiveOptionsMessage(activeOptionsMessage); }}
                      >
                        <CopyIcon className="h-4 w-4 shrink-0 text-muted" aria-hidden />
                        Copy
                      </button>
                    </div>
                  </div>
                </div>
                <div className="pointer-events-auto mt-auto shrink-0 border-t border-border bg-bg pt-1">
                  {editTargetMessageId ? (
                    <div className="mx-2 mb-1 rounded-lg border border-border bg-surface px-3 py-2 text-xs text-muted">
                      Editing message
                      <button
                        type="button"
                        onClick={() => {
                          setEditTargetMessageId(null);
                          setMessageDraft("");
                          setIsComposerFocused(false);
                          if (activeOptionsMessageId) {
                            setReplyTargetMessageId(activeOptionsMessageId);
                          }
                        }}
                        className="ml-2 p-2 underline underline-offset-2 hover:text-foreground"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : null}
                  {messageComposerForm}
                </div>
              </div>
            </div>
          </div>,
          document.body,
        )
        : null}

      {!activeOptionsMessageId ? messageComposerForm : null}

      {statusMessage ? <p className="text-xs text-muted">{statusMessage}</p> : null}
      </div>
    </div>
  );
}
