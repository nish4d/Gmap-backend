const chromium = require('@sparticuz/chromium');
const playwright = require('playwright-core');
const cors = require('cors')({ origin: true }); // Allow all origins for the extension

// Helper to run CORS middleware
function runMiddleware(req, res, fn) {
    return new Promise((resolve, reject) => {
        fn(req, res, (result) => {
            if (result instanceof Error) return reject(result);
            return resolve(result);
        });
    });
}

module.exports = async (req, res) => {
    // 1. Run CORS
    await runMiddleware(req, res, cors);

    if (req.method === 'GET') {
        return res.status(200).send('Backend Logic Active 🟢');
    }

    if (req.method !== 'POST') {
        return res.status(405).json({ error: 'Method Not Allowed' });
    }

    const { url } = req.body;
    if (!url || !url.includes('google.com/maps')) {
        return res.status(400).json({ error: 'Invalid Google Maps URL' });
    }

    let browser = null;

    try {
        console.log(`[Vercel] Processing: ${url}`);

        // 2. Launch Browser (Sparticuz + Playwright)
        // NOTE: In local development, you might need a local chromium path or just install full playwright.
        // But this setup is specifically for Vercel/Lambda.
        const executablePath = await chromium.executablePath() || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"; // Fallback for local windows? ideally user installs playwright locally but sparticuz handles lambda.

        // Actually, for local dev with sparticuz, it usually looks for a local install if not on lambda.
        // To be safe, we check if we are on Vercel. 
        const isVercel = process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME;

        browser = await playwright.chromium.launch({
            args: isVercel ? chromium.args : ['--no-sandbox', '--disable-setuid-sandbox'],
            defaultViewport: chromium.defaultViewport,
            executablePath: isVercel ? await chromium.executablePath() : undefined, // Local playwright will find its own if undefined
            headless: isVercel ? chromium.headless : true, // Headless on Vercel
            channel: isVercel ? undefined : 'chrome' // Use local chrome if available
        });

        const userAgents = [
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:109.0) Gecko/20100101 Firefox/121.0',
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Safari/605.1.15',
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36 Edg/121.0.0.0'
        ];
        const randomUA = userAgents[Math.floor(Math.random() * userAgents.length)];
        console.log(`[Vercel] Stealth Mode: Using User-Agent -> ${randomUA}`);

        const context = await browser.newContext({
            userAgent: randomUA,
            viewport: { width: 1920, height: 1080 }
        });

        const page = await context.newPage();

        // 3. optimize: Block Media
        // 3. optimize: Block Media
        // Removed 'css' from block list to ensure proper rendering
        await page.route('**/*.{png,jpg,jpeg,gif,woff,woff2,svg}', route => route.abort());

        // 4. Navigate
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 15000 });

        // 4.b Check for Consent Wall / Title
        const title = await page.title();
        console.log(`[Vercel] Page Title: ${title}`);

        // Try to click "Accept all" or "Reject all" if we are trapped
        try {
            const buttons = await page.$$('button');
            for (const btn of buttons) {
                const text = await btn.innerText();
                if (text.includes('Accept all') || text.includes('Reject all')) {
                    console.log(`[Vercel] Clicking Consent Button: ${text}`);
                    await btn.click();
                    await page.waitForTimeout(2000); // Give it a sec to reload
                    break;
                }
            }
        } catch (e) { }

        // 4.c Wait for Data
        try {
            await page.waitForSelector('h1', { timeout: 5000 });
        } catch (e) {
            console.log("[Vercel] Warning: H1 not found (Access might be blocked or slow)");
        }

        // 5. Extract (Hybrid Strategy)
        const data = await page.evaluate(() => {
            const result = { name: null, phone: null, website: null, address: null };

            // A. JSON-LD Strategy
            try {
                const script = document.querySelector('script[type="application/ld+json"]');
                if (script) {
                    const json = JSON.parse(script.innerText);
                    if (json) {
                        result.name = json.name;
                        result.phone = json.telephone;
                        result.website = json.url || (json.sameAs ? json.sameAs[0] : null);
                        result.address = typeof json.address === 'object' ? json.address.streetAddress : json.address;
                    }
                }
            } catch (e) { }

            // B. DOM Fallback (If JSON-LD missing or incomplete)
            if (!result.name) {
                const h1 = document.querySelector('h1');
                if (h1) result.name = h1.textContent.trim();
            }

            if (!result.phone || !result.website || !result.address) {
                // Look for aria-labels in buttons
                const buttons = Array.from(document.querySelectorAll('button[data-item-id], a[data-item-id]'));
                for (const btn of buttons) {
                    const label = btn.getAttribute('aria-label') || "";

                    if (!result.address && label.startsWith("Address:")) {
                        result.address = label.replace("Address:", "").trim();
                    }
                    if (!result.phone && label.startsWith("Phone:")) {
                        result.phone = label.replace("Phone:", "").trim();
                    }
                    if (!result.website && label.startsWith("Website:")) {
                        // FIX: Prefer HREF if available to get full URL (e.g. facebook.com/pages/...)
                        if (btn.href) {
                            result.website = btn.href;
                        } else {
                            result.website = label.replace("Website:", "").trim();
                        }
                    }
                }

                // Backup link finder
                if (!result.website) {
                    const webLink = document.querySelector('a[data-tooltip="Open website"]');
                    if (webLink) result.website = webLink.href;
                }
            }

            return result;
        });

        console.log(`[Vercel] Extracted from Maps: ${data.name}`);

        // 5.b Clean the extracted website URL
        if (data.website) {
            // Unlock Google Redirects
            if (data.website.includes('google.com/url')) {
                const urlObj = new URL(data.website);
                const realUrl = urlObj.searchParams.get('q');
                if (realUrl) data.website = realUrl;
            }
        }

        console.log(`[Vercel] Extracted from Maps: ${data.name}`);
        console.log(`[Vercel] Website found: ${data.website}`);

        // 6. Enrichment (Double Hop) - Visit Website for Emails/Socials
        // Now we only skip if it is STILL a google map link (not a business site)
        if (data.website && !data.website.includes("maps.google.com") && !data.website.includes("search?")) {
            console.log(`[Vercel] 🟢 Navigating to Domain: ${data.website}`);
            const enriched = await enrichLead(page, data.website);
            data.emails = enriched.emails;
            data.socials = enriched.socials; // Keep raw array for fallback
            // Spread specific platforms
            Object.assign(data, enriched.platforms);

            data.contactUrl = enriched.contactUrl;
            console.log(`[Vercel] 📧 Enriched Result: ${data.emails.length} emails, Socials found: ${Object.keys(enriched.platforms).join(', ')}`);
        } else {
            console.log(`[Vercel] 🔴 Skipping enrichment (No valid external domain)`);
            data.emails = [];
            data.socials = [];
        }

        console.log(`[Vercel] Success: ${data.name}`);
        res.status(200).json({ success: true, data });

    } catch (error) {
        console.error('[Vercel] Error:', error);
        res.status(500).json({ error: error.message });
    } finally {
        if (browser) await browser.close();
    }
}

