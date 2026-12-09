"use client";

import { ChangeEvent, PointerEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  VignetteIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ContrastIcon,
  CropIcon,
  SaturationIcon,
  TintIcon,
  RotateIcon,
  BrightnessIcon,
  WarmthIcon,
  CloseIcon,
} from "@/app/components/Icons";
import {
  prepareImageForUpload,
  prepareVideoForUpload,
  uploadPreparedImageToMainBucket,
  uploadPreparedVideoToMainBucket,
} from "@/app/components/utils/client_file_storage_utils";
import {
  ApiError,
  PollDurationHours,
  PollSelectionMode,
  PollViewerState,
  PostGroup,
  PostGroupsGetResponse,
  PostItem,
  PostMediaItem,
  TierListViewerState,
} from "@/app/types/interfaces";
import { reportClientError } from "@/app/lib/errorReport";
import { MAX_POST_MEDIA_ITEMS } from "@/app/lib/postMedia";
import { DONT_SWIPE_TABS_CLASSNAME } from "./utils/useTabNavigation";
import { IconButton, TextField } from "@/app/ui-components";
import { PostSection } from "@/app/components/PostSection";
import type { PostPreviewMedia } from "@/app/components/PostSection";
import MentionComposer from "@/app/components/utils/MentionComposer";
import { loadMentionFriendCandidates } from "@/app/lib/mentionFriendsClient";
import { primeMentionUsernameCache } from "@/app/lib/mentionResolveClient";
import type { MentionCandidate } from "@/app/lib/mentionText";

type CreatePostTabProps = {
  isActive: boolean;
  currentUserId: string;
  username: string;
  profileImageId: string | null;
  profileImageUrl: string | null;
  onCancel: () => void;
  onPosted: () => void;
};

type CreatePostKind = "post" | "poll" | "tier_list";

const CREATE_POST_KINDS = [
  { kind: "post", label: "Post" },
  { kind: "poll", label: "Poll" },
  { kind: "tier_list", label: "Tiers" },
] as const;

const DEFAULT_TIER_NAMES = ["S", "A", "B", "C", "D"];
const MAX_TIER_LIST_TIERS = 8;
const MAX_TIER_LIST_OPTIONS = 16;

type AudienceSelection =
  | { mode: "permanent" }
  | { mode: "all" }
  | { mode: "group"; groupId: string };

type PendingUploadImage = {
  kind: "image";
  id: string;
  previewDataUrl: string;
  base64Data: string;
  mimeType: string;
};

type PendingUploadVideo = {
  kind: "video";
  id: string;
  previewObjectUrl: string;
  file: File;
  mimeType: string;
  posterDataUrl: string;
  posterBase64Data: string;
};

type PendingUploadMedia = PendingUploadImage | PendingUploadVideo;

type ImageAdjustmentKey =
  | "crop"
  | "brightness"
  | "contrast"
  | "saturation"
  | "warmth"
  | "tint"
  | "vignette";

type ImageAdjustments = {
  brightness: number;
  contrast: number;
  saturation: number;
  warmth: number;
  tint: number;
  vignette: number;
};
type ImageAdjustmentOption = {
  key: ImageAdjustmentKey;
  label: string;
  min: number;
  max: number;
  step: number;
  icon: typeof BrightnessIcon;
};

type ImageEditDraft = {
  zoom: number;
  offsetX: number;
  offsetY: number;
  adjustments: ImageAdjustments;
};

const POLL_DURATION_OPTIONS: Array<{ value: PollDurationHours; label: string }> = [
  { value: 12, label: "12 hours" },
  { value: 24, label: "1 day" },
  { value: 48, label: "2 days" },
  { value: 168, label: "1 week" },
];

const PREVIEW_SIZE_PX = 384;
const OUTPUT_SIZE_PX = 1024;
const SWIPE_PAGE_THRESHOLD_PX = 48;
const DEFAULT_ADJUSTMENTS: ImageAdjustments = {
  brightness: 0,
  contrast: 0,
  saturation: 0,
  warmth: 0,
  tint: 0,
  vignette: 0,
};
const DEFAULT_EDIT_DRAFT: ImageEditDraft = {
  zoom: 1,
  offsetX: 0,
  offsetY: 0,
  adjustments: DEFAULT_ADJUSTMENTS,
};
const ADJUSTMENT_OPTIONS: ImageAdjustmentOption[] = [
  { key: "crop", label: "Crop", min: 0.25, max: 3, step: 0.01, icon: CropIcon },
  { key: "brightness", label: "Brightness", min: -100, max: 100, step: 1, icon: BrightnessIcon },
  { key: "contrast", label: "Contrast", min: -100, max: 100, step: 1, icon: ContrastIcon },
  { key: "saturation", label: "Saturation", min: -100, max: 100, step: 1, icon: SaturationIcon },
  { key: "warmth", label: "Warmth", min: -100, max: 100, step: 1, icon: WarmthIcon },
  { key: "tint", label: "Tint", min: -100, max: 100, step: 1, icon: TintIcon },
  { key: "vignette", label: "Vignette", min: 0, max: 100, step: 1, icon: VignetteIcon },
];

const buildPreviewPollState = ({
  optionTexts,
  selectionMode,
  allowVoteChanges,
  durationHours,
}: {
  optionTexts: string[];
  selectionMode: PollSelectionMode;
  allowVoteChanges: boolean;
  durationHours: PollDurationHours;
}): PollViewerState => {
  const options = optionTexts
    .map((text) => text.trim())
    .filter((text) => text.length > 0)
    .map((text, index) => ({ id: `preview-option-${index}`, text }));
  const closesAt = new Date(Date.now() + durationHours * 60 * 60 * 1000).toISOString();
  return {
    options:
      options.length >= 2
        ? options
        : [
            { id: "preview-option-0", text: options[0]?.text || "Option 1" },
            { id: "preview-option-1", text: options[1]?.text || "Option 2" },
          ],
    selection_mode: selectionMode,
    allow_vote_changes: allowVoteChanges,
    closes_at: closesAt,
    has_voted: false,
    viewer_selection: [],
    is_closed: false,
    results: null,
    total_voters: null,
  };
};

const buildPreviewTierListState = ({
  tierNames,
  optionTexts,
}: {
  tierNames: string[];
  optionTexts: string[];
}): TierListViewerState => {
  const tiers = tierNames
    .map((name) => name.trim())
    .filter((name) => name.length > 0)
    .map((name, index) => ({ id: `preview-tier-${index}`, name }));
  const options = optionTexts
    .map((text) => text.trim())
    .filter((text) => text.length > 0)
    .map((text, index) => ({ id: `preview-tier-option-${index}`, text }));
  return {
    tiers:
      tiers.length >= 2
        ? tiers
        : [
            { id: "preview-tier-0", name: tiers[0]?.name || "S" },
            { id: "preview-tier-1", name: tiers[1]?.name || "A" },
          ],
    options:
      options.length >= 2
        ? options
        : [
            { id: "preview-tier-option-0", text: options[0]?.text || "Option 1" },
            { id: "preview-tier-option-1", text: options[1]?.text || "Option 2" },
          ],
    has_submitted: false,
    viewer_assignment: null,
    results: null,
    total_submitters: null,
  };
};

