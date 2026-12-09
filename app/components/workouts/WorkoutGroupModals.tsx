"use client";

import { useCallback, useEffect, useState } from "react";
import AnimatedModal from "@/app/components/utils/AnimatedModal";
import UserSearch, { type UserSearchOption } from "@/app/components/UserSearch";
import {
  postWithAuth,
  readErrorMessage,
} from "@/app/components/workouts/workoutUiShared";
import { Button, TextField } from "@/app/ui-components";
import type {
  WorkoutGroupDetail,
  WorkoutGroupSummary,
  WorkoutNotificationPreference,
} from "@/app/types/interfaces";

const NOTIFICATION_CYCLE: WorkoutNotificationPreference[] = ["off", "few", "all"];

function nextNotificationPreference(
  current: WorkoutNotificationPreference | undefined,
): WorkoutNotificationPreference {
  const index = NOTIFICATION_CYCLE.indexOf(current ?? "all");
  return NOTIFICATION_CYCLE[(index + 1) % NOTIFICATION_CYCLE.length] ?? "all";
}

function notificationPreferenceLabel(value: WorkoutNotificationPreference | undefined): string {
  if (value === "off") {
    return "Off";
  }
  if (value === "few") {
    return "Few";
  }
  return "All";
}

type CreateGroupModalProps = {
  isPresented: boolean;
  isClosing: boolean;
  onClose: () => void;
  onCreated: (group: WorkoutGroupDetail) => void;
};

export function CreateWorkoutGroupModal({
  isPresented,
  isClosing,
  onClose,
  onCreated,
}: CreateGroupModalProps) {
  const [name, setName] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedMembers, setSelectedMembers] = useState<UserSearchOption[]>([]);
  const [isSaving, setIsSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");

  useEffect(() => {
    if (!isPresented) {
      return;
    }
    setName("");
    setSearchQuery("");
    setSelectedMembers([]);
    setStatusMessage("");
  }, [isPresented]);

  const searchUsers = useCallback(async (query: string): Promise<UserSearchOption[]> => {
    const response = await postWithAuth("/api/friend-search", { query });
    if (!response.ok) {
      return [];
    }
    const payload = (await response.json()) as {
      users?: Array<{
        id: string;
        username: string;
        email: string | null;
        relation?: { accepted: boolean | null } | null;
      }>;
    };
    return (payload.users ?? [])
      .filter((user) => user.relation?.accepted === true)
      .map((user) => ({
        id: user.id,
        username: user.username,
        email: user.email,
        friendshipStatus: "friends" as const,
      }));
  }, []);

  const onCreate = async () => {
    if (isSaving) {
      return;
    }
    const trimmed = name.trim();
    if (!trimmed) {
      setStatusMessage("Enter a group name.");
      return;
    }
    setIsSaving(true);
    setStatusMessage("");
    try {
      const response = await postWithAuth("/api/workout-group-create", {
        name: trimmed,
        invite_user_ids: selectedMembers.map((member) => member.id),
      });
      if (!response.ok) {
        setStatusMessage(await readErrorMessage(response));
        return;
      }
      const payload = (await response.json()) as { group: WorkoutGroupDetail };
      onCreated(payload.group);
      onClose();
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <AnimatedModal
      isPresented={isPresented}
      isClosing={isClosing}
      onClose={onClose}
      ariaLabel="Create workout group"
      title="Create group"
      panelClassName="h-[80dvh] max-w-md bg-bg shadow-xl"
    >
      <div className="flex h-full min-h-0 flex-col px-4 py-3">
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto">
          <TextField
            label="Group name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Morning crew"
          />
          <div className="space-y-2">
            <p className="text-sm font-medium text-foreground">Invite friends</p>
            <UserSearch
              value={searchQuery}
              onValueChange={setSearchQuery}
              onSelect={(option) => {
                setSelectedMembers((previous) =>
                  previous.some((member) => member.id === option.id)
                    ? previous
                    : [...previous, option],
                );
                setSearchQuery("");
              }}
              searchUsers={searchUsers}
              placeholder="Search friends"
            />
            {selectedMembers.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {selectedMembers.map((member) => (
                  <button
                    key={member.id}
                    type="button"
                    className="rounded-full border border-border bg-surface px-3 py-1 text-xs text-foreground"
                    onClick={() =>
                      setSelectedMembers((previous) =>
                        previous.filter((row) => row.id !== member.id),
                      )
                    }
                  >
                    {member.username} ×
                  </button>
                ))}
              </div>
            ) : null}
          </div>
          {statusMessage ? <p className="text-sm text-danger">{statusMessage}</p> : null}
        </div>
        <div className="flex justify-end gap-2 border-t border-border pt-3">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" disabled={isSaving} onClick={() => void onCreate()}>
            {isSaving ? "Creating…" : "Create"}
          </Button>
        </div>
      </div>
    </AnimatedModal>
  );
}

