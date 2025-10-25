require('dotenv').config();
const express = require('express');
const puppeteer = require('puppeteer');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const bodyParser = require('body-parser');
// const fs = require('fs'); // Ya no es necesario

const app = express();
// CUANDO SE EJECUTA EN CLOUD RUN, confiamos en el proxy de Google.
app.set('trust proxy', true);

const PORT = process.env.PORT || 3000;
const DEBUG = process.env.DEBUG === 'true';
const MOODLE_BASE = process.env.MOODLE_BASE;

if (!MOODLE_BASE) {
    console.error("ERROR: MOODLE_BASE no definido en .env");
    process.exit(1);
}

const LOADMEETING = id => `${MOODLE_BASE}/mod/zoom/loadmeeting.php?id=${id}`;

app.use(helmet());
app.use(bodyParser.json({ limit: '10kb' }));

// Configuración de Rate Limiter (AJUSTE CLAVE AQUÍ)
const limiter = rateLimit({
    windowMs: 60 * 1000,
    max: 10,
    message: { error: 'Too many requests, slow down.' },
    // AÑADIDO: Desactiva la validación de 'trust proxy' del rate limiter, 
    // ya que sabemos que es correcto en Cloud Run.
    validate: { trustProxy: false } 
});
app.use('/getZoomLink', limiter);

/**
 * Intenta iniciar sesión en Moodle y obtener la URL final de Zoom.
 * @returns {Promise<{success: true, url: string} | {success: false, reason: string}>}
 */
async function fetchZoomUrl({ username, password, meetingId, headless = !DEBUG }) {
    if (!username || !password || !meetingId) {
        return { success: false, reason: 'MISSING_CREDENTIALS' };
    }

    const launchOptions = { 
        headless, 
        args: [
            '--no-sandbox', 
            '--disable-setuid-sandbox',
            // Agregamos flags de rendimiento comunes en contenedores
            '--disable-gpu', 
            '--single-process'
        ] 
    };

    let browser;
    try {
        browser = await puppeteer.launch(launchOptions);
    } catch (launchErr) {
        console.error('Puppeteer launch failed. Launch options:', {
            headless: launchOptions.headless,
            args: launchOptions.args 
        });
        console.error(launchErr.message || launchErr);
        return { success: false, reason: 'PUPPETEER_LAUNCH_FAILED' };
    }

    try {
        const page = await browser.newPage();
        await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119 Safari/537.36');
        await page.setDefaultNavigationTimeout(30000); // 30 seconds

        // 1. Navegar a la página de login
        await page.goto(`${MOODLE_BASE}/login/index.php`, { waitUntil: 'domcontentloaded' });
        await page.type('input[name="username"]', username, { delay: 40 });
        await page.type('input[name="password"]', password, { delay: 40 });

        // 2. Intentar loguear
        await Promise.all([
            page.click('button[type="submit"], input[type="submit"]'),
            page.waitForNavigation({ waitUntil: 'networkidle2', timeout: 30000 }).catch(() => null)
        ]);

        // 3. Verificar login fallido
        const loginFailed = await page.evaluate(() => !!document.querySelector('.loginerrors, .error, .alert-danger'));
        if (loginFailed) {
            await browser.close();
            return { success: false, reason: 'LOGIN_FAILED' };
        }

        // 4. Navegar a la página de la reunión
        await page.goto(LOADMEETING(meetingId), { waitUntil: 'networkidle2', timeout: 30000 }).catch(() => null);

        // 5. Intentar obtener URL final
        let current = page.url();
        if (current && /zoom\.(us|com)/i.test(current)) {
            await browser.close();
            return { success: true, url: current };
        }

        const joinHref = await page.evaluate(() => {
            const anchors = Array.from(document.querySelectorAll('a'));
            for (const a of anchors) if (/zoom\.(us|com)/i.i.test(a.href)) return a.href;
            return null;
        });

        await browser.close();

        if (joinHref) {
            return { success: true, url: joinHref };
        } else {
            return { success: false, reason: 'MEETING_LINK_NOT_FOUND' };
        }

    } catch (err) {
        try { await browser.close(); } catch {}

        if (err.message.includes('Timeout')) {
            return { success: false, reason: 'NAVIGATION_TIMEOUT' };
        }
        console.error('Unhandled Puppeteer Error:', err.message);
        return { success: false, reason: 'UNHANDLED_ERROR' };
    }
}

app.post('/getZoomLink', async (req, res) => {
    const { username, password, meetingId } = req.body;

    if (!username || !password || !meetingId) {
        return res.status(400).send({ error: 'Missing required fields: username, password, or meetingId.' });
    }

    const result = await fetchZoomUrl({ username, password, meetingId });

    if (result.success) {
        res.status(200).send(result.url);
    } else {
        let statusCode;
        let errorMessage;

        switch (result.reason) {
            case 'LOGIN_FAILED':
                statusCode = 401;
                errorMessage = 'Authentication failed (incorrect username or password).';
                break;
            case 'MEETING_LINK_NOT_FOUND':
                statusCode = 404;
                errorMessage = 'Login successful, but the Zoom meeting link was not found on the Moodle page. It may be unavailable or expired.';
                break;
            case 'NAVIGATION_TIMEOUT':
                statusCode = 504;
                errorMessage = 'Navigation to Moodle timed out.';
                break;
            case 'PUPPETEER_LAUNCH_FAILED':
            case 'UNHANDLED_ERROR':
            default:
                statusCode = 500;
                errorMessage = 'An internal server error occurred while processing the request.';
                console.error(`Internal Puppeteer Error: ${result.reason}`);
                break;
        }

        res.status(statusCode).send({ error: errorMessage });
    }
});

app.get('/', (req, res) => res.send('Moodle->Zoom proxy running'));

app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on port ${PORT}`);
});