const buildCanvasFilter = (adjustments: ImageAdjustments): string => {
  const brightness = 100 + adjustments.brightness * 0.8;
  const contrast = 100 + adjustments.contrast * 0.9;
  const saturation = 100 + adjustments.saturation;
  const warmth = adjustments.warmth / 100;
  const tintDegrees = (adjustments.tint / 100) * 28;

  const warmthSepia = Math.max(0, warmth) * 38;
  const warmthHueRotate = warmth >= 0 ? -warmth * 14 : -warmth * 18;

  return [
    `brightness(${brightness}%)`,
    `contrast(${contrast}%)`,
    `saturate(${saturation}%)`,
    `sepia(${warmthSepia}%)`,
    `hue-rotate(${warmthHueRotate + tintDegrees}deg)`,
  ].join(" ");
};

const createDefaultEditDraft = (): ImageEditDraft => ({
  zoom: 1,
  offsetX: 0,
  offsetY: 0,
  adjustments: { ...DEFAULT_ADJUSTMENTS },
});

const loadImageElement = (sourceDataUrl: string): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Failed to load image."));
    image.src = sourceDataUrl;
  });

const clampDraftOffsets = ({
  naturalWidth,
  naturalHeight,
  zoom,
  offsetX,
  offsetY,
}: {
  naturalWidth: number;
  naturalHeight: number;
  zoom: number;
  offsetX: number;
  offsetY: number;
}): { x: number; y: number } => {
  const baseScale = Math.max(PREVIEW_SIZE_PX / naturalWidth, PREVIEW_SIZE_PX / naturalHeight);
  const displayedWidth = naturalWidth * baseScale * zoom;
  const displayedHeight = naturalHeight * baseScale * zoom;
  const maxX = Math.max(0, (displayedWidth - PREVIEW_SIZE_PX) / 2);
  const maxY = Math.max(0, (displayedHeight - PREVIEW_SIZE_PX) / 2);
  return {
    x: Math.max(-maxX, Math.min(maxX, offsetX)),
    y: Math.max(-maxY, Math.min(maxY, offsetY)),
  };
};

const bakeEditedImage = async ({
  sourceDataUrl,
  draft,
}: {
  sourceDataUrl: string;
  draft: ImageEditDraft;
}): Promise<{ previewDataUrl: string; base64Data: string; mimeType: string }> => {
  const imageElement = await loadImageElement(sourceDataUrl);
  const { zoom, adjustments } = draft;
  const clamped = clampDraftOffsets({
    naturalWidth: imageElement.naturalWidth,
    naturalHeight: imageElement.naturalHeight,
    zoom,
    offsetX: draft.offsetX,
    offsetY: draft.offsetY,
  });

  const outputBaseScale = Math.max(
    OUTPUT_SIZE_PX / imageElement.naturalWidth,
    OUTPUT_SIZE_PX / imageElement.naturalHeight,
  );
  const drawWidth = imageElement.naturalWidth * outputBaseScale * zoom;
  const drawHeight = imageElement.naturalHeight * outputBaseScale * zoom;
  const offsetRatio = OUTPUT_SIZE_PX / PREVIEW_SIZE_PX;
  const drawX = (OUTPUT_SIZE_PX - drawWidth) / 2 + clamped.x * offsetRatio;
  const drawY = (OUTPUT_SIZE_PX - drawHeight) / 2 + clamped.y * offsetRatio;

  const canvas = document.createElement("canvas");
  canvas.width = OUTPUT_SIZE_PX;
  canvas.height = OUTPUT_SIZE_PX;
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("Failed to prepare edited image.");
  }
  context.fillStyle = "#000";
  context.fillRect(0, 0, OUTPUT_SIZE_PX, OUTPUT_SIZE_PX);
  context.filter = buildCanvasFilter(adjustments);
  context.drawImage(imageElement, drawX, drawY, drawWidth, drawHeight);
  context.filter = "none";
  if (adjustments.vignette > 0) {
    const centerX = OUTPUT_SIZE_PX / 2;
    const centerY = OUTPUT_SIZE_PX / 2;
    const radius = OUTPUT_SIZE_PX * 0.72;
    const gradient = context.createRadialGradient(centerX, centerY, OUTPUT_SIZE_PX * 0.22, centerX, centerY, radius);
    gradient.addColorStop(0, "rgba(0, 0, 0, 0)");
    gradient.addColorStop(1, `rgba(0, 0, 0, ${(adjustments.vignette / 100) * 0.72})`);
    context.fillStyle = gradient;
    context.fillRect(0, 0, OUTPUT_SIZE_PX, OUTPUT_SIZE_PX);
  }

  const previewDataUrl = canvas.toDataURL("image/jpeg", 0.92);
  const base64Data = previewDataUrl.split(",")[1];
  if (!base64Data) {
    throw new Error("Failed to encode edited image.");
  }
  return { previewDataUrl, base64Data, mimeType: "image/jpeg" };
};

const slideTransformForDistance = (distance: number): { transform: string; opacity: number; zIndex: number } => {
  const absDistance = Math.abs(distance);
  if (absDistance > 2) {
    return { transform: "translate(-50%, -50%) scale(0.55)", opacity: 0, zIndex: 0 };
  }
  // Neighbors sit beside the active page like a book stack (peek ~1/4 of the stage).
  const translateX = distance * 48;
  const rotateY = distance * -26;
  const scale = distance === 0 ? 1 : Math.max(0.72, 0.86 - absDistance * 0.08);
  const translateZ = distance === 0 ? 56 : -absDistance * 80;
  return {
    transform: `translate(-50%, -50%) translateX(${translateX}%) translateZ(${translateZ}px) rotateY(${rotateY}deg) scale(${scale})`,
    opacity: 1,
    zIndex: 20 - absDistance,
  };
};

const postWithAuth = async (path: string, body: unknown): Promise<Response> =>
  fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

const readErrorMessage = async (response: Response): Promise<string> => {
  try {
    const body = (await response.json()) as ApiError;
    return body.error?.message ?? "Request failed.";
  } catch {
    return "Request failed.";
  }
};

