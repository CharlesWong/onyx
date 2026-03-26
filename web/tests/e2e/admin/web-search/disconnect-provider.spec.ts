import { test, expect, Page } from "@playwright/test";
import { loginAs } from "@tests/e2e/utils/auth";

const WEB_SEARCH_URL = "/admin/configuration/web-search";
const SEARCH_PROVIDERS_API = "**/api/admin/web-search/search-providers";
const CONTENT_PROVIDERS_API = "**/api/admin/web-search/content-providers";

interface FakeSearchProvider {
  id: number;
  name: string;
  provider_type: string;
  is_active: boolean;
  config: Record<string, string> | null;
  has_api_key: boolean;
}

interface FakeContentProvider {
  id: number;
  name: string;
  provider_type: string;
  is_active: boolean;
  config: Record<string, string> | null;
  has_api_key: boolean;
}

const EXA_SEARCH: FakeSearchProvider = {
  id: 1,
  name: "Exa",
  provider_type: "exa",
  is_active: true,
  config: null,
  has_api_key: true,
};

const BRAVE_SEARCH: FakeSearchProvider = {
  id: 2,
  name: "Brave",
  provider_type: "brave",
  is_active: false,
  config: null,
  has_api_key: true,
};

const FIRECRAWL_CONTENT: FakeContentProvider = {
  id: 10,
  name: "Firecrawl",
  provider_type: "firecrawl",
  is_active: true,
  config: { base_url: "https://api.firecrawl.dev/v2/scrape" },
  has_api_key: true,
};

async function mockWebSearchApis(
  page: Page,
  searchProviders: FakeSearchProvider[],
  contentProviders: FakeContentProvider[]
) {
  await page.route(SEARCH_PROVIDERS_API, async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({ status: 200, json: searchProviders });
    } else {
      await route.continue();
    }
  });

  await page.route(CONTENT_PROVIDERS_API, async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({ status: 200, json: contentProviders });
    } else {
      await route.continue();
    }
  });
}

// Helper to find a provider card by its label text within a section
function findProviderCard(page: Page, providerLabel: string) {
  return page
    .locator("div.rounded-16")
    .filter({ hasText: providerLabel })
    .first();
}

