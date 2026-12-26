import { CSSProperties } from "react";

type Mode = "login" | "signup";
type AppTab =
    | "feed"
    | "messages"
    | "events"
    | "workouts"
    | "profile"
    | "feedback"
    | "thread"
    | "thread_settings"
    | "thread_event"
    | "profile_settings"
    | "other_user_profile";

const MOBILE_FRAME_STYLE: CSSProperties = {
    width: "100vw",
    maxWidth: "32rem",
};
const APP_VIEWPORT_STYLE: CSSProperties = {
    height: "100dvh",
    minHeight: "100svh",
};

const parseDeepLinkFromLocation = (): {
    tab: AppTab | null;
    threadId: string | null;
    eventId: string | null;
    openCreatePost: boolean;
    openEReader: boolean;
} => {
    const params = new URLSearchParams(window.location.search);
    const tabParam = params.get("tab");
    const threadIdParam = params.get("thread_id");
    const eventIdParam = params.get("event_id");
    const openCreatePost = tabParam === "create_post";
    const openEReader = tabParam === "e_reader";
    let tab: AppTab | null =
        tabParam === "feed" ||
            tabParam === "messages" ||
            tabParam === "groups" || // legacy deep link → messages
            tabParam === "events" ||
            tabParam === "shared_event_posts" || // legacy deep link → events
            tabParam === "workouts" ||
            tabParam === "profile" ||
            tabParam === "feedback"
            ? tabParam === "shared_event_posts"
                ? "events"
                : tabParam === "groups"
                    ? "messages"
                    : tabParam
            : null;
    if (openCreatePost) {
        tab = "profile";
    }
    if (openEReader) {
        tab = "profile_settings";
    }
    if (!tab && eventIdParam?.trim()) {
        tab = "events";
    }
    if (!tab && threadIdParam) {
        tab = "messages";
    }

    return {
        tab,
        threadId: threadIdParam?.trim() || null,
        eventId: eventIdParam?.trim() || null,
        openCreatePost,
        openEReader,
    };
};

export {
    MOBILE_FRAME_STYLE,
    APP_VIEWPORT_STYLE,
    parseDeepLinkFromLocation,
    type AppTab,
    type Mode,
}
