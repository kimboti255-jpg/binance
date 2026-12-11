// server.js
const axios = require('axios');
const http = require('http');
const WebSocket = require('ws');

// 1. Unda seva ya HTTP (inahitajika kwa WebSocket)
const server = http.createServer((req, res) => {
    // Kwa kuwa umeondoa mahitaji ya ukurasa wa HTTP, root path inarudisha maandishi tu
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('WebSocket server is running. Connect via ws://.\n');
});

// 2. Unganisha WebSocket kwenye seva ya HTTP
const wss = new WebSocket.Server({ server });

// Hifadhi JSON ya mwisho ili kutuma tu wakati wa mabadiliko
let lastJsonString = null;

// Tuma ujumbe kwa wateja wote
function broadcast(data) {
    const jsonStr = JSON.stringify(data);
    // Hifadhi kila mara data mpya ipatikanao (hata kama hakuna wateja)
    lastJsonString = jsonStr;

    // Tuma tu kama kuna wateja waliounganishwa
    wss.clients.forEach((client) => {
        if (client.readyState === WebSocket.OPEN) {
            client.send(jsonStr);
        }
    });
}

// 3. Mteja anapounganisha, tuma mara moja data ya mwisho (kama ipo)
wss.on('connection', (ws) => {
    if (lastJsonString) {
        ws.send(lastJsonString);
    }
});

// 4. Mantiki ya msingi: vuta data kutoka MEXC, hesabu Bollinger Bands
async function fetchAndBroadcast() {
    try {
        const mexcUrl = "https://api.mexc.com/api/v1/contract/kline/ETH_USDT?interval=Min5&limit=90";
        const response = await axios.get(mexcUrl);
        
        let rawData = response.data;
        if (Array.isArray(rawData) && rawData[0]) {
            rawData = rawData[0];
        }

        if (!rawData.data || !rawData.data.time) {
            throw new Error("Muundo wa data ya MEXC si sahihi");
        }

        const d = rawData.data;
        const candles = [];
        for (let i = 0; i < d.time.length; i++) {
            let t = d.time[i];
            if (t < 1000000000000) t *= 1000;
            candles.push({
                time: t,
                open: parseFloat(d.realOpen ? d.realOpen[i] : d.open[i]),
                high: parseFloat(d.realHigh ? d.realHigh[i] : d.high[i]),
                low: parseFloat(d.realLow ? d.realLow[i] : d.low[i]),
                close: parseFloat(d.realClose ? d.realClose[i] : d.close[i]),
            });
        }

        if (candles.length < 20) {
            console.log("Haitoshi candles, hakuna mahesabu");
            return;
        }

        // Hesabu Bollinger Bands (period 20, stdDev 2)
        const closes = candles.map(c => c.close);
        const period = 20;
        const recent = closes.slice(-period);
        const sma = recent.reduce((a, b) => a + b, 0) / period;
        const variance = recent.reduce((a, b) => a + Math.pow(b - sma, 2), 0) / period;
        const stdDev = Math.sqrt(variance);

        const upper = sma + 2 * stdDev;
        const lower = sma - 2 * stdDev;
        const price = closes[closes.length - 1]; // Bei ya kufunga ya candle ya mwisho iliyokamilika

        let status;
        if (price > upper) {
            status = "bei imevuka UPPER";
        } else if (price < lower) {
            status = "bei imevuka LOWER";
        } else {
            status = "bei iko ndani ya bands";
        }

        const jsonData = {
            status,
            price: parseFloat(price.toFixed(2)),
            upper: parseFloat(upper.toFixed(2)),
            middle: parseFloat(sma.toFixed(2)),
            lower: parseFloat(lower.toFixed(2)),
            timestamp: candles[candles.length - 1].time,
        };

        // Tuma kwa wateja wote waliounganishwa
        broadcast(jsonData);

    } catch (err) {
        console.error(`[${new Date().toISOString()}] Hitilafu ya fetch:`, err.message);
    }
}

// 5. Anzisha kazi ya muda: endesha mara moja, kisha kila sekunde
fetchAndBroadcast(); // Endesha mara moja ili kupata data haraka
setInterval(fetchAndBroadcast, 1000); // Kisha kila sekunde

// 6. Anzisha seva
const PORT = process.env.PORT || 7860;
server.listen(PORT, () => {
    console.log(`Seva ya WebSocket imeanza, bandari: ${PORT}`);
    console.log(`Anwani ya mteja: ws://localhost:${PORT}`);
});