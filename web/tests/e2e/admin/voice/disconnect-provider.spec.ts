import { test, expect, Page } from "@playwright/test";
import { loginAs } from "@tests/e2e/utils/auth";

const VOICE_URL = "/admin/configuration/voice";
const VOICE_PROVIDERS_API = "**/api/admin/voice/providers";

interface FakeVoiceProvider {
  id: number;
  name: string;
  provider_type: string;
  is_default_stt: boolean;
  is_default_tts: boolean;
  stt_model: string | null;
  tts_model: string | null;
  default_voice: string | null;
  has_api_key: boolean;
  target_uri: string | null;
}

const OPENAI_PROVIDER: FakeVoiceProvider = {
  id: 1,
  name: "OpenAI Voice",
  provider_type: "openai",
  is_default_stt: true,
  is_default_tts: true,
  stt_model: "whisper",
  tts_model: "tts-1",
  default_voice: "alloy",
  has_api_key: true,
  target_uri: null,
};

const ELEVENLABS_PROVIDER: FakeVoiceProvider = {
  id: 2,
  name: "ElevenLabs Voice",
  provider_type: "elevenlabs",
  is_default_stt: false,
  is_default_tts: false,
  stt_model: null,
  tts_model: "elevenlabs-tts",
  default_voice: null,
  has_api_key: true,
  target_uri: null,
};

async function mockVoiceApis(page: Page, providers: FakeVoiceProvider[]) {
  await page.route(VOICE_PROVIDERS_API, async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({ status: 200, json: providers });
    } else {
      await route.continue();
    }
  });
}

test.describe("Voice Provider Disconnect", () => {
  test.beforeEach(async ({ page }) => {
    await page.context().clearCookies();
    await loginAs(page, "admin");
  });

  test("should allow disconnecting an active STT provider and fallback to another", async ({
    page,
  }) => {
    const providers = [{ ...OPENAI_PROVIDER }, { ...ELEVENLABS_PROVIDER }];
    await mockVoiceApis(page, providers);

    await page.goto(VOICE_URL);
    await page.waitForSelector("text=Speech to Text", { timeout: 20000 });

    // Find the Whisper STT card (OpenAI) — it should be selected as default STT
    const whisperCard = page.getByLabel("voice-stt-whisper", { exact: true });
    await whisperCard.waitFor({ state: "visible", timeout: 10000 });

    // Disconnect button should be visible and enabled
    const disconnectButton = whisperCard.getByRole("button", {
      name: "Disconnect Whisper",
    });
    await expect(disconnectButton).toBeVisible();
    await expect(disconnectButton).toBeEnabled();

    let fallbackSTTCalled = false;

    // Mock DELETE for the OpenAI provider
    await page.route(`${VOICE_PROVIDERS_API}/1`, async (route) => {
      if (route.request().method() === "DELETE") {
        await route.fulfill({ status: 200, json: {} });
      } else {
        await route.continue();
      }
    });

    // Mock the fallback activation for ElevenLabs STT
    await page.route(`${VOICE_PROVIDERS_API}/2/activate-stt`, async (route) => {
      if (route.request().method() === "POST") {
        fallbackSTTCalled = true;
        // Update the provider list to reflect the new state
        await page.unroute(VOICE_PROVIDERS_API);
        await page.route(VOICE_PROVIDERS_API, async (route) => {
          if (route.request().method() === "GET") {
            await route.fulfill({
              status: 200,
              json: [
                {
                  ...ELEVENLABS_PROVIDER,
                  is_default_stt: true,
                },
              ],
            });
          } else {
            await route.continue();
          }
        });
        await route.fulfill({ status: 200, json: {} });
      } else {
        await route.continue();
      }
    });

    // Also mock fallback activation for TTS (OpenAI was default for both)
    await page.route(`${VOICE_PROVIDERS_API}/2/activate-tts`, async (route) => {
      if (route.request().method() === "POST") {
        await route.fulfill({ status: 200, json: {} });
      } else {
        await route.continue();
      }
    });

    // Click disconnect
    await disconnectButton.click();

    // Confirm in modal
    const confirmDialog = page.getByRole("dialog");
    await expect(confirmDialog).toBeVisible({ timeout: 5000 });
    await expect(confirmDialog).toContainText("Disconnect Whisper");

    const confirmButton = confirmDialog.getByRole("button", {
      name: "Disconnect",
    });
    await confirmButton.click();

    // Verify the card reverts to disconnected state
    await expect(
      whisperCard.getByRole("button", { name: "Connect" })
    ).toBeVisible({ timeout: 10000 });

    // Verify fallback was called
    expect(fallbackSTTCalled).toBe(true);
  });

  test("should disconnect the only provider leaving no default", async ({
    page,
  }) => {
    // Only one provider configured
    const providers = [{ ...OPENAI_PROVIDER }];
    await mockVoiceApis(page, providers);

    await page.goto(VOICE_URL);
    await page.waitForSelector("text=Speech to Text", { timeout: 20000 });

    const whisperCard = page.getByLabel("voice-stt-whisper", { exact: true });
    await whisperCard.waitFor({ state: "visible", timeout: 10000 });

    const disconnectButton = whisperCard.getByRole("button", {
      name: "Disconnect Whisper",
    });
    await expect(disconnectButton).toBeVisible();
    await expect(disconnectButton).toBeEnabled();

    // Mock DELETE
    await page.route(`${VOICE_PROVIDERS_API}/1`, async (route) => {
      if (route.request().method() === "DELETE") {
        // Update providers list to empty
        await page.unroute(VOICE_PROVIDERS_API);
        await page.route(VOICE_PROVIDERS_API, async (route) => {
          if (route.request().method() === "GET") {
            await route.fulfill({ status: 200, json: [] });
          } else {
            await route.continue();
          }
        });
        await route.fulfill({ status: 200, json: {} });
      } else {
        await route.continue();
      }
    });

    // Click disconnect
    await disconnectButton.click();

    // Confirm in modal
    const confirmDialog = page.getByRole("dialog");
    await expect(confirmDialog).toBeVisible({ timeout: 5000 });
    const confirmButton = confirmDialog.getByRole("button", {
      name: "Disconnect",
    });
    await confirmButton.click();

    // Verify the card reverts to disconnected
    await expect(
      whisperCard.getByRole("button", { name: "Connect" })
    ).toBeVisible({ timeout: 10000 });
  });

  test("should not show disconnect button for unconfigured providers", async ({
    page,
  }) => {
    // Only OpenAI is configured — ElevenLabs is not
    const providers = [{ ...OPENAI_PROVIDER }];
    await mockVoiceApis(page, providers);

    await page.goto(VOICE_URL);
    await page.waitForSelector("text=Speech to Text", { timeout: 20000 });

    // ElevenLabs STT card should not have a disconnect button
    const elevenLabsCard = page.getByLabel("voice-stt-elevenlabs-stt", {
      exact: true,
    });
    await elevenLabsCard.waitFor({ state: "visible", timeout: 10000 });

    const disconnectButton = elevenLabsCard.getByRole("button", {
      name: "Disconnect ElevenAPI",
    });
    await expect(disconnectButton).not.toBeVisible();
  });
});
