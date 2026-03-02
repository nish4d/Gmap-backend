const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function extractPlaceDetails(page, url) {
    try {
        console.log(`[Scraper] Navigating to: ${url}`);

        // 1. Navigation
        // User Rules: "Wait until page is fully loaded and stable"
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });

        // Wait for the main header (Business Name) to confirm we are on a Place page
        // Google Maps place name is usually an H1
        try {
            await page.waitForSelector('h1', { timeout: 15000 });
        } catch (e) {
            console.warn('[Scraper] H1 not found. Might be a search list or captcha.', e);
            throw new Error('Invalid Page Type: Could not find business name');
        }

        // simulate human idle
        await sleep(2000 + Math.random() * 2000);

        // 2. Extraction
        const data = await page.evaluate(() => {
            const result = {
                name: null,
                address: null,
                phone: null,
                website: null,
                reviews: null,
                rating: null
            };

            // Name
            const h1 = document.querySelector('h1');
            if (h1) result.name = h1.textContent.trim();

            // Address, Phone, Website follow specific patterns in Aria Labels or Icons
            // We search buttons/links with specific attributes

            const buttons = Array.from(document.querySelectorAll('button[data-item-id], a[data-item-id]'));

            for (const btn of buttons) {
                const text = btn.textContent ? btn.textContent.trim() : "";
                const ariaLabel = btn.getAttribute('aria-label') || "";
                const icon = btn.querySelector('img');
                const src = icon ? icon.src : "";

                // Address: "Address: 123 Main St"
                if (ariaLabel.startsWith("Address:") || (text.match(/\d+.*,.*[A-Z]{2}/) && !result.address)) {
                    // Clean formatting
                    result.address = ariaLabel.replace("Address:", "").trim() || text;
                }

                // Phone: "Phone: +1 555-555-5555"
                // Often looks like +1 ... or (555) ...
                if (ariaLabel.startsWith("Phone:") || (text.match(/[\+\(]?\d.*\d$/) && text.length > 8 && text.length < 20)) {
                    result.phone = ariaLabel.replace("Phone:", "").trim() || text;
                }

                // Website: "Website: example.com"
                if (ariaLabel.startsWith("Website:") || (btn.tagName === 'A' && !btn.href.includes('google') && !btn.href.includes('javascript'))) {
                    result.website = ariaLabel.replace("Website:", "").trim() || btn.href;
                }
            }

            // Backup Website finding via generic link if specific button missing
            if (!result.website) {
                const webLink = document.querySelector('a[data-tooltip="Open website"]');
                if (webLink) result.website = webLink.href;
            }

            return result;
        });

        console.log(`[Scraper] Extracted: ${data.name}`);
        return data;

    } catch (error) {
        console.error(`[Scraper] Error extracting ${url}:`, error);
        return { error: error.message };
    }
}

module.exports = { extractPlaceDetails };