export default function CreatePostTab({
  isActive,
  currentUserId,
  username,
  profileImageId,
  profileImageUrl,
  onCancel,
  onPosted,
}: CreatePostTabProps) {
  const createInputRef = useRef<HTMLInputElement | null>(null);
  const textInputRef = useRef<HTMLTextAreaElement | null>(null);
  const [postKind, setPostKind] = useState<CreatePostKind>("post");
  const activePostKindIndex = CREATE_POST_KINDS.findIndex((entry) => entry.kind === postKind);
  const [comment, setComment] = useState("");
  const [mentionCandidates, setMentionCandidates] = useState<MentionCandidate[]>([]);
  const [mediaItems, setMediaItems] = useState<PendingUploadMedia[]>([]);
  const [imageEditDrafts, setImageEditDrafts] = useState<Record<string, ImageEditDraft>>({});
  const [activeIndex, setActiveIndex] = useState(0);
  const [activeAdjustment, setActiveAdjustment] = useState<ImageAdjustmentKey>("brightness");
  const [imageSizes, setImageSizes] = useState<Record<string, { width: number; height: number }>>({});
  const [isPosting, setIsPosting] = useState(false);
  const [postProgress, setPostProgress] = useState<number | null>(null);
  const [statusMessage, setStatusMessage] = useState("");
  const [postGroups, setPostGroups] = useState<PostGroup[]>([]);
  const [audience, setAudience] = useState<AudienceSelection>({ mode: "permanent" });
  const [pollOptions, setPollOptions] = useState<string[]>(["", ""]);
  const [pollSelectionMode, setPollSelectionMode] = useState<PollSelectionMode>("single");
  const [pollAllowVoteChanges, setPollAllowVoteChanges] = useState(false);
  const [pollDurationHours, setPollDurationHours] = useState<PollDurationHours>(24);
  const [tierNames, setTierNames] = useState<string[]>([...DEFAULT_TIER_NAMES]);
  const [tierListOptions, setTierListOptions] = useState<string[]>(["", ""]);
  const pointersRef = useRef(new Map<number, { x: number; y: number }>());
  const cropDragStartRef = useRef<{ x: number; y: number; startOffsetX: number; startOffsetY: number } | null>(null);
  const pinchStartRef = useRef<{ distance: number; zoom: number; offsetX: number; offsetY: number } | null>(null);
  const swipeStartRef = useRef<{ x: number; y: number } | null>(null);

  const activeMedia = mediaItems[activeIndex] ?? null;
  const activeImage = activeMedia?.kind === "image" ? activeMedia : null;
  const activeDraft = activeImage
    ? imageEditDrafts[activeImage.id] ?? DEFAULT_EDIT_DRAFT
    : DEFAULT_EDIT_DRAFT;
  const cropMode = Boolean(activeImage) && activeAdjustment === "crop";

  const ensureMentionCandidates = () => {
    if (mentionCandidates.length > 0) {
      return;
    }
    void loadMentionFriendCandidates().then((candidates) => {
      primeMentionUsernameCache(candidates);
      setMentionCandidates(candidates);
    });
  };

  const exitCropTool = useCallback(() => {
    setActiveAdjustment((previous) => (previous === "crop" ? "brightness" : previous));
  }, []);

  const goToIndex = useCallback((nextIndex: number) => {
    const clamped = Math.max(0, Math.min(mediaItems.length - 1, nextIndex));
    setActiveIndex((previous) => {
      if (clamped !== previous) {
        exitCropTool();
      }
      return clamped;
    });
  }, [exitCropTool, mediaItems.length]);

  useEffect(() => {
    if (!isActive) {
      return;
    }
    window.setTimeout(() => {
      textInputRef.current?.focus();
    }, 0);
  }, [isActive]);

  useEffect(() => {
    if (mediaItems.length === 0) {
      setActiveIndex(0);
      exitCropTool();
      return;
    }
    if (activeIndex > mediaItems.length - 1) {
      setActiveIndex(mediaItems.length - 1);
      exitCropTool();
    }
  }, [activeIndex, exitCropTool, mediaItems.length]);

  useEffect(() => {
    if (activeMedia?.kind === "video" && activeAdjustment === "crop") {
      exitCropTool();
    }
  }, [activeAdjustment, activeMedia, exitCropTool]);

  useEffect(() => {
    return () => {
      for (const item of mediaItems) {
        if (item.kind === "video") {
          URL.revokeObjectURL(item.previewObjectUrl);
        }
      }
    };
    // Only revoke on unmount; per-item revoke happens on remove.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- unmount cleanup snapshot
  }, []);

  const activeImageSize = activeImage ? imageSizes[activeImage.id] ?? null : null;

  useEffect(() => {
    let cancelled = false;
    const imageOnly = mediaItems.filter((item): item is PendingUploadImage => item.kind === "image");
    void Promise.all(
      imageOnly.map(async (image) => {
        try {
          const loaded = await loadImageElement(image.previewDataUrl);
          return {
            id: image.id,
            width: loaded.naturalWidth,
            height: loaded.naturalHeight,
          };
        } catch {
          return null;
        }
      }),
    ).then((results) => {
      if (cancelled) {
        return;
      }
      setImageSizes((previous) => {
        const next = { ...previous };
        let changed = false;
        for (const result of results) {
          if (!result) {
            continue;
          }
          const existing = next[result.id];
          if (!existing || existing.width !== result.width || existing.height !== result.height) {
            next[result.id] = { width: result.width, height: result.height };
            changed = true;
          }
        }
        const liveIds = new Set(imageOnly.map((image) => image.id));
        for (const id of Object.keys(next)) {
          if (!liveIds.has(id)) {
            delete next[id];
            changed = true;
          }
        }
        return changed ? next : previous;
      });
    });
    return () => {
      cancelled = true;
    };
  }, [mediaItems]);

  useEffect(() => {
    if (!activeImage || !activeImageSize) {
      return;
    }
    const clamped = clampDraftOffsets({
      naturalWidth: activeImageSize.width,
      naturalHeight: activeImageSize.height,
      zoom: activeDraft.zoom,
      offsetX: activeDraft.offsetX,
      offsetY: activeDraft.offsetY,
    });
    if (clamped.x === activeDraft.offsetX && clamped.y === activeDraft.offsetY) {
      return;
    }
    setImageEditDrafts((previous) => ({
      ...previous,
      [activeImage.id]: {
        ...(previous[activeImage.id] ?? createDefaultEditDraft()),
        offsetX: clamped.x,
        offsetY: clamped.y,
      },
    }));
  }, [activeDraft.offsetX, activeDraft.offsetY, activeDraft.zoom, activeImage, activeImageSize]);

  useEffect(() => {
    if (!isActive) {
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const response = await postWithAuth("/api/post-groups-get", {});
        if (!response.ok || cancelled) {
          return;
        }
        const payload = (await response.json()) as PostGroupsGetResponse;
        if (cancelled) {
          return;
        }
        setPostGroups(payload.groups);
      } catch {
        // Audience picker still works with permanent / all.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isActive]);

  useEffect(() => {
    if (audience.mode !== "group") {
      return;
    }
    if (!postGroups.some((group) => group.id === audience.groupId)) {
      setAudience({ mode: "permanent" });
    }
  }, [audience, postGroups]);

  const audienceWarning = useMemo(() => {
    if (audience.mode !== "group") {
      return null;
    }
    const group = postGroups.find((entry) => entry.id === audience.groupId);
    if (!group || group.member_ids.length > 0) {
      return null;
    }
    return "This group has no members — only you will see the post.";
  }, [audience, postGroups]);

  const onSelectAudience = (value: string) => {
    if (value === "permanent") {
      setAudience({ mode: "permanent" });
      return;
    }
    if (value === "all") {
      setAudience({ mode: "all" });
      return;
    }
    if (value.startsWith("group:")) {
      setAudience({ mode: "group", groupId: value.slice("group:".length) });
    }
  };

  const audienceSelectValue =
    audience.mode === "group" ? `group:${audience.groupId}` : audience.mode;

  const filledPollOptions = useMemo(
    () => pollOptions.map((option) => option.trim()).filter((option) => option.length > 0),
    [pollOptions],
  );
  const filledTierNames = useMemo(
    () => tierNames.map((name) => name.trim()).filter((name) => name.length > 0),
    [tierNames],
  );
  const filledTierListOptions = useMemo(
    () => tierListOptions.map((option) => option.trim()).filter((option) => option.length > 0),
    [tierListOptions],
  );
  const hasValidPoll = postKind === "poll" && filledPollOptions.length >= 2;
  const hasValidTierList =
    postKind === "tier_list" && filledTierNames.length >= 2 && filledTierListOptions.length >= 2;
  const hasPreviewContent =
    comment.trim().length > 0 ||
    mediaItems.length > 0 ||
    (postKind === "poll" && filledPollOptions.length > 0) ||
    (postKind === "tier_list" &&
      (filledTierNames.length > 0 || filledTierListOptions.length > 0));

  const canSubmit =
    postKind === "poll"
      ? hasValidPoll && !isPosting
      : postKind === "tier_list"
        ? hasValidTierList && !isPosting
        : (mediaItems.length > 0 || comment.trim().length > 0) && !isPosting;

  const previewPost = useMemo((): PostItem => {
    const previewMedia: PostMediaItem[] = mediaItems.map((item, index) =>
      item.kind === "video"
        ? { id: `preview-video-${index}`, kind: "video", poster_id: `preview-poster-${index}` }
        : { id: `preview-image-${index}`, kind: "image" },
    );
    const poll =
      postKind === "poll"
        ? buildPreviewPollState({
            optionTexts: pollOptions,
            selectionMode: pollSelectionMode,
            allowVoteChanges: pollAllowVoteChanges,
            durationHours: pollDurationHours,
          })
        : undefined;
    const tierList =
      postKind === "tier_list"
        ? buildPreviewTierListState({
            tierNames,
            optionTexts: tierListOptions,
          })
        : undefined;
    return {
      id: "create-post-preview",
      created_at: new Date().toISOString(),
      created_by: currentUserId,
      text: comment,
      data: {
        ...(previewMedia.length > 0 ? { media: previewMedia } : {}),
        ...(poll ? { poll } : {}),
        ...(tierList ? { tier_list: tierList } : {}),
      },
      like_count: 0,
      is_liked_by_viewer: false,
      username,
      email: null,
      author_profile_image_id: profileImageId,
      author_profile_image_url: profileImageUrl,
    };
  }, [
    comment,
    currentUserId,
    mediaItems,
    pollAllowVoteChanges,
    pollDurationHours,
    pollOptions,
    pollSelectionMode,
    postKind,
    profileImageId,
    profileImageUrl,
    tierListOptions,
    tierNames,
    username,
  ]);

  const previewMediaUrls = useMemo((): PostPreviewMedia[] =>
    mediaItems.map((item) =>
      item.kind === "video"
        ? { kind: "video", url: item.previewObjectUrl, posterUrl: item.posterDataUrl }
        : { kind: "image", url: item.previewDataUrl },
    ),
  [mediaItems]);

  const updateActiveDraft = (patch: Partial<ImageEditDraft>) => {
    if (!activeImage) {
      return;
    }
    setImageEditDrafts((previous) => {
      const current = previous[activeImage.id] ?? createDefaultEditDraft();
      return {
        ...previous,
        [activeImage.id]: {
          ...current,
          ...patch,
          adjustments: patch.adjustments ?? current.adjustments,
        },
      };
    });
  };

  const onSelectPostMedia = async (event: ChangeEvent<HTMLInputElement>) => {
    const fileList = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (fileList.length === 0) {
      return;
    }

    setStatusMessage("");
    try {
      if (postKind === "poll" || postKind === "tier_list") {
        const kindLabel = postKind === "poll" ? "Poll" : "Tier list";
        const imageFiles = fileList.filter((file) => file.type.startsWith("image/"));
        if (imageFiles.length === 0) {
          setStatusMessage(`${kindLabel} posts can only include a photo.`);
          return;
        }
        if (mediaItems.length + imageFiles.length > 1) {
          setStatusMessage(`${kindLabel} posts can include at most one photo.`);
          return;
        }
      }

      const remainingSlots = MAX_POST_MEDIA_ITEMS - mediaItems.length;
      if (remainingSlots <= 0) {
        setStatusMessage(`Posts can include at most ${MAX_POST_MEDIA_ITEMS} photos or videos.`);
        return;
      }
      const filesToAdd = fileList.slice(0, remainingSlots);
      if (filesToAdd.length < fileList.length) {
        setStatusMessage(`Only the first ${remainingSlots} files were added (max ${MAX_POST_MEDIA_ITEMS}).`);
      }

      const prepared: PendingUploadMedia[] = [];
      for (const file of filesToAdd) {
        if (file.type.startsWith("image/")) {
          const preparedImage = await prepareImageForUpload(file);
          prepared.push({
            kind: "image",
            id: crypto.randomUUID(),
            previewDataUrl: preparedImage.previewDataUrl,
            base64Data: preparedImage.base64Data,
            mimeType: preparedImage.mimeType,
          });
          continue;
        }
        if (postKind === "poll") {
          throw new Error("Poll posts can only include a photo.");
        }
        if (postKind === "tier_list") {
          throw new Error("Tier list posts can only include a photo.");
        }
        const preparedVideo = await prepareVideoForUpload(file);
        prepared.push({
          kind: "video",
          id: crypto.randomUUID(),
          previewObjectUrl: preparedVideo.previewObjectUrl,
          file: preparedVideo.file,
          mimeType: preparedVideo.mimeType,
          posterDataUrl: preparedVideo.poster.previewDataUrl,
          posterBase64Data: preparedVideo.poster.base64Data,
        });
      }

      setMediaItems((previous) => [...previous, ...prepared]);
      setImageEditDrafts((previous) => {
        const nextDrafts = { ...previous };
        for (const item of prepared) {
          if (item.kind === "image") {
            nextDrafts[item.id] = createDefaultEditDraft();
          }
        }
        return nextDrafts;
      });
      setActiveIndex(mediaItems.length);
      exitCropTool();
    } catch (error) {
      setStatusMessage(error instanceof Error ? error.message : "Failed to prepare media.");
    }
  };

  const onRemoveActiveMedia = () => {
    if (!activeMedia) {
      return;
    }
    const removedId = activeMedia.id;
    if (activeMedia.kind === "video") {
      URL.revokeObjectURL(activeMedia.previewObjectUrl);
    }
    const nextItems = mediaItems.filter((row) => row.id !== removedId);
    setMediaItems(nextItems);
    setImageEditDrafts((previous) => {
      const nextDrafts = { ...previous };
      delete nextDrafts[removedId];
      return nextDrafts;
    });
    exitCropTool();
    setActiveIndex((previous) => Math.max(0, Math.min(previous, nextItems.length - 1)));
  };

  const beginCropGestureFromPointers = () => {
    if (!activeImage) {
      return;
    }
    const points = [...pointersRef.current.values()];
    if (points.length >= 2) {
      cropDragStartRef.current = null;
      const [first, second] = points;
      pinchStartRef.current = {
        distance: Math.hypot(first.x - second.x, first.y - second.y),
        zoom: activeDraft.zoom,
        offsetX: activeDraft.offsetX,
        offsetY: activeDraft.offsetY,
      };
      return;
    }
    pinchStartRef.current = null;
    if (points.length === 1) {
      const point = points[0];
      cropDragStartRef.current = {
        x: point.x,
        y: point.y,
        startOffsetX: activeDraft.offsetX,
        startOffsetY: activeDraft.offsetY,
      };
    }
  };

  const onCarouselPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    event.currentTarget.setPointerCapture(event.pointerId);
    if (cropMode) {
      if (!activeImage || !activeImageSize) {
        return;
      }
      beginCropGestureFromPointers();
      return;
    }
    if (pointersRef.current.size === 1) {
      swipeStartRef.current = { x: event.clientX, y: event.clientY };
    }
  };

  const onCarouselPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!pointersRef.current.has(event.pointerId)) {
      return;
    }
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (!cropMode || !activeImage || !activeImageSize) {
      return;
    }

    const points = [...pointersRef.current.values()];
    if (points.length >= 2 && pinchStartRef.current) {
      const [first, second] = points;
      const distance = Math.hypot(first.x - second.x, first.y - second.y);
      if (pinchStartRef.current.distance <= 0) {
        return;
      }
      const nextZoom = Math.max(
        0.25,
        Math.min(3, pinchStartRef.current.zoom * (distance / pinchStartRef.current.distance)),
      );
      const clamped = clampDraftOffsets({
        naturalWidth: activeImageSize.width,
        naturalHeight: activeImageSize.height,
        zoom: nextZoom,
        offsetX: pinchStartRef.current.offsetX,
        offsetY: pinchStartRef.current.offsetY,
      });
      updateActiveDraft({ zoom: nextZoom, offsetX: clamped.x, offsetY: clamped.y });
      return;
    }

    if (!cropDragStartRef.current) {
      return;
    }
    const dx = event.clientX - cropDragStartRef.current.x;
    const dy = event.clientY - cropDragStartRef.current.y;
    const clamped = clampDraftOffsets({
      naturalWidth: activeImageSize.width,
      naturalHeight: activeImageSize.height,
      zoom: activeDraft.zoom,
      offsetX: cropDragStartRef.current.startOffsetX + dx,
      offsetY: cropDragStartRef.current.startOffsetY + dy,
    });
    updateActiveDraft({ offsetX: clamped.x, offsetY: clamped.y });
  };

  const onCarouselPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    pointersRef.current.delete(event.pointerId);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }

    if (cropMode) {
      if (pointersRef.current.size >= 2) {
        beginCropGestureFromPointers();
        return;
      }
      if (pointersRef.current.size === 1) {
        beginCropGestureFromPointers();
        return;
      }
      cropDragStartRef.current = null;
      pinchStartRef.current = null;
      return;
    }

    const start = swipeStartRef.current;
    swipeStartRef.current = null;
    if (!start || mediaItems.length < 2 || pointersRef.current.size > 0) {
      return;
    }
    const dx = event.clientX - start.x;
    if (dx <= -SWIPE_PAGE_THRESHOLD_PX) {
      goToIndex(activeIndex + 1);
      return;
    }
    if (dx >= SWIPE_PAGE_THRESHOLD_PX) {
      goToIndex(activeIndex - 1);
    }
  };

  const [maxImageAreaHeight, setMaxImageAreaHeight] = useState(0);
  useEffect(() => {
    if (mediaItems.length === 0) {
      setMaxImageAreaHeight(0);
    } else {
      setTimeout(() => {
        setMaxImageAreaHeight(100);
      }, 10);
    }
  }, [mediaItems]);

  const onPost = async () => {
    if (!canSubmit) {
      return;
    }

    if (postKind === "poll" && filledPollOptions.length < 2) {
      setStatusMessage("Add at least 2 poll options.");
      return;
    }

    if (postKind === "tier_list" && filledTierNames.length < 2) {
      setStatusMessage("Add at least 2 tiers.");
      return;
    }

    if (postKind === "tier_list" && filledTierListOptions.length < 2) {
      setStatusMessage("Add at least 2 options.");
      return;
    }

    if (postKind === "poll" && mediaItems.some((item) => item.kind === "video")) {
      setStatusMessage("Poll posts cannot include video.");
      return;
    }

    if (postKind === "tier_list" && mediaItems.some((item) => item.kind === "video")) {
      setStatusMessage("Tier list posts cannot include video.");
      return;
    }

    if (postKind === "poll" && mediaItems.length > 1) {
      setStatusMessage("Poll posts can include at most one photo.");
      return;
    }

    if (postKind === "tier_list" && mediaItems.length > 1) {
      setStatusMessage("Tier list posts can include at most one photo.");
      return;
    }

    const MIN_POST_PROGRESS_MS = 2000;
    const startedAt = Date.now();
    const totalSteps = mediaItems.length + 1;
    const isUploadingMedia = mediaItems.length > 0;
    let completedSteps = 0;

    const bumpStepProgress = () => {
      completedSteps += 1;
      const stepProgress = Math.round((completedSteps / totalSteps) * 90);
      setPostProgress((previous) => Math.max(previous ?? 0, stepProgress));
    };

    setIsPosting(true);
    setPostProgress(0);
    setStatusMessage(isUploadingMedia ? "Uploading…" : "Posting…");

    const progressTickId = window.setInterval(() => {
      const timeProgress = Math.round(
        Math.min(1, (Date.now() - startedAt) / MIN_POST_PROGRESS_MS) * 90,
      );
      setPostProgress((previous) => Math.max(previous ?? 0, timeProgress));
    }, 50);

    const postDebugContext = () => ({
      phase: "create" as string,
      postKind,
      mediaCount: mediaItems.length,
      mediaKinds: mediaItems.map((item) => item.kind),
      audienceMode: audience.mode,
      hasText: comment.trim().length > 0,
      completedSteps,
      totalSteps,
      elapsedMs: Date.now() - startedAt,
      online: typeof navigator !== "undefined" ? navigator.onLine : null,
    });

    try {
      const uploadedMedia: PostMediaItem[] = [];
      for (const item of mediaItems) {
        if (item.kind === "image") {
          const draft = imageEditDrafts[item.id] ?? createDefaultEditDraft();
          const baked = await bakeEditedImage({ sourceDataUrl: item.previewDataUrl, draft });
          const payload = await uploadPreparedImageToMainBucket(
            {
              base64Data: baked.base64Data,
              mimeType: baked.mimeType,
              previewDataUrl: baked.previewDataUrl,
            },
            postWithAuth,
          );
          if (!payload.image_id) {
            const message = "Image upload failed.";
            reportClientError("post_create_client", new Error(message), {
              ...postDebugContext(),
              phase: "upload_image",
              mimeType: baked.mimeType,
            });
            setStatusMessage(message);
            return;
          }
          uploadedMedia.push({ id: payload.image_id, kind: "image" });
          bumpStepProgress();
          continue;
        }

        const payload = await uploadPreparedVideoToMainBucket(
          {
            file: item.file,
            mimeType: item.mimeType,
            previewObjectUrl: item.previewObjectUrl,
            poster: {
              base64Data: item.posterBase64Data,
              mimeType: "image/jpeg",
              previewDataUrl: item.posterDataUrl,
            },
          },
          postWithAuth,
        );
        uploadedMedia.push({
          id: payload.video_id,
          kind: "video",
          poster_id: payload.poster_id,
        });
        bumpStepProgress();
      }

      const hasCommentText = comment.trim().length > 0;
      const dataPayload = {
        ...(uploadedMedia.length > 0 ? { media: uploadedMedia } : {}),
        ...(postKind === "poll"
          ? {
              poll: {
                options: filledPollOptions.map((text) => ({ text })),
                selection_mode: pollSelectionMode,
                allow_vote_changes: pollAllowVoteChanges,
                duration_hours: pollDurationHours,
              },
            }
          : {}),
        ...(postKind === "tier_list"
          ? {
              tier_list: {
                tiers: filledTierNames.map((name) => ({ name })),
                options: filledTierListOptions.map((text) => ({ text })),
              },
            }
          : {}),
      };
      const hasDataPayload = Object.keys(dataPayload).length > 0;

      const createResponse = await postWithAuth("/api/post-create", {
        ...(hasCommentText ? { text: comment } : {}),
        ...(hasDataPayload ? { data: dataPayload } : {}),
        audience:
          audience.mode === "group"
            ? { mode: "group", group_id: audience.groupId }
            : { mode: audience.mode },
      });
      if (!createResponse.ok) {
        const message = await readErrorMessage(createResponse);
        reportClientError(
          "post_create_client",
          new Error(`post-create HTTP ${createResponse.status}: ${message}`),
          {
            ...postDebugContext(),
            phase: "create",
            httpStatus: createResponse.status,
            uploadedMediaCount: uploadedMedia.length,
          },
        );
        setStatusMessage(message);
        return;
      }
      bumpStepProgress();

      for (const item of mediaItems) {
        if (item.kind === "video") {
          URL.revokeObjectURL(item.previewObjectUrl);
        }
      }
      setComment("");
      setMediaItems([]);
      setImageEditDrafts({});
      setActiveIndex(0);
      exitCropTool();
      setAudience({ mode: "permanent" });
      setPollOptions(["", ""]);
      setPollSelectionMode("single");
      setPollAllowVoteChanges(false);
      setPollDurationHours(24);
      setTierNames([...DEFAULT_TIER_NAMES]);
      setTierListOptions(["", ""]);
      setPostKind("post");

      const elapsed = Date.now() - startedAt;
      if (elapsed < MIN_POST_PROGRESS_MS) {
        await new Promise<void>((resolve) => {
          window.setTimeout(resolve, MIN_POST_PROGRESS_MS - elapsed);
        });
      }
      setPostProgress(100);
      setStatusMessage("Posted");
      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, 150);
      });
      setStatusMessage("");
      onPosted();
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to create post.";
      reportClientError("post_create_client", error, {
        ...postDebugContext(),
        phase: completedSteps < mediaItems.length ? "upload" : "create_or_unknown",
      });
      setStatusMessage(message);
    } finally {
      window.clearInterval(progressTickId);
      setIsPosting(false);
      setPostProgress(null);
    }
  };

  const activeAdjustmentOption =
    ADJUSTMENT_OPTIONS.find((option) => option.key === activeAdjustment) ?? ADJUSTMENT_OPTIONS[0];
  const activeSliderValue = cropMode ? activeDraft.zoom : activeDraft.adjustments[activeAdjustmentOption.key as Exclude<ImageAdjustmentKey, "crop">];

  const progressPercent = postProgress ?? 0;

  return (
    <div className="relative flex h-full min-h-0 w-full flex-col bg-bg">
      <header className="flex shrink-0 items-center justify-between gap-3 px-4 pb-2 pt-3">
        <h2 className="text-base font-semibold text-foreground">Create Post</h2>
        <IconButton
          type="button"
          variant="ghost"
          onClick={() => onCancel()}
          disabled={isPosting}
          aria-label="Close"
        >
          <CloseIcon className="h-5 w-5" />
        </IconButton>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-3">
        <input
          ref={createInputRef}
          type="file"
          accept="image/*,video/mp4,video/webm,video/quicktime,.mov"
          multiple
          onChange={onSelectPostMedia}
          className="hidden"
        />

        <div
          role="tablist"
          aria-label="Post type"
          className="relative mb-3 flex w-full rounded-full border-2 border-border bg-surface p-1"
        >
          <div
            aria-hidden
            className="absolute inset-y-1 left-1 rounded-full bg-accent transition-transform duration-200 ease-out"
            style={{
              width: `calc((100% - 0.5rem) / ${CREATE_POST_KINDS.length})`,
              transform: `translateX(${Math.max(activePostKindIndex, 0) * 100}%)`,
            }}
          />
          {CREATE_POST_KINDS.map((entry) => {
            const isActive = postKind === entry.kind;
            return (
              <button
                key={entry.kind}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setPostKind(entry.kind)}
                className={`relative z-10 flex flex-1 items-center justify-center gap-1 rounded-full px-1 py-2.5 text-xs font-semibold transition-colors ${
                  isActive ? "text-on-accent" : "text-muted hover:text-foreground"
                }`}
              >
                {isActive ? <CheckIcon aria-hidden className="h-3 w-3 shrink-0" strokeWidth={2.75} /> : null}
                <span className="truncate">{entry.label}</span>
              </button>
            );
          })}
        </div>

        <div className="mb-3">
          <label htmlFor="post-audience" className="mb-1 block text-xs font-semibold text-muted">
            Audience
          </label>
          <div className="relative">
            <select
              id="post-audience"
              value={audienceSelectValue}
              onChange={(event) => onSelectAudience(event.target.value)}
              className="w-full appearance-none rounded-xl border border-border bg-surface px-3 py-2 pr-10 text-sm text-foreground outline-none focus:border-muted"
            >
              <option value="permanent">All friends (including future)</option>
              <option value="all">All friends right now</option>
              {postGroups.map((group) => (
                <option key={group.id} value={`group:${group.id}`}>
                  {group.name} ({group.member_ids.length})
                </option>
              ))}
            </select>
            <ChevronDownIcon className="pointer-events-none absolute right-3 top-1/2 h-5 w-5 -translate-y-1/2 text-muted" />
          </div>
          {audienceWarning ? (
            <p className="mt-1 text-[11px] leading-snug text-muted">{audienceWarning}</p>
          ) : null}
        </div>

        <div className="mb-3">
          <p className="mb-1 text-xs font-semibold text-muted">Content</p>
          <button
            type="button"
            onClick={() => createInputRef.current?.click()}
            className="create-post-rgb-border flex w-full flex-col items-center justify-center gap-2 rounded-xl px-4 py-5 text-sm font-semibold transition"
          >
            <span className="create-post-rgb-icon" aria-hidden />
            <span className="create-post-rgb-text">Add photos or videos</span>
          </button>
        </div>

        {mediaItems.length > 0 ? (
          <div className="mt-4 space-y-3 overflow-hidden transition-all duration-1000" style={{ maxHeight: `${maxImageAreaHeight}vh`}}>
            <div className="relative overflow-visible px-1">
              <button
                type="button"
                onClick={() => goToIndex(activeIndex - 1)}
                disabled={activeIndex <= 0}
                className="absolute left-0 top-1/2 z-30 -translate-y-1/2 rounded-full border border-border bg-bg/90 p-3 text-muted shadow-md backdrop-blur-sm transition hover:text-foreground disabled:opacity-30"
                aria-label="Previous media"
              >
                <ChevronLeftIcon className="h-7 w-7" />
              </button>

              <div
                className={`relative mx-auto aspect-square w-full max-w-[min(92vw,24rem)] touch-none overflow-visible ${DONT_SWIPE_TABS_CLASSNAME}`}
                style={{ perspective: "1400px", transformStyle: "preserve-3d" }}
                onPointerDown={onCarouselPointerDown}
                onPointerMove={onCarouselPointerMove}
                onPointerUp={onCarouselPointerUp}
                onPointerCancel={onCarouselPointerUp}
              >
                {mediaItems.map((item, index) => {
                  const distance = index - activeIndex;
                  const slideStyle = slideTransformForDistance(distance);
                  const isActive = index === activeIndex;
                  if (item.kind === "video") {
                    return (
                      <div
                        key={item.id}
                        className="absolute left-1/2 top-1/2 h-[90%] w-[90%] origin-center overflow-hidden rounded-lg border border-border bg-bg shadow-lg shadow-black/45 transition-[transform,opacity] duration-300 ease-out"
                        style={{
                          transform: slideStyle.transform,
                          opacity: slideStyle.opacity,
                          zIndex: slideStyle.zIndex,
                          pointerEvents: isActive ? "auto" : "none",
                          transformStyle: "preserve-3d",
                        }}
                      >
                        <video
                          src={item.previewObjectUrl}
                          poster={item.posterDataUrl}
                          className="h-full w-full object-cover"
                          muted
                          playsInline
                          controls={isActive}
                          preload="metadata"
                        />
                        {isActive ? (
                          <button
                            type="button"
                            onPointerDown={(event) => event.stopPropagation()}
                            onClick={onRemoveActiveMedia}
                            className="absolute right-2 top-2 z-20 rounded-full bg-black/60 p-2.5 text-white opacity-70 hover:bg-black/80"
                            aria-label="Remove video"
                          >
                            <CloseIcon className="h-6 w-6" />
                          </button>
                        ) : null}
                      </div>
                    );
                  }

                  const draft = imageEditDrafts[item.id] ?? DEFAULT_EDIT_DRAFT;
                  const imageSize = imageSizes[item.id];
                  const baseScale = imageSize
                    ? Math.max(PREVIEW_SIZE_PX / imageSize.width, PREVIEW_SIZE_PX / imageSize.height)
                    : 1;
                  const slideFilter = buildCanvasFilter(draft.adjustments);
                  const slideVignetteOpacity = (draft.adjustments.vignette / 100) * 0.72;
                  return (
                    <div
                      key={item.id}
                      className="absolute left-1/2 top-1/2 h-[90%] w-[90%] origin-center overflow-hidden rounded-lg border border-border bg-black shadow-lg shadow-black/45 transition-[transform,opacity] duration-300 ease-out"
                      style={{
                        transform: slideStyle.transform,
                        opacity: slideStyle.opacity,
                        zIndex: slideStyle.zIndex,
                        pointerEvents: isActive ? "auto" : "none",
                        transformStyle: "preserve-3d",
                      }}
                    >
                      {imageSize ? (
                        <div className="relative h-full w-full overflow-hidden rounded-lg bg-black">
                          <img
                            src={item.previewDataUrl}
                            alt="New post preview"
                            draggable={false}
                            className="pointer-events-none absolute left-1/2 top-1/2 max-w-none select-none"
                            style={{
                              width: `${imageSize.width * baseScale * draft.zoom}px`,
                              height: `${imageSize.height * baseScale * draft.zoom}px`,
                              transform: `translate(-50%, -50%) translate(${draft.offsetX}px, ${draft.offsetY}px)`,
                              filter: slideFilter,
                            }}
                          />
                          {draft.adjustments.vignette > 0 ? (
                            <div
                              className="pointer-events-none absolute inset-0"
                              style={{
                                background:
                                  "radial-gradient(circle at center, rgba(0,0,0,0) 45%, rgba(0,0,0,var(--vignette-opacity)) 100%)",
                                ["--vignette-opacity" as string]: `${slideVignetteOpacity}`,
                              }}
                            />
                          ) : null}
                          {isActive && cropMode ? (
                            <div className="pointer-events-none absolute inset-0 border-2 border-dashed border-accent/80" />
                          ) : null}
                        </div>
                      ) : (
                        <img
                          src={item.previewDataUrl}
                          alt="New post preview"
                          draggable={false}
                          className="h-full w-full object-cover"
                        />
                      )}
                      {isActive ? (
                        <button
                          type="button"
                          onPointerDown={(event) => event.stopPropagation()}
                          onClick={onRemoveActiveMedia}
                          className="absolute right-2 top-2 z-20 rounded-full bg-black/60 p-2.5 text-white opacity-70 hover:bg-black/80"
                          aria-label="Remove image"
                        >
                          <CloseIcon className="h-6 w-6" />
                        </button>
                      ) : null}
                    </div>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => goToIndex(activeIndex + 1)}
                disabled={activeIndex >= mediaItems.length - 1}
                className="absolute right-0 top-1/2 z-30 -translate-y-1/2 rounded-full border border-border bg-bg/90 p-3 text-muted shadow-md backdrop-blur-sm transition hover:text-foreground disabled:opacity-30"
                aria-label="Next media"
              >
                <ChevronRightIcon className="h-7 w-7" />
              </button>
            </div>

            {mediaItems.length > 1 ? (
              <p className="text-center text-xs text-muted">
                {activeIndex + 1} / {mediaItems.length}
              </p>
            ) : null}

            {activeImage ? (
            <div className="rounded-lg border-border px-2 py-2">
              <div className="flex items-center justify-center gap-1.5 overflow-x-auto px-1 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                  {ADJUSTMENT_OPTIONS.map((option) => {
                    const Icon = option.icon;
                    return (
                      <button
                        key={option.key}
                        type="button"
                        onClick={() => setActiveAdjustment(option.key)}
                        className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md border transition ${
                          option.key === activeAdjustment
                            ? "border-accent bg-accent text-on-accent"
                            : "border-border bg-bg text-muted hover:text-foreground"
                        }`}
                        aria-label={option.label}
                        title={option.label}
                      >
                        <Icon className="h-5 w-5" />
                      </button>
                    );
                  })}
                <button
                  type="button"
                  onClick={() => {
                    if (!activeImage) {
                      return;
                    }
                    setImageEditDrafts((previous) => ({
                      ...previous,
                      [activeImage.id]: createDefaultEditDraft(),
                    }));
                    setActiveAdjustment("brightness");
                  }}
                  className="inline-flex opacity-50 h-11 w-11 shrink-0 items-center justify-center rounded-md border border-border bg-bg text-muted transition hover:text-foreground"
                  aria-label="Reset"
                  title="Reset"
                >
                  <RotateIcon className="h-5 w-5" />
                </button>
              </div>

              <div className="mt-2 flex items-center gap-3">
                <input
                  type="range"
                  min={activeAdjustmentOption.min}
                  max={activeAdjustmentOption.max}
                  step={activeAdjustmentOption.step}
                  value={activeSliderValue}
                  onChange={(event) => {
                    const nextValue = Number(event.target.value);
                    if (cropMode) {
                      updateActiveDraft({ zoom: nextValue });
                      return;
                    }
                    updateActiveDraft({
                      adjustments: {
                        ...activeDraft.adjustments,
                        [activeAdjustmentOption.key]: nextValue,
                      },
                    });
                  }}
                  className="h-10 min-w-0 flex-1 cursor-pointer appearance-none rounded-full bg-transparent accent-accent [&::-webkit-slider-runnable-track]:h-2.5 [&::-webkit-slider-runnable-track]:rounded-full [&::-webkit-slider-runnable-track]:bg-border [&::-webkit-slider-thumb]:-mt-1.5 [&::-webkit-slider-thumb]:h-6 [&::-webkit-slider-thumb]:w-6 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-accent [&::-moz-range-track]:h-2.5 [&::-moz-range-track]:rounded-full [&::-moz-range-track]:bg-border [&::-moz-range-thumb]:h-6 [&::-moz-range-thumb]:w-6 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-accent"
                />
                <span className="w-10 shrink-0 text-right text-xs text-muted">
                  {cropMode
                    ? `${activeDraft.zoom.toFixed(1)}x`
                    : activeSliderValue > 0
                      ? `+${activeSliderValue}`
                      : activeSliderValue}
                </span>
              </div>
              {cropMode ? (
                <p className="mt-0.5 text-center text-[10px] text-muted">
                  Pinch or zoom out to fit; drag to pan
                </p>
              ) : null}
            </div>
            ) : (
              <p className="text-center text-xs text-muted">Video ready — no filters in this version.</p>
            )}
          </div>
        ) : null}

        <MentionComposer
          as="textarea"
          inputRef={textInputRef}
          value={comment}
          onValueChange={setComment}
          candidates={mentionCandidates}
          onMentionOpen={ensureMentionCandidates}
          rows={4}
          placeholder={
            postKind === "poll" || postKind === "tier_list"
              ? "Ask a question..."
              : "What's on your mind?"
          }
          containerClassName="mb-1"
          className="max-h-[28vh] min-h-[6.5rem] w-full resize-y rounded-xl border border-border bg-surface px-3 py-2.5 text-sm text-foreground outline-none focus:border-muted"
        />

        {postKind === "tier_list" ? (
          <div className="mt-4 space-y-4">
            <div>
              <p className="mb-2 text-xs font-semibold text-muted">Tiers (2–{MAX_TIER_LIST_TIERS})</p>
              <div className="space-y-2">
                {tierNames.map((tierName, index) => (
                  <div key={`tier-name-${index}`} className="flex items-center gap-2">
                    <TextField
                      type="text"
                      value={tierName}
                      onChange={(event) => {
                        const nextValue = event.target.value;
                        setTierNames((previous) =>
                          previous.map((entry, entryIndex) =>
                            entryIndex === index ? nextValue : entry,
                          ),
                        );
                      }}
                      placeholder={`Tier ${index + 1}`}
                      maxLength={200}
                      tone="surface"
                    />
                    {tierNames.length > 2 ? (
                      <IconButton
                        type="button"
                        variant="bordered"
                        onClick={() =>
                          setTierNames((previous) =>
                            previous.filter((_, entryIndex) => entryIndex !== index),
                          )
                        }
                        aria-label={`Remove tier ${index + 1}`}
                      >
                        <CloseIcon className="h-4 w-4" />
                      </IconButton>
                    ) : null}
                  </div>
                ))}
              </div>
              {tierNames.length < MAX_TIER_LIST_TIERS ? (
                <button
                  type="button"
                  onClick={() => setTierNames((previous) => [...previous, ""])}
                  className="mt-2 text-sm font-semibold text-accent hover:brightness-110"
                >
                  + Add tier
                </button>
              ) : null}
            </div>

            <div>
              <p className="mb-2 text-xs font-semibold text-muted">
                Options (2–{MAX_TIER_LIST_OPTIONS})
              </p>
              <div className="space-y-2">
                {tierListOptions.map((option, index) => (
                  <div key={`tier-option-${index}`} className="flex items-center gap-2">
                    <TextField
                      type="text"
                      value={option}
                      onChange={(event) => {
                        const nextValue = event.target.value;
                        setTierListOptions((previous) =>
                          previous.map((entry, entryIndex) =>
                            entryIndex === index ? nextValue : entry,
                          ),
                        );
                      }}
                      placeholder={`Option ${index + 1}`}
                      maxLength={200}
                      tone="surface"
                    />
                    {tierListOptions.length > 2 ? (
                      <IconButton
                        type="button"
                        variant="bordered"
                        onClick={() =>
                          setTierListOptions((previous) =>
                            previous.filter((_, entryIndex) => entryIndex !== index),
                          )
                        }
                        aria-label={`Remove option ${index + 1}`}
                      >
                        <CloseIcon className="h-4 w-4" />
                      </IconButton>
                    ) : null}
                  </div>
                ))}
              </div>
              {tierListOptions.length < MAX_TIER_LIST_OPTIONS ? (
                <button
                  type="button"
                  onClick={() => setTierListOptions((previous) => [...previous, ""])}
                  className="mt-2 text-sm font-semibold text-accent hover:brightness-110"
                >
                  + Add option
                </button>
              ) : null}
            </div>
          </div>
        ) : null}

        {postKind === "poll" ? (
          <div className="mt-4 space-y-4">
            <div>
              <p className="mb-2 text-xs font-semibold text-muted">Options (2–10)</p>
              <div className="space-y-2">
                {pollOptions.map((option, index) => (
                  <div key={`poll-option-${index}`} className="flex items-center gap-2">
                    <TextField
                      type="text"
                      value={option}
                      onChange={(event) => {
                        const nextValue = event.target.value;
                        setPollOptions((previous) =>
                          previous.map((entry, entryIndex) =>
                            entryIndex === index ? nextValue : entry,
                          ),
                        );
                      }}
                      placeholder={`Option ${index + 1}`}
                      maxLength={200}
                      tone="surface"
                    />
                    {pollOptions.length > 2 ? (
                      <IconButton
                        type="button"
                        variant="bordered"
                        onClick={() =>
                          setPollOptions((previous) => previous.filter((_, entryIndex) => entryIndex !== index))
                        }
                        aria-label={`Remove option ${index + 1}`}
                      >
                        <CloseIcon className="h-4 w-4" />
                      </IconButton>
                    ) : null}
                  </div>
                ))}
              </div>
              {pollOptions.length < 10 ? (
                <button
                  type="button"
                  onClick={() => setPollOptions((previous) => [...previous, ""])}
                  className="mt-2 text-sm font-semibold text-accent hover:brightness-110"
                >
                  + Add option
                </button>
              ) : null}
            </div>

            <div>
              <p className="mb-2 text-xs font-semibold text-muted">Selection</p>
              <div className="flex gap-2">
                {([
                  { mode: "single", label: "One choice" },
                  { mode: "multiple", label: "Multiple choices" },
                ] as const).map((entry) => (
                  <button
                    key={entry.mode}
                    type="button"
                    onClick={() => setPollSelectionMode(entry.mode)}
                    className={`flex-1 rounded-lg border px-3 py-2 text-sm transition ${
                      pollSelectionMode === entry.mode
                        ? "border-accent bg-accent/20 text-foreground"
                        : "border-border bg-surface text-muted"
                    }`}
                  >
                    {entry.label}
                  </button>
                ))}
              </div>
            </div>

            <label className="flex items-center gap-2 text-sm text-foreground">
              <input
                type="checkbox"
                checked={pollAllowVoteChanges}
                onChange={(event) => setPollAllowVoteChanges(event.target.checked)}
                className="h-4 w-4"
              />
              Allow changing votes before the poll closes
            </label>

            <div>
              <label htmlFor="poll-duration" className="mb-1 block text-xs font-semibold text-muted">
                Duration
              </label>
              <div className="relative">
                <select
                  id="poll-duration"
                  value={pollDurationHours}
                  onChange={(event) =>
                    setPollDurationHours(Number(event.target.value) as PollDurationHours)
                  }
                  className="w-full appearance-none rounded-lg border border-border bg-surface px-3 py-2 pr-10 text-sm text-foreground outline-none focus:border-muted"
                >
                  {POLL_DURATION_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
                <ChevronDownIcon className="pointer-events-none absolute right-3 top-1/2 h-5 w-5 -translate-y-1/2 text-muted" />
              </div>
            </div>
          </div>
        ) : null}

        {hasPreviewContent ? (
          <div className="create-post-preview-in mt-4">
            <p className="mb-2 text-xs font-semibold text-muted">Preview</p>
            <PostSection
              post={previewPost}
              currentUserId={currentUserId}
              previewMedia={previewMediaUrls}
              isPreview
              disableCommentSendInput={true}
              className="rounded-lg border border-border"
            />
          </div>
        ) : null}

        {statusMessage && postProgress === null ? (
          <p className="mt-2 text-xs text-muted">{statusMessage}</p>
        ) : null}
      </div>

      <footer className="flex shrink-0 items-center justify-end border-t border-border px-4 py-3">
        <button
          type="button"
          onClick={onPost}
          disabled={!canSubmit}
          className="create-post-rgb-border rounded-xl px-5 py-2.5 text-sm font-semibold transition disabled:opacity-50"
        >
          <span className="create-post-rgb-text">
            {isPosting ? "Posting..." : "Post →"}
          </span>
        </button>
      </footer>

      {postProgress !== null ? (
        <div
          className="absolute inset-0 z-20 flex items-center justify-center bg-bg/80 px-8"
          role="status"
          aria-live="polite"
          aria-busy={isPosting}
        >
          <div className="w-full max-w-sm">
            <p className="mb-3 text-center text-sm font-semibold text-foreground">
              {statusMessage || "Posting…"}
            </p>
            <div className="h-2 overflow-hidden rounded-full bg-border">
              <div
                className="h-full rounded-full bg-accent transition-[width] duration-100 ease-out"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
            <p className="mt-2 text-center text-xs text-muted">{progressPercent}%</p>
          </div>
        </div>
      ) : null}
    </div>
  );
}
