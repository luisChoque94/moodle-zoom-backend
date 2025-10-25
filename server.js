require('dotenv').config();
const express = require('express');
const puppeteer = require('puppeteer');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const bodyParser = require('body-parser');

const app = express();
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

const limiter = rateLimit({
  windowMs: 60 * 1000,
  max: 10,
  message: 'Too many requests, slow down.'
});
app.use('/getZoomLink', limiter);

// Función que inicia sesión y obtiene la URL de Zoom
async function fetchZoomUrl({ username, password, meetingId, headless = !DEBUG }) {
  if (!username || !password || !meetingId) throw new Error('Falta username/password/meetingId');

  const browser = await puppeteer.launch({ headless, args:['--no-sandbox','--disable-setuid-sandbox'] });

  try {
    const page = await browser.newPage();
    await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119 Safari/537.36');
    await page.setDefaultNavigationTimeout(30000);

    await page.goto(`${MOODLE_BASE}/login/index.php`, { waitUntil: 'domcontentloaded' });
    await page.type('input[name="username"]', username, { delay: 40 });
    await page.type('input[name="password"]', password, { delay: 40 });

    await Promise.all([
      page.click('button[type="submit"], input[type="submit"]'),
      page.waitForNavigation({ waitUntil: 'networkidle2', timeout: 30000 }).catch(() => null)
    ]);

    // Verificar login fallido
    const loginFailed = await page.evaluate(() => !!document.querySelector('.loginerrors, .error, .alert-danger'));
    if (loginFailed) throw new Error('Login failed');

    await page.goto(LOADMEETING(meetingId), { waitUntil: 'networkidle2', timeout: 30000 }).catch(() => null);

    // Intentar obtener URL final
    let current = page.url();
    if (current && /zoom\.(us|com)/i.test(current)) {
      await browser.close();
      return current;
    }

    const joinHref = await page.evaluate(() => {
      const anchors = Array.from(document.querySelectorAll('a'));
      for (const a of anchors) if (/zoom\.(us|com)/i.test(a.href)) return a.href;
      return null;
    });
    await browser.close();
    return joinHref || null;

  } catch (err) {
    try { await browser.close(); } catch {}
    return null;
  }
}

// Endpoint POST
app.post('/getZoomLink', async (req, res) => {
  const { username, password, meetingId } = req.body;
  if (!username || !password || !meetingId) return res.sendStatus(400);

  const link = await fetchZoomUrl({ username, password, meetingId });
  if (!link) return res.sendStatus(404);

  res.send(link); // <- devuelve solo la URL como texto plano
});

app.get('/', (req, res) => res.send('Moodle->Zoom proxy running'));
app.listen(PORT, () => console.log(`Server listening on port ${PORT}`));
