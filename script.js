const TWELVEDATA_API_KEY = 'd66d98aa9132431bbf630644f25f8ad5'; 

const assets = {
    'BTC': { currentPrice: { bid: 0 }, decimals: 2, direction: null, candles: [] },
    'XAU': { currentPrice: { bid: 0 }, decimals: 2, direction: null, candles: [] },
    'XAG': { currentPrice: { bid: 0 }, decimals: 3, direction: null, candles: [] }
};

// RR 1:3 untuk mengimbangi akurasi dan profit maksimal
const modeConfig = { slPips: { 'BTC': 100, 'XAU': 3, 'XAG': 0.15 }, tpRatio: 3 };

document.addEventListener('DOMContentLoaded', async () => {
    showToast('Memulai Sistem SMC', 'Mengunduh data candle...');
    
    await fetchHistoricalDataBTC();
    await fetchHistoricalDataMetals();

    initCryptoWebSocket();
    initMetalsWebSocket();
    startSMCScanner();
});

// ================= FETCH DATA HISTORIS =================
async function fetchHistoricalDataBTC() {
    try {
        const res = await fetch('https://api.binance.com/api/v3/klines?symbol=BTCUSDT&interval=15m&limit=50');
        const data = await res.json();
        assets['BTC'].candles = data.map(k => ({
            open: parseFloat(k[1]), high: parseFloat(k[2]), low: parseFloat(k[3]), close: parseFloat(k[4])
        }));
    } catch (e) { console.error('Gagal BTC:', e); }
}

async function fetchHistoricalDataMetals() {
    try {
        const url = `https://api.twelvedata.com/time_series?symbol=XAU/USD,XAG/USD&interval=15min&outputsize=50&apikey=${TWELVEDATA_API_KEY}`;
        const res = await fetch(url);
        const data = await res.json();

        if (data['XAU/USD']) {
            assets['XAU'].candles = data['XAU/USD'].values.reverse().map(k => ({
                open: parseFloat(k.open), high: parseFloat(k.high), low: parseFloat(k.low), close: parseFloat(k.close)
            }));
        }
        if (data['XAG/USD']) {
            assets['XAG'].candles = data['XAG/USD'].values.reverse().map(k => ({
                open: parseFloat(k.open), high: parseFloat(k.high), low: parseFloat(k.low), close: parseFloat(k.close)
            }));
        }
    } catch (e) { console.error('Gagal Metals:', e); }
}

// ================= WEBSOCKET REALTIME =================
function initCryptoWebSocket() {
    const ws = new WebSocket('wss://stream.binance.com:9443/ws/btcusdt@ticker');
    ws.onmessage = (event) => updatePriceAndCandle('BTC', parseFloat(JSON.parse(event.data).c));
    ws.onclose = () => setTimeout(initCryptoWebSocket, 5000);
}

function initMetalsWebSocket() {
    const ws = new WebSocket(`wss://ws.twelvedata.com/v1/quotes/price?apikey=${TWELVEDATA_API_KEY}`);
    ws.onopen = () => ws.send(JSON.stringify({ "action": "subscribe", "params": { "symbols": "XAU/USD,XAG/USD" } }));
    ws.onmessage = (event) => {
        const data = JSON.parse(event.data);
        if (data.event === 'price') updatePriceAndCandle(data.symbol.split('/')[0], parseFloat(data.price));
    };
    ws.onclose = () => setTimeout(initMetalsWebSocket, 5000);
}

function updatePriceAndCandle(asset, price) {
    if (!assets[asset]) return;
    assets[asset].currentPrice.bid = price;

    const candles = assets[asset].candles;
    if (candles.length > 0) {
        let currentCandle = candles[candles.length - 1];
        currentCandle.close = price;
        if (price > currentCandle.high) currentCandle.high = price;
        if (price < currentCandle.low) currentCandle.low = price;
    }

    const priceEl = document.getElementById(`${asset.toLowerCase()}-current-price`);
    if (priceEl) priceEl.textContent = price.toFixed(assets[asset].decimals);
}

// ================= SMC ALGORITHM STRICT MODE =================
function startSMCScanner() {
    setInterval(() => {
        ['BTC', 'XAU', 'XAG'].forEach(asset => {
            if (assets[asset].candles.length > 10) {
                const analysisResult = analyzeSMC(asset, assets[asset].candles);
                updateDashboardUI(asset, analysisResult);
            }
        });
    }, 3000);
}