test.describe("Web Search Provider Disconnect", () => {
  test.beforeEach(async ({ page }) => {
    await page.context().clearCookies();
    await loginAs(page, "admin");
  });

  test.describe("Search Providers", () => {
    test("should disconnect active search provider and fallback to another configured provider", async ({
      page,
    }) => {
      const searchProviders = [{ ...EXA_SEARCH }, { ...BRAVE_SEARCH }];
      await mockWebSearchApis(page, searchProviders, []);

      await page.goto(WEB_SEARCH_URL);
      await page.waitForSelector("text=Search Engine", { timeout: 20000 });

      const exaCard = findProviderCard(page, "Exa");
      await exaCard.waitFor({ state: "visible", timeout: 10000 });

      // Disconnect button should be visible and enabled even though Exa is the active provider
      const disconnectButton = exaCard.getByRole("button", {
        name: /Disconnect/,
      });
      await expect(disconnectButton).toBeVisible();
      await expect(disconnectButton).toBeEnabled();

      let fallbackActivateCalled = false;

      // Mock DELETE for Exa search provider
      await page.route(`${SEARCH_PROVIDERS_API}/1`, async (route) => {
        if (route.request().method() === "DELETE") {
          await route.fulfill({ status: 200, json: {} });
        } else {
          await route.continue();
        }
      });

      // Mock the fallback activation for Brave
      await page.route(`${SEARCH_PROVIDERS_API}/2/activate`, async (route) => {
        if (route.request().method() === "POST") {
          fallbackActivateCalled = true;
          await route.fulfill({ status: 200, json: {} });
        } else {
          await route.continue();
        }
      });

      // After disconnect + fallback, update the search providers GET mock
      // (SWR will refetch after mutations)
      const postDisconnectSearchProviders = [
        { ...BRAVE_SEARCH, is_active: true },
      ];

      // We need to update the GET mock after the disconnect flow completes.
      // The page will call mutateSearchProviders() which triggers SWR revalidation.
      // Set up a counter to know when to switch to post-disconnect data.
      let deleteCompleted = false;

      await page.route(SEARCH_PROVIDERS_API, async (route) => {
        if (route.request().method() === "GET") {
          await route.fulfill({
            status: 200,
            json: deleteCompleted
              ? postDisconnectSearchProviders
              : searchProviders,
          });
        } else {
          await route.continue();
        }
      });

      // Wrap the DELETE route to set the flag
      await page.unroute(`${SEARCH_PROVIDERS_API}/1`);
      await page.route(`${SEARCH_PROVIDERS_API}/1`, async (route) => {
        if (route.request().method() === "DELETE") {
          deleteCompleted = true;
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
      await expect(confirmDialog).toContainText("Disconnect");

      const confirmButton = confirmDialog.getByRole("button", {
        name: "Disconnect",
      });
      await confirmButton.click();

      // Wait for the dialog to close (disconnect flow completed)
      await expect(confirmDialog).not.toBeVisible({ timeout: 10000 });

      // Verify the fallback activate endpoint was called
      expect(fallbackActivateCalled).toBe(true);
    });

    test("should disconnect active search provider with no fallback when it's the only one", async ({
      page,
    }) => {
      const searchProviders = [{ ...EXA_SEARCH }];
      await mockWebSearchApis(page, searchProviders, []);

      await page.goto(WEB_SEARCH_URL);
      await page.waitForSelector("text=Search Engine", { timeout: 20000 });

      const exaCard = findProviderCard(page, "Exa");
      await exaCard.waitFor({ state: "visible", timeout: 10000 });

      const disconnectButton = exaCard.getByRole("button", {
        name: /Disconnect/,
      });
      await expect(disconnectButton).toBeVisible();
      await expect(disconnectButton).toBeEnabled();

      // Mock DELETE
      await page.route(`${SEARCH_PROVIDERS_API}/1`, async (route) => {
        if (route.request().method() === "DELETE") {
          // Update GET mock to return empty
          await page.unroute(SEARCH_PROVIDERS_API);
          await page.route(SEARCH_PROVIDERS_API, async (route) => {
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

      // Wait for dialog to close
      await expect(confirmDialog).not.toBeVisible({ timeout: 10000 });

      // Verify the Exa card shows Connect (disconnected state)
      await expect(
        exaCard.getByRole("button", { name: "Connect" })
      ).toBeVisible({
        timeout: 10000,
      });
    });
  });

  test.describe("Content Providers", () => {
    test("should disconnect active content provider and fallback to Onyx Web Crawler", async ({
      page,
    }) => {
      const contentProviders = [{ ...FIRECRAWL_CONTENT }];
      await mockWebSearchApis(page, [], contentProviders);

      await page.goto(WEB_SEARCH_URL);
      await page.waitForSelector("text=Web Crawler", { timeout: 20000 });

      const firecrawlCard = findProviderCard(page, "Firecrawl");
      await firecrawlCard.waitFor({ state: "visible", timeout: 10000 });

      // Disconnect button should be visible and enabled
      const disconnectButton = firecrawlCard.getByRole("button", {
        name: /Disconnect/,
      });
      await expect(disconnectButton).toBeVisible();
      await expect(disconnectButton).toBeEnabled();

      let resetDefaultCalled = false;

      // Mock DELETE for Firecrawl content provider
      await page.route(`${CONTENT_PROVIDERS_API}/10`, async (route) => {
        if (route.request().method() === "DELETE") {
          // After delete, update GET mock
          await page.unroute(CONTENT_PROVIDERS_API);
          await page.route(CONTENT_PROVIDERS_API, async (route) => {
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

      // Mock the reset-default endpoint (fallback to Onyx Web Crawler)
      await page.route(
        "**/api/admin/web-search/content-providers/reset-default",
        async (route) => {
          if (route.request().method() === "POST") {
            resetDefaultCalled = true;
            await route.fulfill({ status: 200, json: {} });
          } else {
            await route.continue();
          }
        }
      );

      // Click disconnect
      await disconnectButton.click();

      // Confirm in modal
      const confirmDialog = page.getByRole("dialog");
      await expect(confirmDialog).toBeVisible({ timeout: 5000 });
      const confirmButton = confirmDialog.getByRole("button", {
        name: "Disconnect",
      });
      await confirmButton.click();

      // Wait for dialog to close
      await expect(confirmDialog).not.toBeVisible({ timeout: 10000 });

      // Verify the reset-default endpoint was called (fallback to Onyx Web Crawler)
      expect(resetDefaultCalled).toBe(true);
    });
  });

  test("should not show disconnect button for unconfigured search providers", async ({
    page,
  }) => {
    // Only Exa is configured — Brave is not
    await mockWebSearchApis(page, [{ ...EXA_SEARCH }], []);

    await page.goto(WEB_SEARCH_URL);
    await page.waitForSelector("text=Search Engine", { timeout: 20000 });

    // Brave is not configured — should show Connect, not Disconnect
    const braveCard = findProviderCard(page, "Brave");
    await braveCard.waitFor({ state: "visible", timeout: 10000 });

    const disconnectButton = braveCard.getByRole("button", {
      name: /Disconnect/,
    });
    await expect(disconnectButton).not.toBeVisible();
  });
});
