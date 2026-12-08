const express = require('express');
const sqlite3 = require('sqlite3').verbose();
const path = require('path');

const app = express();

// ✅ PORT inatoka env (HF inatoa 7860), default 3040 kwa VPS ya kawaida
const PORT = process.env.PORT || 3040;

// ✅ DB path salama
const dbPath = path.join(__dirname, 'data.db');
const db = new sqlite3.Database(dbPath, (err) => {
    if (err) console.error("Hitilafu ya SQLite DB:", err.message);
    else console.log(`✅ SQLite imeunganishwa: ${dbPath}`);
});

// ==========================================
// 1. TABLE SETUP
// ==========================================
db.serialize(() => {
    db.run(`
        CREATE TABLE IF NOT EXISTS oi_deltas (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            baseline_before REAL NOT NULL,
            oi_current REAL NOT NULL,
            delta REAL NOT NULL,
            timestamp TEXT NOT NULL,
            created_at INTEGER NOT NULL
        )
    `);
    db.run(`CREATE INDEX IF NOT EXISTS idx_created_at ON oi_deltas(created_at)`);
});

// ==========================================
// 2. STATE
// ==========================================
let baselineOI = null;
let baselineTimestamp = null;
let latestSnapshot = null;

// ==========================================
// 3. FETCHERS (ETH)
// ==========================================
async function fetchEthPrice() {
    try {
        const r = await fetch('https://api.binance.com/api/v3/ticker/price?symbol=ETHUSDT');
        const d = await r.json();
        return parseFloat(d.price) || 0;
    } catch (e) {
        console.error('Hitilafu Bei ETH:', e.message);
        return 0;
    }
}

async function fetchBinanceOI() {
    try {
        const r = await fetch('https://fapi.binance.com/fapi/v1/openInterest?symbol=ETHUSDT');
        const d = await r.json();
        return parseFloat(d.openInterest) || 0;
    } catch (e) {
        console.error('Hitilafu Binance OI:', e.message);
        return 0;
    }
}

async function fetchOkxOI() {
    try {
        const r = await fetch('https://www.okx.com/api/v5/public/open-interest?instType=SWAP&instId=ETH-USDT-SWAP');
        const d = await r.json();
        if (d.data && d.data.length > 0) {
            return (parseFloat(d.data[0].oi) || 0) * 0.1;
        }
    } catch (e) {
        console.error('Hitilafu OKX OI:', e.message);
    }
    return 0;
}

async function fetchBybitOI() {
    try {
        const r = await fetch('apiYaBybit');
        const d = await r.json();
        if (d.result && d.result.list && d.result.list.length > 0) {
            return parseFloat(d.result.list[0].openInterest) || 0;
        }
    } catch (e) {
        console.error('Hitilafu Bybit OI:', e.message);
    }
    return 0;
}

async function getTotalOI() {
    const ethPrice = await fetchEthPrice();
    const [binance, okx, bybit] = await Promise.all([
        fetchBinanceOI(),
        fetchOkxOI(),
        fetchBybitOI()
    ]);
    return {
        total: binance + okx + bybit,
        breakdown: { binance, okx, bybit },
        ethPrice
    };
}

// ==========================================
// 4. LOGIC KUU
// ==========================================
function getAligned5MinDate(date = new Date()) {
    const intervalMs = 5 * 60 * 1000;
    return new Date(Math.floor(date.getTime() / intervalMs) * intervalMs);
}

function formatLocalTimestamp(date) {
    const pad = (n) => String(n).padStart(2, '0');
    const year = date.getFullYear();
    const month = pad(date.getMonth() + 1);
    const day = pad(date.getDate());
    const hours = pad(date.getHours());
    const minutes = pad(date.getMinutes());
    const seconds = pad(date.getSeconds());
    const offsetMin = -date.getTimezoneOffset();
    const sign = offsetMin >= 0 ? '+' : '-';
    const absMin = Math.abs(offsetMin);
    const tzHours = pad(Math.floor(absMin / 60));
    const tzMins = pad(absMin % 60);
    return `${year}-${month}-${day}T${hours}:${minutes}:${seconds}${sign}${tzHours}:${tzMins}`;
}

function scheduleAligned5MinDelta() {
    const intervalMs = 5 * 60 * 1000;
    const now = Date.now();
    const nextRun = Math.ceil(now / intervalMs) * intervalMs;
    const delay = nextRun - now;

    setTimeout(async () => {
        await checkDelta();
        scheduleAligned5MinDelta();
    }, delay);
}

async function initializeBaseline() {
    console.log('🔍 Inavuta baseline ya kwanza...');
    const data = await getTotalOI();

    if (data.total <= 0) {
        console.error('❌ OI haipatikani. Jaribu tena baada ya sekunde 30...');
        setTimeout(initializeBaseline, 30000);
        return;
    }

    baselineOI = data.total;
    baselineTimestamp = formatLocalTimestamp(new Date());

    latestSnapshot = {
        baseline: baselineOI,
        oi_current: baselineOI,
        delta: 0,
        eth_price_usd: data.ethPrice,
        breakdown: data.breakdown,
        timestamp: baselineTimestamp,
        note: 'Initial baseline'
    };

    console.log(`✅ Baseline: ${baselineOI.toFixed(4)} ETH @ ${baselineTimestamp}`);
    console.log(`   Breakdown: Binance=${data.breakdown.binance.toFixed(2)}, OKX=${data.breakdown.okx.toFixed(2)}, Bybit=${data.breakdown.bybit.toFixed(2)}`);
    console.log(`⏳ Delta check itaanza baada ya dakika 5...\n`);

    scheduleAligned5MinDelta();
}

