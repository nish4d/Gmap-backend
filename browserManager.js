const { chromium } = require('playwright');
const path = require('path');

class BrowserManager {
    constructor() {
        this.browserContext = null;
        this.isInitializing = false;
    }

    async init() {
        if (this.browserContext) return;
        if (this.isInitializing) {
            // Wait for initialization if currently happening
            while (this.isInitializing) {
                await new Promise(r => setTimeout(r, 100));
            }
            return;
        }

        this.isInitializing = true;
        try {
            console.log('[BrowserManager] Launching persistent browser context...');

            // Use a specific user data dir to keep cookies/session alive
            const userDataDir = path.join(__dirname, 'user_data');

            this.browserContext = await chromium.launchPersistentContext(userDataDir, {
                headless: false, // User requested REAL browser behavior
                viewport: { width: 1280, height: 800 },
                userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
                // Arguments to mimic real user
                args: [
                    '--disable-blink-features=AutomationControlled',
                    '--start-maximized',
                    '--no-sandbox'
                ]
            });

            console.log('[BrowserManager] Browser launched successfully.');
        } catch (error) {
            console.error('[BrowserManager] Failed to launch browser:', error);
            throw error;
        } finally {
            this.isInitializing = false;
        }
    }

    async getPage() {
        if (!this.browserContext) {
            await this.init();
        }

        // Create a new page (tab)
        const page = await this.browserContext.newPage();

        // Add rudimentary stealth scripts
        await page.addInitScript(() => {
            Object.defineProperty(navigator, 'webdriver', {
                get: () => undefined,
            });
        });

        return page;
    }

    async close() {
        if (this.browserContext) {
            console.log('[BrowserManager] Closing browser...');
            await this.browserContext.close();
            this.browserContext = null;
        }
    }
}

// Export as Singleton
module.exports = new BrowserManager();