/**
 * Helper: Visit business website and extract contacts
 */
async function enrichLead(page, url) {
    try {
        // Protocol Fix
        if (!url.startsWith('http')) {
            url = 'http://' + url;
            console.log(`[Vercel] Added protocol, new URL: ${url}`);
        }

        // Fast fail navigation (8s max)
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 8000 });

        // HYDRATION CHECK: Is this a Facebook page masquerading as a website?
        if (url.includes('facebook.com')) {
            try {
                console.log("[Vercel] Main Website is Facebook: triggering hydration scroll...");
                await page.mouse.wheel(0, 1000);
                await page.waitForTimeout(1500);
            } catch (e) { }
        }

        const data = await page.evaluate(() => {
            const emails = new Set();
            const socials = new Set();
            let contactUrl = null;
            const platforms = {}; // Hoisted for usage in classification

            // Define Social Map early specifically for detection
            const socialMap = {
                'facebook.com': 'facebook',
                'instagram.com': 'instagram',
                'linkedin.com': 'linkedin',
                'twitter.com': 'twitter',
                'x.com': 'twitter',
                'youtube.com': 'youtube',
                'yelp.com': 'yelp',
                'pinterest.com': 'pinterest',
                'tiktok.com': 'tiktok',
                'snapchat.com': 'snapchat',
                'whatsapp.com': 'whatsapp',
                'tripadvisor.com': 'tripadvisor',
                'github.com': 'github',
                'reddit.com': 'reddit',
                'tumblr.com': 'tumblr',
                'medium.com': 'medium'
            };

            // 0.0 CLASSIFICATION: Is this "Website" actually a Social Page?
            const currentUrl = window.location.href.toLowerCase();
            for (const [domain, key] of Object.entries(socialMap)) {
                if (currentUrl.includes(domain)) {
                    // It is a social page, auto-classify it
                    platforms[key] = currentUrl;
                }
            }
            const contactLink = Array.from(document.querySelectorAll('a[href]')).find(a =>
                a.href.toLowerCase().includes('contact') ||
                a.innerText.toLowerCase().includes('contact')
            );
            if (contactLink) contactUrl = contactLink.href;

            // 1. Emails from mailto links
            document.querySelectorAll('a[href^="mailto:"]').forEach(a => {
                const email = a.href.replace('mailto:', '').split('?')[0];
                if (email.includes('@')) emails.add(email);
            });

            // 2. Emails from text/source (Aggressive Source Scan with De-obfuscation)
            const fullHtml = document.documentElement.outerHTML;
            const emailsFound = new Set();

            // Pattern 1: Standard & Spaced (user @ domain . com)
            const standardRegex = /([a-zA-Z0-9._-]+\s*@\s*[a-zA-Z0-9._-]+\s*\.\s*[a-zA-Z]{2,})/gi;
            // Pattern 2: Bracket ([at] / [dot])
            const bracketRegex = /([a-zA-Z0-9._-]+\s*\[at\]\s*[a-zA-Z0-9._-]+\s*\[dot\]\s*[a-zA-Z]{2,})/gi;

            const matches = [...(fullHtml.match(standardRegex) || []), ...(fullHtml.match(bracketRegex) || [])];

            matches.forEach(e => {
                // Normalize: Remove spaces, replace [at]
                let clean = e.replace(/\s+/g, '')
                    .replace(/\[at\]/gi, '@')
                    .replace(/\[dot\]/gi, '.');

                // Filter junk (images, files) and ensure TLD is letters only
                if (!clean.match(/\.(png|jpg|jpeg|gif|css|js)$/i) && clean.length < 60 && clean.match(/^[a-zA-Z0-9._-]+@[a-zA-Z0-9._-]+\.[a-zA-Z]{2,}$/)) {
                    emails.add(clean.toLowerCase());
                }
            });

            // 3. Social Media Links
            // platforms initialized above

            document.querySelectorAll('a[href]').forEach(a => {
                const href = a.href;
                // Filter junk: javascript:, mailto:, tel:
                if (!href || href.startsWith('javascript') || href.startsWith('mailto') || href.startsWith('tel')) return;

                for (const [domain, key] of Object.entries(socialMap)) {
                    if (href.includes(domain) && !platforms[key]) {
                        // VALIDATION: Ignore generic root domains (e.g., https://facebook.com/)
                        // and Ignore "Share" links
                        try {
                            const urlObj = new URL(href);
                            if (urlObj.pathname === '/' || urlObj.pathname === '') continue; // Skip root
                            if (href.includes('sharer') || href.includes('share.php') || href.includes('intent/tweet') || href.includes('login') || href.includes('signup')) continue; // Skip actions

                            platforms[key] = href;
                            socials.add(href); // Keep detailed list too
                        } catch (e) { }
                    }
                }
            });

            return {
                emails: Array.from(emails).slice(0, 5), // Limit 5 unique
                socials: Array.from(socials),
                platforms,
                contactUrl
            };
        });

        // 3.5 Contact Page Fallback (Quadruple Hop)
        if (data.emails.length === 0 && data.contactUrl && !data.contactUrl.includes('mailto')) {
            console.log(`[Vercel] No emails on Home. Trying Contact Page: ${data.contactUrl}`);
            try {
                await page.goto(data.contactUrl, { waitUntil: 'domcontentloaded', timeout: 6000 });
                const contactEmails = await page.evaluate(() => {
                    const fullHtml = document.documentElement.outerHTML;
                    const matches = [
                        ...(fullHtml.match(/([a-zA-Z0-9._-]+\s*@\s*[a-zA-Z0-9._-]+\s*\.\s*[a-zA-Z]{2,})/gi) || []),
                        ...(fullHtml.match(/([a-zA-Z0-9._-]+\s*\[at\]\s*[a-zA-Z0-9._-]+\s*\[dot\]\s*[a-zA-Z]{2,})/gi) || [])
                    ];

                    const valid = new Set();
                    matches.forEach(e => {
                        let clean = e.replace(/\s+/g, '').replace(/\[at\]/gi, '@').replace(/\[dot\]/gi, '.');
                        if (!clean.match(/\.(png|jpg|js|css)$/i) && clean.match(/^[a-zA-Z0-9._-]+@[a-zA-Z0-9._-]+\.[a-zA-Z]{2,}$/)) {
                            valid.add(clean.toLowerCase());
                        }
                    });
                    return Array.from(valid);
                });

                if (contactEmails.length > 0) {
                    data.emails = [...new Set([...data.emails, ...contactEmails])].slice(0, 5);
                    console.log(`[Vercel] Found ${contactEmails.length} emails on Contact Page!`);
                }
            } catch (err) {
                console.warn(`[Vercel] Contact Page Fallback failed: ${err.message}`);
            }
        }

        // 4. Social Scraper (Aggressive - Priority Queue)
        // Check finding emails in other platforms if available.
        const priorityList = [
            'facebook', 'instagram', 'linkedin', 'twitter', 'youtube',
            'github', 'tiktok', 'pinterest', 'yelp', 'tumblr',
            'medium', 'reddit', 'tripadvisor', 'snapchat', 'whatsapp'
        ];
        let targetSocialUrl = null;

        for (const key of priorityList) {
            if (data.platforms[key]) {
                targetSocialUrl = data.platforms[key];
                break; // Pick the best one and go
            }
        }

        if (targetSocialUrl) {


            console.log(`[Vercel] Checking Social Hub (${targetSocialUrl}) for more emails...`);
            try {
                await page.goto(targetSocialUrl, { waitUntil: 'domcontentloaded', timeout: 8000 });

                // FACEBOOK HYDRATION: Scroll specifically to trigger the "Intro/Contact" sidebar
                if (targetSocialUrl.includes('facebook.com')) {
                    try {
                        console.log("[Vercel] Facebook: Scrolling to trigger hydration...");
                        await page.mouse.wheel(0, 1000); // Scroll down
                        await page.waitForTimeout(1500); // Wait for sidebar to render
                        await page.mouse.wheel(0, -1000); // Scroll back up (sometimes helps)
                        await page.waitForTimeout(500);
                    } catch (e) { }
                }

                const socialEmails = await page.evaluate(() => {
                    const fullHtml = document.documentElement.outerHTML;
                    const matches = [
                        ...(fullHtml.match(/([a-zA-Z0-9._-]+\s*@\s*[a-zA-Z0-9._-]+\s*\.\s*[a-zA-Z]{2,})/gi) || []),
                        ...(fullHtml.match(/([a-zA-Z0-9._-]+\s*\[at\]\s*[a-zA-Z0-9._-]+\s*\[dot\]\s*[a-zA-Z]{2,})/gi) || [])
                    ];

                    const valid = new Set();
                    matches.forEach(e => {
                        let clean = e.replace(/\s+/g, '').replace(/\[at\]/gi, '@').replace(/\[dot\]/gi, '.');
                        if (!clean.match(/\.(png|jpg|js|css)$/i) && clean.match(/^[a-zA-Z0-9._-]+@[a-zA-Z0-9._-]+\.[a-zA-Z]{2,}$/)) {
                            valid.add(clean.toLowerCase());
                        }
                    });
                    return Array.from(valid);
                });

                if (socialEmails.length > 0) {
                    // Merge and Dedupe
                    data.emails = [...new Set([...data.emails, ...socialEmails])].slice(0, 5);
                    console.log(`[Vercel] Found ${socialEmails.length} EXTRA emails on Social Media!`);
                } else if (targetSocialUrl.includes('facebook.com') && !targetSocialUrl.includes('/about')) {
                    // FACEBOOK DOUBLE TAP: If Main Page failed, try /about
                    console.log("[Vercel] Facebook Main Page yielded 0 emails. Trying /about fallback...");
                    try {
                        const aboutUrl = targetSocialUrl.endsWith('/') ? targetSocialUrl + 'about/' : targetSocialUrl + '/about/';
                        await page.goto(aboutUrl, { waitUntil: 'domcontentloaded', timeout: 6000 });

                        const aboutEmails = await page.evaluate(() => {
                            const fullHtml = document.documentElement.outerHTML;
                            const matches = [
                                ...(fullHtml.match(/([a-zA-Z0-9._-]+\s*@\s*[a-zA-Z0-9._-]+\s*\.\s*[a-zA-Z]{2,})/gi) || []),
                                ...(fullHtml.match(/([a-zA-Z0-9._-]+\s*\[at\]\s*[a-zA-Z0-9._-]+\s*\[dot\]\s*[a-zA-Z]{2,})/gi) || [])
                            ];
                            const valid = new Set();
                            matches.forEach(e => {
                                let clean = e.replace(/\s+/g, '').replace(/\[at\]/gi, '@').replace(/\[dot\]/gi, '.');
                                if (!clean.match(/\.(png|jpg|js|css)$/i) && clean.match(/^[a-zA-Z0-9._-]+@[a-zA-Z0-9._-]+\.[a-zA-Z]{2,}$/)) {
                                    valid.add(clean.toLowerCase());
                                }
                            });
                            return Array.from(valid);
                        });

                        if (aboutEmails.length > 0) {
                            data.emails = [...new Set([...data.emails, ...aboutEmails])].slice(0, 5);
                            console.log(`[Vercel] Found ${aboutEmails.length} emails on Facebook /about page!`);
                        }
                    } catch (err) {
                        console.log(`[Vercel] Facebook /about fallback failed: ${err.message}`);
                    }
                }
            } catch (err) {
                console.warn(`[Vercel] Social Scraping failed: ${err.message}`);
            }
        }

        return data;

    } catch (e) {
        console.warn(`[Vercel] Enrichment failed for ${url}: ${e.message}`);
        return { emails: [], socials: [], platforms: {} };
    }
}
