import { NextResponse } from "next/server";
import { authCheck } from "@/app/api/auth_utils";
import { canUseDevAccountSwitcher } from "@/app/lib/devAccounts";
import { prisma } from "@/app/lib/prisma";
import { getSignedMainBucketImageUrl } from "@/app/api/server_file_storage_utils";
import { parseThemeInfo } from "@/app/lib/theme";
import { AuthCheckResponse } from "@/app/types/interfaces";

export async function POST(request: Request) {
  const authResult = authCheck(request);

  if (authResult.error) {
    console.error("auth_check_failed", authResult.error);
    return NextResponse.json({ error: authResult.error }, { status: 401 });
  }

  const user = await prisma.users.findFirst({
    where: {
      id: authResult.user_id,
    },
    select: {
      id: true,
      profile_image_id: true,
      theme_info: true,
      primary_user_id: true,
      show_workouts_tab: true,
    },
  });

  let profileImageUrl: string | null = null;
  if (user?.profile_image_id) {
    try {
      profileImageUrl = await getSignedMainBucketImageUrl({
        userId: authResult.user_id,
        imageId: user.profile_image_id,
      });
    } catch (error) {
      console.error("auth_check_profile_image_sign_failed", authResult.user_id, error);
    }
  }

  const primaryUserId = user?.primary_user_id ?? null;
  const payload: AuthCheckResponse = {
    ...authResult,
    profile_image_id: user?.profile_image_id ?? null,
    profile_image_url: profileImageUrl,
    theme_info: parseThemeInfo(user?.theme_info),
    primary_user_id: primaryUserId,
    can_use_dev_account_switcher: canUseDevAccountSwitcher({
      id: authResult.user_id,
      primary_user_id: primaryUserId,
    }),
    show_workouts_tab: user?.show_workouts_tab === true,
  };

  return NextResponse.json(payload, { status: 200 });
}
