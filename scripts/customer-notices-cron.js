const endpoint =
  process.env.CRON_ENDPOINT_URL ||
  "https://adminpanelmanage.safipay.net/api/cron/customer-email";
const secret = process.env.CRON_SECRET;

if (!secret) {
  console.error("CRON_SECRET is not configured in the Hostinger environment.");
  process.exit(1);
}

async function main() {
  try {
    const response = await fetch(endpoint, {
      method: "GET",
      headers: { authorization: `Bearer ${secret}` },
      cache: "no-store",
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      console.error(`Customer notice worker returned HTTP ${response.status}.`);
      process.exitCode = 1;
    } else {
      console.log(
        `Customer notices processed: email=${result.emailSent ?? 0}, push=${result.pushSent ?? 0}.`,
      );
    }
  } catch (error) {
    console.error(
      "Customer notice worker request failed:",
      error instanceof Error ? error.message : "unknown error",
    );
    process.exitCode = 1;
  }
}

main();
