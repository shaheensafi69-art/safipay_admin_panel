import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getMessaging } from "firebase-admin/messaging";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

export function getFirebaseMessaging() {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!raw) throw new Error("FIREBASE_SERVICE_ACCOUNT_JSON is not configured");
  const source = raw.trim().startsWith("{")
    ? raw
    : Buffer.from(raw, "base64").toString("utf8");
  const serviceAccount = JSON.parse(source) as {
    project_id: string;
    client_email: string;
    private_key: string;
  };
  if (serviceAccount.project_id !== "safipay-38d9b") {
    throw new Error("Firebase service account belongs to a different project");
  }
  if (!serviceAccount.client_email || !serviceAccount.private_key) {
    throw new Error("Firebase service account JSON is incomplete");
  }
  const privateKey = serviceAccount.private_key.replace(/\\n/g, "\n");
  const app =
    getApps().find((item) => item.name === "safipay-push") ||
    initializeApp(
      {
        credential: cert({
          projectId: serviceAccount.project_id,
          clientEmail: serviceAccount.client_email,
          privateKey,
        }),
      },
      "safipay-push",
    );
  return getMessaging(app);
}

/**
 * Immediately dispatches an FCM push notification to all registered devices
 * of `userId` and prunes invalid/expired tokens. Non-blocking on errors.
 */
export async function sendPushToUser(params: {
  userId: string;
  title: string;
  body: string;
  route?: string;
  type?: string;
  data?: Record<string, string>;
}): Promise<{ sent: number; failed: number }> {
  const { userId, title, body, route = "/notifications", type = "ACCOUNT", data = {} } = params;
  try {
    const db = getSupabaseAdmin();
    const { data: devices, error } = await db
      .from("user_push_devices")
      .select("installation_id")
      .eq("user_id", userId);
    if (error || !devices?.length) {
      return { sent: 0, failed: 0 };
    }
    const tokens = devices
      .map((d: { installation_id: string }) => d.installation_id)
      .filter(Boolean);
    if (!tokens.length) return { sent: 0, failed: 0 };

    const result = await getFirebaseMessaging().sendEachForMulticast({
      tokens,
      notification: { title, body },
      data: {
        ...data,
        type,
        route,
        title,
        body,
      },
      android: {
        priority: "high",
        notification: {
          channelId: "safipay_activity",
          sound: "default",
        },
      },
      apns: {
        headers: { "apns-priority": "10" },
        payload: { aps: { sound: "default" } },
      },
      webpush: {
        notification: {
          title,
          body,
          icon: "https://web.safipay.net/icons/Icon-192.png",
        },
        fcmOptions: { link: `https://web.safipay.net/#${route}` },
      },
    });

    const invalidTokens = result.responses.flatMap((response, index) =>
      !response.success &&
      [
        "messaging/registration-token-not-registered",
        "messaging/invalid-registration-token",
      ].includes(response.error?.code || "")
        ? [tokens[index]]
        : [],
    );
    if (invalidTokens.length) {
      await db
        .from("user_push_devices")
        .delete()
        .in("installation_id", invalidTokens);
    }

    return { sent: result.successCount, failed: result.failureCount };
  } catch (err) {
    console.error(
      "sendPushToUser error:",
      err instanceof Error ? err.message : String(err),
    );
    return { sent: 0, failed: 1 };
  }
}
