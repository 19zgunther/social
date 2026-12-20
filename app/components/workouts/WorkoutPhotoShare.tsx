"use client";

import { useRef, useState } from "react";
import CachedImage from "@/app/components/utils/CachedImage";
import AnimatedModal, { useAnimatedModal } from "@/app/components/utils/AnimatedModal";
import {
  postWithAuth,
  readErrorMessage,
  workoutOverviewText,
} from "@/app/components/workouts/workoutUiShared";
import {
  prepareImageForUpload,
  uploadPreparedImageToMainBucket,
} from "@/app/components/utils/client_file_storage_utils";
import { Button } from "@/app/ui-components";
import type { WorkoutCard } from "@/app/types/interfaces";

type WorkoutPhotoShareProps = {
  workout: WorkoutCard;
  onUpdated: (workout: WorkoutCard) => void;
};

export default function WorkoutPhotoShare({ workout, onUpdated }: WorkoutPhotoShareProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [isSharing, setIsSharing] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");
  const shareModal = useAnimatedModal();

  const onPickPhoto = () => {
    fileInputRef.current?.click();
  };

  const onFileChange = async (file: File | undefined) => {
    if (!file) {
      return;
    }
    setIsUploading(true);
    setStatusMessage("");
    try {
      const prepared = await prepareImageForUpload(file);
      const uploaded = await uploadPreparedImageToMainBucket(prepared, postWithAuth);
      const response = await postWithAuth("/api/workout-update", {
        workout_id: workout.id,
        photo_id: uploaded.image_id,
      });
      if (!response.ok) {
        setStatusMessage(await readErrorMessage(response));
        return;
      }
      const payload = (await response.json()) as { workout: WorkoutCard };
      onUpdated(payload.workout);
      shareModal.open();
    } catch (error) {
      setStatusMessage(error instanceof Error ? error.message : "Failed to add photo.");
    } finally {
      setIsUploading(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    }
  };

  const onShare = async () => {
    setIsSharing(true);
    setStatusMessage("");
    try {
      const response = await postWithAuth("/api/workout-share-post", {
        workout_id: workout.id,
      });
      if (!response.ok) {
        setStatusMessage(await readErrorMessage(response));
        return;
      }
      shareModal.close();
    } finally {
      setIsSharing(false);
    }
  };

  const title = workout.title?.trim() || "Workout";
  const overview = workoutOverviewText(workout.activity_data);

  return (
    <div className="flex flex-col gap-2">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(event) => {
          void onFileChange(event.target.files?.[0]);
        }}
      />
      {workout.photo_id && workout.photo_url ? (
        <div className="overflow-hidden rounded-xl border border-border">
          <CachedImage
            imageId={workout.photo_id}
            signedUrl={workout.photo_url}
            imageStorageUserId={workout.user_id}
            alt=""
            className="h-32 w-full object-cover"
          />
        </div>
      ) : null}
      <Button
        type="button"
        size="sm"
        variant="secondary"
        className="w-full"
        disabled={isUploading}
        onClick={onPickPhoto}
      >
        {isUploading ? "Uploading…" : workout.photo_id ? "Change photo" : "Add photo"}
      </Button>
      {workout.photo_id ? (
        <Button
          type="button"
          size="sm"
          variant="secondary"
          className="w-full"
          onClick={() => shareModal.open()}
        >
          Post to feed
        </Button>
      ) : null}
      {statusMessage ? <p className="text-xs text-danger">{statusMessage}</p> : null}

      <AnimatedModal
        isPresented={shareModal.isPresented}
        isClosing={shareModal.isClosing}
        onClose={shareModal.close}
        ariaLabel="Post workout to feed"
        title="Post this workout?"
        panelClassName="max-w-sm bg-bg shadow-xl"
      >
        <div className="space-y-3 px-4 pb-4 pt-1">
          <p className="text-sm text-foreground">
            Share this workout as a post in the main feed?
          </p>
          <p className="text-xs text-muted">
            {title} · {overview}
          </p>
          <div className="flex gap-2">
            <Button
              type="button"
              variant="secondary"
              className="flex-1"
              onClick={() => shareModal.close()}
            >
              Not now
            </Button>
            <Button
              type="button"
              className="flex-1"
              disabled={isSharing}
              onClick={() => void onShare()}
            >
              {isSharing ? "Posting…" : "Post"}
            </Button>
          </div>
        </div>
      </AnimatedModal>
    </div>
  );
}
