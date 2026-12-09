import { redirect } from "next/navigation";

type EventDeepLinkPageProps = {
  params: Promise<{ eventId: string }>;
};

export default async function EventDeepLinkPage({ params }: EventDeepLinkPageProps) {
  const { eventId } = await params;
  const trimmed = eventId?.trim() ?? "";
  if (!trimmed) {
    redirect("/");
  }
  redirect(`/?event_id=${encodeURIComponent(trimmed)}`);
}