async function checkDelta() {
    const alignedNow = getAligned5MinDate(new Date());
    const timestamp = formatLocalTimestamp(alignedNow);
    const createdAt = alignedNow.getTime();
    console.log(`\n⏰ [${timestamp}] Inaangalia delta...`);
    const data = await getTotalOI();

    if (data.total <= 0) {
        console.warn('⚠️ Data haipatikani, ruka mzunguko');
        return;
    }

    const currentOI = data.total;
    const delta = currentOI - baselineOI;

    console.log(`   Baseline: ${baselineOI.toFixed(4)} | Sasa: ${currentOI.toFixed(4)} | Δ: ${delta >= 0 ? '+' : ''}${delta.toFixed(4)}`);

    db.run(
        `INSERT INTO oi_deltas (baseline_before, oi_current, delta, timestamp, created_at)
         VALUES (?, ?, ?, ?, ?)`,
        [baselineOI, currentOI, delta, timestamp, createdAt],
        (err) => {
            if (err) {
                console.error('❌ DB insert:', err.message);
                return;
            }
            console.log(`   💾 Imehifadhiwa kwenye DB`);

            // Cleanup >24h
            const cutoff = Date.now() - (24 * 60 * 60 * 1000);
            db.run(`DELETE FROM oi_deltas WHERE created_at < ?`, [cutoff], (err2) => {
                if (err2) console.error('Cleanup err:', err2.message);
            });
        }
    );

    latestSnapshot = {
        baseline: baselineOI,
        oi_current: currentOI,
        delta,
        eth_price_usd: data.ethPrice,
        breakdown: data.breakdown,
        timestamp,
        note: 'Delta recorded'
    };

    baselineOI = currentOI;
    baselineTimestamp = timestamp;
    console.log(`   🔄 Baseline mpya: ${baselineOI.toFixed(4)} ETH\n`);
}

// ==========================================
// 5. EXPRESS API
// ==========================================
app.get('/', (req, res) => {
    res.json({
        service: 'ETH OI Tracker',
        version: '1.1.0',
        endpoints: ['/oi', '/oi/latest', '/oi/stats', '/oi/live'],
        uptime_seconds: Math.floor(process.uptime())
    });
});

app.get('/oi', (req, res) => {
    db.all(
        `SELECT id, baseline_before, oi_current, delta, timestamp
         FROM oi_deltas ORDER BY created_at DESC`,
        [],
        (err, rows) => {
            if (err) return res.status(500).json({ success: false, error: err.message });
            res.json({
                success: true,
                count: rows.length,
                baseline_current: baselineOI,
                data: rows
            });
        }
    );
});

app.get('/oi/latest', (req, res) => {
    db.get(
        `SELECT id, baseline_before, oi_current, delta, timestamp
         FROM oi_deltas ORDER BY created_at DESC LIMIT 1`,
        [],
        (err, row) => {
            if (err) return res.status(500).json({ success: false, error: err.message });
            res.json({ success: true, baseline_current: baselineOI, data: row || null });
        }
    );
});

app.get('/oi/stats', (req, res) => {
    db.get(
        `SELECT
            COUNT(*) as total_records,
            MIN(created_at) as first_created_at,
            MAX(created_at) as last_created_at,
            SUM(CASE WHEN delta > 0 THEN delta ELSE 0 END) as total_increase,
            SUM(CASE WHEN delta < 0 THEN delta ELSE 0 END) as total_decrease
         FROM oi_deltas`,
        [],
        (err, s) => {
            if (err) return res.status(500).json({ success: false, error: err.message });
            res.json({
                success: true,
                baseline_current: baselineOI,
                stats: {
                    total_records: s.total_records || 0,
                    first_record_at: s.first_created_at ? formatLocalTimestamp(new Date(s.first_created_at)) : null,
                    last_record_at: s.last_created_at ? formatLocalTimestamp(new Date(s.last_created_at)) : null,
                    total_increase_eth: s.total_increase || 0,
                    total_decrease_eth: s.total_decrease || 0,
                    net_change_eth: (s.total_increase || 0) + (s.total_decrease || 0)
                }
            });
        }
    );
});

app.get('/oi/live', (req, res) => {
    if (!latestSnapshot) {
        return res.status(503).json({ success: false, message: 'Bado inavuta data...' });
    }
    res.json({ success: true, data: latestSnapshot });
});

// ✅ 0.0.0.0 ni muhimu kwa HF Spaces
app.listen(PORT, '0.0.0.0', () => {
    console.log(`🌐 API: http://0.0.0.0:${PORT}`);
    console.log(`   → /oi, /oi/latest, /oi/stats, /oi/live\n`);
});

// ==========================================
// 6. KICKOFF
// ==========================================
console.log('🚀 ETH OI Tracker imeanza...');
console.log(`📊 DB: ${dbPath}`);
console.log(`🔌 Port: ${PORT}\n`);

initializeBaseline();

process.on('SIGINT', () => {
    console.log('\n👋 Inafunga...');
    db.close(() => process.exit(0));
});