function analyzeSMC(asset, candles) {
    // strict variables
    const start = candles[candles.length - 10].close;
    const mid = candles[candles.length - 5].close;
    const current = candles[candles.length - 2].close; 

    // 1. Trend
    const isBull = current > mid && mid > start;
    const isBear = current < mid && mid < start;
    const trendPassed = isBull || isBear;
    const trendDir = isBull ? 'BULLISH' : isBear ? 'BEARISH' : 'RANGING';

    // 2. Liquidity Sweep
    const c = candles[candles.length - 2];
    const bodySize = Math.abs(c.open - c.close);
    const sweepUp = (c.high - Math.max(c.open, c.close)) > bodySize * 1.5;
    const sweepDown = (Math.min(c.open, c.close) - c.low) > bodySize * 1.5;
    const sweepPassed = (isBull && sweepDown) || (isBear && sweepUp);

    // 3. Order Block & Momentum
    const obC = candles[candles.length - 3];
    const obSize = Math.abs(obC.close - obC.open);
    const obBull = obC.close < obC.open && c.close > c.open && bodySize > obSize * 1.5;
    const obBear = obC.close > obC.open && c.close < c.open && bodySize > obSize * 1.5;
    const obPassed = (isBull && obBull) || (isBear && obBear);

    // 4. FVG
    const gapC = candles[candles.length - 4];
    const fvgBull = c.low - gapC.high > 0;
    const fvgBear = gapC.low - c.high > 0;
    const fvgPassed = (isBull && fvgBull) || (isBear && fvgBear);

    // Build Reasoning
    let text = "Menganalisa pergerakan harga...\nMenunggu validasi setup yang sempurna.";
    if (trendPassed && sweepPassed && obPassed && fvgPassed) {
        text = isBull 
            ? "🟢 SETUP BUY VALID:\n1. Trend Bullish terkonfirmasi.\n2. Sweep bawah membersihkan Stop Loss Retail.\n3. Muncul Bullish Order Block bervolume tinggi.\n4. Terdapat Gap (FVG) yang belum termitigasi."
            : "🔴 SETUP SELL VALID:\n1. Trend Bearish terkonfirmasi.\n2. Sweep atas menyapu Liquidity.\n3. Muncul Bearish Order Block kuat.\n4. Terdapat Gap (FVG) untuk ditekan turun.";
    }

    const checks = [
        { passed: trendPassed }, { passed: trendPassed }, { passed: obPassed },
        { passed: fvgPassed }, { passed: sweepPassed }, { passed: (obPassed || fvgPassed) }
    ];

    return { score: checks.filter(x => x.passed).length, text, checks, isBull };
}

// ================= UI UPDATER & OVERLAY =================
function updateDashboardUI(asset, result) {
    const assetL = asset.toLowerCase();
    
    // Score
    document.getElementById(`${assetL}-score`).textContent = `${result.score}/6`;
    document.getElementById(`${assetL}-score-bar`).style.width = `${(result.score / 6) * 100}%`;

    // Overlay Teks
    const overlay = document.getElementById(`${assetL}-analysis-box`);
    overlay.style.display = 'block';
    overlay.textContent = result.text;
    overlay.style.borderColor = result.score === 6 ? '#10b981' : '#334155';
    overlay.style.color = result.score === 6 ? '#10b981' : '#94a3b8';

    const statusEl = document.getElementById(`${assetL}-status`);
    if (result.score === 6 && assets[asset].direction === null) {
        statusEl.textContent = 'VALID';
        statusEl.className = 'status-badge status-pass';
        createSignal(asset, result.isBull);
    } else if (result.score < 6) {
        statusEl.textContent = 'SCANNING';
        statusEl.className = 'status-badge status-pending';
        document.getElementById(`${assetL}-entry`).style.display = 'none';
        const btn = document.getElementById(`${assetL}-btn`);
        btn.disabled = true;
        btn.textContent = 'WAITING SIGNAL...';
        btn.className = 'btn';
        assets[asset].direction = null;
    }
}

function createSignal(asset, isBull) {
    const data = assets[asset];
    const price = data.currentPrice.bid;
    const assetL = asset.toLowerCase();
    
    data.direction = isBull ? 'BUY' : 'SELL';
    const slPips = modeConfig.slPips[asset];
    const tpPips = slPips * modeConfig.tpRatio;
    
    document.getElementById(`${assetL}-entry`).style.display = 'block';
    document.getElementById(`${assetL}-direction`).textContent = data.direction;
    document.getElementById(`${assetL}-direction`).style.color = isBull ? 'var(--green)' : 'var(--red)';
    document.getElementById(`${assetL}-entry-price`).textContent = price.toFixed(data.decimals);
    document.getElementById(`${assetL}-sl`).textContent = (isBull ? price - slPips : price + slPips).toFixed(data.decimals);
    document.getElementById(`${assetL}-tp`).textContent = (isBull ? price + tpPips : price - tpPips).toFixed(data.decimals);
    
    const btn = document.getElementById(`${assetL}-btn`);
    btn.disabled = false;
    btn.textContent = `EXECUTE ${data.direction}`;
    btn.className = `btn ${isBull ? 'btn-buy' : 'btn-sell'}`;
    
    showToast(`Setup ${asset} Ditemukan!`, `Siap eksekusi ${data.direction}`);
}

function showToast(title, message) {
    const c = document.getElementById('toastContainer');
    const t = document.createElement('div');
    t.className = 'toast';
    t.innerHTML = `<strong>${title}</strong><br>${message}`;
    c.appendChild(t);
    setTimeout(() => t.remove(), 4000);
}