type ManageGroupModalProps = {
  isPresented: boolean;
  isClosing: boolean;
  onClose: () => void;
  group: WorkoutGroupSummary | null;
  currentUserId: string;
  onUpdated: (group: WorkoutGroupDetail | null) => void;
};

export function ManageWorkoutGroupModal({
  isPresented,
  isClosing,
  onClose,
  group,
  currentUserId,
  onUpdated,
}: ManageGroupModalProps) {
  const [detail, setDetail] = useState<WorkoutGroupDetail | null>(null);
  const [nameDraft, setNameDraft] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [statusMessage, setStatusMessage] = useState("");
  const [isBusy, setIsBusy] = useState(false);

  useEffect(() => {
    if (!isPresented || !group) {
      return;
    }
    let cancelled = false;
    const load = async () => {
      const response = await postWithAuth("/api/workout-group-get", {
        workout_group_id: group.id,
      });
      if (!response.ok || cancelled) {
        if (!cancelled) {
          setStatusMessage(await readErrorMessage(response));
        }
        return;
      }
      const payload = (await response.json()) as { group: WorkoutGroupDetail };
      if (cancelled) {
        return;
      }
      setDetail(payload.group);
      setNameDraft(payload.group.name);
      setStatusMessage("");
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [group, isPresented]);

  const searchUsers = useCallback(async (query: string): Promise<UserSearchOption[]> => {
    const response = await postWithAuth("/api/friend-search", { query });
    if (!response.ok) {
      return [];
    }
    const payload = (await response.json()) as {
      users?: Array<{
        id: string;
        username: string;
        email: string | null;
        relation?: { accepted: boolean | null } | null;
      }>;
    };
    const existingIds = new Set((detail?.members ?? []).map((member) => member.user_id));
    return (payload.users ?? [])
      .filter(
        (user) => user.relation?.accepted === true && !existingIds.has(user.id),
      )
      .map((user) => ({
        id: user.id,
        username: user.username,
        email: user.email,
        friendshipStatus: "friends" as const,
      }));
  }, [detail?.members]);

  if (!group) {
    return null;
  }

  const onSaveName = async () => {
    if (!detail?.is_owner || isBusy) {
      return;
    }
    const trimmed = nameDraft.trim();
    if (!trimmed) {
      setStatusMessage("Name cannot be empty.");
      return;
    }
    setIsBusy(true);
    try {
      const response = await postWithAuth("/api/workout-group-update", {
        workout_group_id: group.id,
        name: trimmed,
      });
      if (!response.ok) {
        setStatusMessage(await readErrorMessage(response));
        return;
      }
      const payload = (await response.json()) as { group: WorkoutGroupDetail };
      setDetail(payload.group);
      onUpdated(payload.group);
    } finally {
      setIsBusy(false);
    }
  };

  const onInvite = async (option: UserSearchOption) => {
    if (isBusy) {
      return;
    }
    setIsBusy(true);
    try {
      const response = await postWithAuth("/api/workout-group-invite", {
        workout_group_id: group.id,
        user_ids: [option.id],
      });
      if (!response.ok) {
        setStatusMessage(await readErrorMessage(response));
        return;
      }
      const payload = (await response.json()) as { group: WorkoutGroupDetail };
      setDetail(payload.group);
      onUpdated(payload.group);
      setSearchQuery("");
    } finally {
      setIsBusy(false);
    }
  };

  const onRemoveMember = async (userId: string) => {
    if (isBusy) {
      return;
    }
    setIsBusy(true);
    try {
      const response = await postWithAuth("/api/workout-group-remove-member", {
        workout_group_id: group.id,
        user_id: userId,
      });
      if (!response.ok) {
        setStatusMessage(await readErrorMessage(response));
        return;
      }
      const payload = (await response.json()) as {
        group: WorkoutGroupDetail | null;
        left?: boolean;
      };
      if (payload.left) {
        onUpdated(null);
        onClose();
        return;
      }
      setDetail(payload.group);
      onUpdated(payload.group);
    } finally {
      setIsBusy(false);
    }
  };

  const onToggleNotifications = async () => {
    if (!detail || isBusy) {
      return;
    }
    setIsBusy(true);
    try {
      const response = await postWithAuth("/api/workout-group-set-notifications", {
        workout_group_id: group.id,
        notification_preference: nextNotificationPreference(detail.notification_preference),
      });
      if (!response.ok) {
        setStatusMessage(await readErrorMessage(response));
        return;
      }
      const payload = (await response.json()) as { group: WorkoutGroupDetail };
      setDetail(payload.group);
      onUpdated(payload.group);
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <AnimatedModal
      isPresented={isPresented}
      isClosing={isClosing}
      onClose={onClose}
      ariaLabel="Manage workout group"
      title={detail?.name ?? group.name}
      panelClassName="h-[85dvh] max-w-md bg-bg shadow-xl"
    >
      <div className="flex h-full min-h-0 flex-col space-y-3 overflow-y-auto px-4 py-3">
        {detail?.is_owner ? (
          <div className="flex gap-2">
            <TextField
              label="Group name"
              value={nameDraft}
              onChange={(event) => setNameDraft(event.target.value)}
              className="min-w-0 flex-1"
            />
            <Button
              type="button"
              size="sm"
              className="self-end"
              disabled={isBusy}
              onClick={() => void onSaveName()}
            >
              Save
            </Button>
          </div>
        ) : null}

        <button
          type="button"
          className="flex w-full items-center justify-between rounded-lg border border-border bg-surface px-3 py-2 text-sm"
          onClick={() => void onToggleNotifications()}
          disabled={isBusy}
        >
          <span>Notifications</span>
          <span className="text-muted">
            {notificationPreferenceLabel(detail?.notification_preference)}
          </span>
        </button>

        <div className="space-y-2">
          <p className="text-sm font-medium text-foreground">Invite</p>
          <UserSearch
            value={searchQuery}
            onValueChange={setSearchQuery}
            onSelect={(option) => {
              void onInvite(option);
            }}
            searchUsers={searchUsers}
            placeholder="Search friends to invite"
          />
        </div>

        <div className="space-y-2">
          <p className="text-sm font-medium text-foreground">Members</p>
          {(detail?.members ?? []).map((member) => {
            const canOwnerRemove = detail?.is_owner === true && !member.is_owner;
            const isSelf = member.user_id === currentUserId;
            const canSelfLeave = isSelf && !member.is_owner;
            return (
              <div
                key={member.user_id}
                className="flex items-center justify-between gap-2 rounded-lg border border-border bg-surface px-3 py-2"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-foreground">
                    {member.username}
                    {member.is_owner ? " · owner" : ""}
                    {isSelf ? " · you" : ""}
                  </p>
                  <p className="text-xs text-muted">
                    {member.accepted === true
                      ? "Accepted"
                      : member.accepted === false
                        ? "Rejected"
                        : "Pending"}
                  </p>
                </div>
                {canOwnerRemove || canSelfLeave ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="danger"
                    disabled={isBusy}
                    onClick={() => void onRemoveMember(member.user_id)}
                  >
                    {canSelfLeave ? "Leave" : "Remove"}
                  </Button>
                ) : null}
              </div>
            );
          })}
        </div>

        {statusMessage ? <p className="text-sm text-danger">{statusMessage}</p> : null}
      </div>
    </AnimatedModal>
  );
}
