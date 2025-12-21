const axios = require("axios");
const readline = require("readline");

// ============================================
// SLIPPAGE CALCULATOR - STANDALONE TEST
// ALL EXCHANGES - No Express needed
// ============================================

const CLIP_SIZES = [1000, 10000, 100000, 500000];

// Taker fees par exchange (en %)
const TAKER_FEES = {
  hyperliquid: 0.045, // 4.5 bps
  extended: 0.025, // 2.5 bps
  lighter: 0, // 0 bps
  aster: 0.04, // 4 bps
  paradex: 0, // 0 bps
};

// ============================================
// ORDERBOOK FETCHERS
// ============================================

async function fetchHyperliquidOrderbook(token) {
  const res = await axios.post(
    "https://api.hyperliquid.xyz/info",
    {
      type: "l2Book",
      coin: token.toUpperCase(),
    },
    { timeout: 15000 }
  );

  if (!res.data?.levels || res.data.levels.length < 2) {
    throw new Error(`Invalid orderbook for ${token} on Hyperliquid`);
  }

  const bids = res.data.levels[0].map((l) => ({
    price: parseFloat(l.px),
    qty: parseFloat(l.sz),
  }));

  const asks = res.data.levels[1].map((l) => ({
    price: parseFloat(l.px),
    qty: parseFloat(l.sz),
  }));

  return { bids, asks, exchange: "hyperliquid", token };
}

async function fetchParadexOrderbook(token) {
  const pair = `${token.toUpperCase()}-USD-PERP`;

  // Use interactive orderbook endpoint (includes RPI)
  const res = await axios.get(
    `https://api.prod.paradex.trade/v1/orderbook/${pair}/interactive?depth=50`,
    { headers: { Accept: "application/json" }, timeout: 10000 }
  );

  if (!res.data?.bids || !res.data?.asks) {
    throw new Error(`Invalid orderbook for ${token} on Paradex`);
  }

  const bids = res.data.bids.map((l) => ({
    price: parseFloat(l[0]),
    qty: parseFloat(l[1]),
  }));

  const asks = res.data.asks.map((l) => ({
    price: parseFloat(l[0]),
    qty: parseFloat(l[1]),
  }));

  // Extract best bid/ask info (API vs Interactive)
  let rpiData = null;
  if (res.data.best_bid_interactive && res.data.best_ask_interactive) {
    const apiBid = res.data.best_bid_api
      ? parseFloat(res.data.best_bid_api[0])
      : null;
    const apiAsk = res.data.best_ask_api
      ? parseFloat(res.data.best_ask_api[0])
      : null;
    const rpiBid = parseFloat(res.data.best_bid_interactive[0]);
    const rpiAsk = parseFloat(res.data.best_ask_interactive[0]);

    rpiData = {
      apiBid,
      apiAsk,
      apiSpreadBps:
        apiBid && apiAsk ? ((apiAsk - apiBid) / apiBid) * 10000 : null,
      rpiBid,
      rpiAsk,
      rpiSpreadBps: ((rpiAsk - rpiBid) / rpiBid) * 10000,
    };
  }

  return {
    bids,
    asks,
    exchange: "paradex",
    token,
    rpiData,
  };
}

async function fetchVestOrderbook(token) {
  const baseURL = "https://server-prod.hz.vestmarkets.com/v2";
  const headers = {
    xrestservermm: "restserver0",
    Accept: "application/json",
    "User-Agent": "fundingview-app/1.0",
  };

  const candidates = [
    `${token.toUpperCase()}-PERP`,
    `${token.toUpperCase()}-USD-PERP`,
  ];
  let validSymbol = null;

  for (const symbol of candidates) {
    try {
      const testRes = await axios.get(
        `${baseURL}/ticker/latest?symbols=${symbol}`,
        { timeout: 5000, headers }
      );
      if (testRes.data?.tickers?.[0]?.status === "TRADING") {
        validSymbol = symbol;
        break;
      }
    } catch (e) {}
  }

  if (!validSymbol) throw new Error(`Token ${token} not found on Vest`);

  const res = await axios.get(
    `${baseURL}/depth?symbol=${validSymbol}&limit=50`,
    { timeout: 10000, headers }
  );

  const bids = res.data.bids.map((l) => ({
    price: parseFloat(l[0]),
    qty: parseFloat(l[1]),
  }));

  const asks = res.data.asks.map((l) => ({
    price: parseFloat(l[0]),
    qty: parseFloat(l[1]),
  }));

  return { bids, asks, exchange: "vest", token };
}

async function fetchBackpackOrderbook(token) {
  const marketsRes = await axios.get(
    `https://api.backpack.exchange/api/v1/markets`,
    { timeout: 10000 }
  );
  const market = marketsRes.data.find(
    (m) => m.baseSymbol === token.toUpperCase() && m.marketType === "PERP"
  );

  if (!market) throw new Error(`Token ${token} not available on Backpack`);

  const res = await axios.get(
    `https://api.backpack.exchange/api/v1/depth?symbol=${market.symbol}`,
    { timeout: 10000 }
  );

  const bids = res.data.bids.map((l) => ({
    price: parseFloat(l[0]),
    qty: parseFloat(l[1]),
  }));

  const asks = res.data.asks.map((l) => ({
    price: parseFloat(l[0]),
    qty: parseFloat(l[1]),
  }));

  return { bids, asks, exchange: "backpack", token };
}

async function fetchExtendedOrderbook(token) {
  const market = `${token.toUpperCase()}-USD`;

  const res = await axios.get(
    `https://api.starknet.extended.exchange/api/v1/info/markets/${market}/orderbook`,
    { timeout: 10000 }
  );

  if (res.data?.status !== "OK" || !res.data?.data) {
    throw new Error(`Invalid orderbook for ${token} on Extended`);
  }

  const orderbook = res.data.data;

  const bids = orderbook.bid.map((l) => ({
    price: parseFloat(l.price),
    qty: parseFloat(l.qty),
  }));

  const asks = orderbook.ask.map((l) => ({
    price: parseFloat(l.price),
    qty: parseFloat(l.qty),
  }));

  return { bids, asks, exchange: "extended", token };
}

async function fetchLighterOrderbook(token) {
  const detailsRes = await axios.get(
    `https://mainnet.zklighter.elliot.ai/api/v1/orderBookDetails`,
    { timeout: 10000 }
  );

  const market = detailsRes.data.order_book_details.find(
    (m) =>
      m.symbol?.toUpperCase() === token.toUpperCase() && m.status === "active"
  );

  if (!market) throw new Error(`Token ${token} not available on Lighter`);

  const res = await axios.get(
    `https://mainnet.zklighter.elliot.ai/api/v1/orderBookOrders?market_id=${market.market_id}&limit=50`,
    { timeout: 10000 }
  );

  const bids = res.data.bids
    .map((l) => ({
      price: parseFloat(l.price),
      qty: parseFloat(l.remaining_base_amount),
    }))
    .sort((a, b) => b.price - a.price);

  const asks = res.data.asks
    .map((l) => ({
      price: parseFloat(l.price),
      qty: parseFloat(l.remaining_base_amount),
    }))
    .sort((a, b) => a.price - b.price);

  return { bids, asks, exchange: "lighter", token };
}

async function fetchOrderlyOrderbook(token) {
  const symbol = `PERP_${token.toUpperCase()}_USDC`;

  const res = await axios.get(
    `https://api-evm.orderly.org/v1/orderbook/${symbol}?max_level=50`,
    { timeout: 10000 }
  );

  if (!res.data?.data?.bids || !res.data?.data?.asks) {
    throw new Error(`Invalid orderbook for ${token} on Orderly`);
  }

  const bids = res.data.data.bids.map((l) => ({
    price: parseFloat(l.price),
    qty: parseFloat(l.quantity),
  }));

  const asks = res.data.data.asks.map((l) => ({
    price: parseFloat(l.price),
    qty: parseFloat(l.quantity),
  }));

  return { bids, asks, exchange: "orderly", token };
}

async function fetchHibachiOrderbook(token) {
  const exchangeInfoRes = await axios.get(
    `https://data-api.hibachi.xyz/market/exchange-info`,
    { timeout: 10000 }
  );

  const contracts = exchangeInfoRes.data?.futureContracts || [];
  const contract = contracts.find(
    (c) => c.underlyingSymbol === token.toUpperCase() && c.status === "LIVE"
  );

  if (!contract) throw new Error(`Token ${token} not available on Hibachi`);

  const res = await axios.get(
    `https://data-api.hibachi.xyz/market/data/orderbook?symbol=${contract.symbol}&depth=50`,
    { timeout: 10000 }
  );

  const bids = (res.data?.bid?.levels || []).map((l) => ({
    price: parseFloat(l.price),
    qty: parseFloat(l.quantity),
  }));

  const asks = (res.data?.ask?.levels || []).map((l) => ({
    price: parseFloat(l.price),
    qty: parseFloat(l.quantity),
  }));

  if (bids.length === 0 || asks.length === 0) {
    throw new Error(`Empty orderbook for ${token} on Hibachi`);
  }

  return { bids, asks, exchange: "hibachi", token };
}

async function fetchAsterOrderbook(token) {
  const symbol = `${token.toUpperCase()}USDT`;

  const res = await axios.get(
    `https://fapi.asterdex.com/fapi/v1/depth?symbol=${symbol}&limit=50`,
    { timeout: 10000 }
  );

  if (!res.data?.bids || !res.data?.asks) {
    throw new Error(`Invalid orderbook for ${token} on Aster`);
  }

  const bids = res.data.bids.map((l) => ({
    price: parseFloat(l[0]),
    qty: parseFloat(l[1]),
  }));

  const asks = res.data.asks.map((l) => ({
    price: parseFloat(l[0]),
    qty: parseFloat(l[1]),
  }));

  return { bids, asks, exchange: "aster", token };
}

async function fetchXYZOrderbook(token) {
  function normalizeSymbol(sym) {
    const s = String(sym || "").toUpperCase();
    if (s === "NDX") return "XYZ100";
    return s;
  }

  const normalizedToken = normalizeSymbol(token);

  const res = await axios.post(
    "https://api.hyperliquid.xyz/info",
    {
      type: "l2Book",
      coin: normalizedToken,
      dex: "xyz",
    },
    { timeout: 15000 }
  );

  const bidsArray = res.data?.levels?.bids || res.data?.levels?.[0] || [];
  const asksArray = res.data?.levels?.asks || res.data?.levels?.[1] || [];

  if (bidsArray.length === 0 || asksArray.length === 0) {
    throw new Error(`Invalid orderbook for ${token} on XYZ`);
  }

  const bids = bidsArray.map((l) => ({
    price: parseFloat(l.px),
    qty: parseFloat(l.sz),
  }));

  const asks = asksArray.map((l) => ({
    price: parseFloat(l.px),
    qty: parseFloat(l.sz),
  }));

  return { bids, asks, exchange: "xyz", token: normalizedToken };
}

async function fetchPacificaOrderbook(token) {
  const symbol = token.toUpperCase();

  const res = await axios.get(
    `https://api.pacifica.fi/api/v1/book?symbol=${symbol}`,
    { timeout: 10000 }
  );

  if (!res.data?.success || !res.data?.data?.l) {
    throw new Error(`Invalid orderbook for ${token} on Pacifica`);
  }

  const orderbook = res.data.data;
  const bidsRaw = orderbook.l[0] || [];
  const asksRaw = orderbook.l[1] || [];

  if (bidsRaw.length === 0 || asksRaw.length === 0) {
    throw new Error(`Empty orderbook for ${token} on Pacifica`);
  }

  const bids = bidsRaw.map((l) => ({
    price: parseFloat(l.p),
    qty: parseFloat(l.a),
  }));

  const asks = asksRaw.map((l) => ({
    price: parseFloat(l.p),
    qty: parseFloat(l.a),
  }));

  return { bids, asks, exchange: "pacifica", token };
}

// Map des fetchers
const ORDERBOOK_FETCHERS = {
  hyperliquid: fetchHyperliquidOrderbook,
  paradex: fetchParadexOrderbook,
  extended: fetchExtendedOrderbook,
  lighter: fetchLighterOrderbook,
  aster: fetchAsterOrderbook,
};

// ============================================
// SLIPPAGE CALCULATOR
// ============================================

function calculateSlippage(orderbook, sizeUsd, side = "buy") {
  const levels =
    side === "buy"
      ? [...orderbook.asks].sort((a, b) => a.price - b.price)
      : [...orderbook.bids].sort((a, b) => b.price - a.price);

  if (levels.length === 0) {
    return { slippage: null, filled: false, error: "No liquidity" };
  }

  const bestBid = Math.max(...orderbook.bids.map((b) => b.price));
  const bestAsk = Math.min(...orderbook.asks.map((a) => a.price));
  const midPrice = (bestBid + bestAsk) / 2;
  const bestPrice = side === "buy" ? bestAsk : bestBid;

  let remainingUsd = sizeUsd;
  let totalQty = 0;
  let totalCost = 0;
  let levelsUsed = 0;
  let depthUsedUsd = 0;
  let worstPrice = bestPrice;

  for (const level of levels) {
    const price = level.price;
    const qtyAvailable = level.qty;
    const valueAtLevel = qtyAvailable * price;

    levelsUsed++;
    worstPrice = price;

    if (remainingUsd <= valueAtLevel) {
      const qtyTaken = remainingUsd / price;
      totalQty += qtyTaken;
      totalCost += remainingUsd;
      depthUsedUsd += remainingUsd;
      remainingUsd = 0;
      break;
    } else {
      totalQty += qtyAvailable;
      totalCost += valueAtLevel;
      depthUsedUsd += valueAtLevel;
      remainingUsd -= valueAtLevel;
    }
  }

  // Calcul du spread effectif (entre best price et worst price traversé)
  const effectiveSpread = Math.abs((worstPrice - bestPrice) / bestPrice) * 100;

  if (remainingUsd > 0) {
    const filledUsd = sizeUsd - remainingUsd;
    const filledPercent = (filledUsd / sizeUsd) * 100;

    if (totalQty === 0) {
      return {
        slippage: null,
        filled: false,
        filledPercent: 0,
        error: "No liquidity",
      };
    }

    const avgPrice = totalCost / totalQty;
    const slippage =
      side === "buy"
        ? ((avgPrice - midPrice) / midPrice) * 100
        : ((midPrice - avgPrice) / midPrice) * 100;

    return {
      slippage: parseFloat(slippage.toFixed(6)),
      slippageBps: parseFloat((slippage * 100).toFixed(2)),
      effectiveSpreadBps: parseFloat((effectiveSpread * 100).toFixed(2)),
      filled: false,
      filledPercent: parseFloat(filledPercent.toFixed(2)),
      levelsUsed,
      depthUsedUsd: Math.round(depthUsedUsd),
      bestPrice: parseFloat(bestPrice.toFixed(2)),
      worstPrice: parseFloat(worstPrice.toFixed(2)),
      avgPrice: parseFloat(avgPrice.toFixed(2)),
    };
  }

  const avgPrice = totalCost / totalQty;
  const slippage =
    side === "buy"
      ? ((avgPrice - midPrice) / midPrice) * 100
      : ((midPrice - avgPrice) / midPrice) * 100;

  return {
    slippage: parseFloat(slippage.toFixed(6)),
    slippageBps: parseFloat((slippage * 100).toFixed(2)),
    effectiveSpreadBps: parseFloat((effectiveSpread * 100).toFixed(2)),
    filled: true,
    filledPercent: 100,
    levelsUsed,
    depthUsedUsd: Math.round(depthUsedUsd),
    bestPrice: parseFloat(bestPrice.toFixed(2)),
    worstPrice: parseFloat(worstPrice.toFixed(2)),
    avgPrice: parseFloat(avgPrice.toFixed(2)),
  };
}

function analyzeOrderbook(orderbook) {
  if (!orderbook.bids.length || !orderbook.asks.length) {
    return { exchange: orderbook.exchange, error: "Empty orderbook" };
  }

  const bestBid = Math.max(...orderbook.bids.map((b) => b.price));
  const bestAsk = Math.min(...orderbook.asks.map((a) => a.price));
  const midPrice = (bestBid + bestAsk) / 2;
  const spread = ((bestAsk - bestBid) / bestBid) * 100;

  const takerFeeBps = (TAKER_FEES[orderbook.exchange] || 0) * 100; // Convert % to bps

  const result = {
    exchange: orderbook.exchange,
    token: orderbook.token,
    midPrice: parseFloat(midPrice.toFixed(2)),
    spreadBps: parseFloat((spread * 100).toFixed(2)),
    takerFeeBps: takerFeeBps,
    rpiData: orderbook.rpiData || null,
    slippage: {},
  };

  for (const size of CLIP_SIZES) {
    const buySlippage = calculateSlippage(orderbook, size, "buy");
    const sellSlippage = calculateSlippage(orderbook, size, "sell");

    const avgSlippage =
      buySlippage.slippage !== null && sellSlippage.slippage !== null
        ? (buySlippage.slippage + sellSlippage.slippage) / 2
        : buySlippage.slippage || sellSlippage.slippage;

    const avgEffectiveSpread =
      buySlippage.effectiveSpreadBps !== undefined &&
      sellSlippage.effectiveSpreadBps !== undefined
        ? (buySlippage.effectiveSpreadBps + sellSlippage.effectiveSpreadBps) / 2
        : buySlippage.effectiveSpreadBps ||
          sellSlippage.effectiveSpreadBps ||
          0;

    const avgBps =
      avgSlippage !== null ? parseFloat((avgSlippage * 100).toFixed(2)) : null;
    const totalCostBps =
      avgBps !== null ? parseFloat((avgBps + takerFeeBps).toFixed(2)) : null;

    const sizeKey = `$${size / 1000}k`;
    result.slippage[sizeKey] = {
      avgBps: avgBps,
      takerFeeBps: takerFeeBps,
      totalCostBps: totalCostBps,
      effectiveSpreadBps: parseFloat(avgEffectiveSpread.toFixed(2)),
      filled: buySlippage.filled && sellSlippage.filled,
      levels: {
        buy: buySlippage.levelsUsed || 0,
        sell: sellSlippage.levelsUsed || 0,
      },
      depthUsed: {
        buy: buySlippage.depthUsedUsd || 0,
        sell: sellSlippage.depthUsedUsd || 0,
      },
    };
  }

  return result;
}

function rankExchanges(analyses) {
  const rankings = {
    bySlippage: {},
    byTotalCost: {},
  };

  for (const sizeKey of ["$1k", "$10k", "$100k", "$500k"]) {
    const exchangeData = [];

    for (const analysis of analyses) {
      if (analysis.error) continue;

      const slippageData = analysis.slippage[sizeKey];
      if (slippageData && slippageData.avgBps !== null) {
        exchangeData.push({
          exchange: analysis.exchange,
          slippageBps: slippageData.avgBps,
          totalCostBps: slippageData.totalCostBps,
          takerFeeBps: slippageData.takerFeeBps,
          filled: slippageData.filled,
        });
      }
    }

    // Ranking by slippage only
    const bySlippage = [...exchangeData].sort(
      (a, b) => a.slippageBps - b.slippageBps
    );
    rankings.bySlippage[sizeKey] = bySlippage.map((item, index) => ({
      rank: index + 1,
      exchange: item.exchange,
      slippageBps: item.slippageBps,
      filled: item.filled,
    }));

    // Ranking by total cost (slippage + fees)
    const byTotalCost = [...exchangeData].sort(
      (a, b) => a.totalCostBps - b.totalCostBps
    );
    rankings.byTotalCost[sizeKey] = byTotalCost.map((item, index) => ({
      rank: index + 1,
      exchange: item.exchange,
      slippageBps: item.slippageBps,
      takerFeeBps: item.takerFeeBps,
      totalCostBps: item.totalCostBps,
      filled: item.filled,
    }));
  }

  return rankings;
}

// ============================================
// MAIN TEST
// ============================================

function promptUser(question) {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer);
    });
  });
}

async function runTest() {
  let token = process.argv[2];
  const exchangeArg = process.argv[3];

  // Si pas de token fourni, demander à l'utilisateur
  if (!token) {
    console.log("=".repeat(70));
    console.log("LIQUIDITY ASSESSMENT TOOL");
    console.log("=".repeat(70));
    console.log("");
    token = await promptUser("Enter token ticker (e.g., sui, btc, eth): ");

    if (!token || token.trim() === "") {
      console.log("❌ No token provided. Exiting.");
      process.exit(1);
    }
    console.log("");
  }

  // Clean up token input (remove common suffixes if user added them)
  token = token
    .toUpperCase()
    .trim()
    .replace(/-PERP$/, "")
    .replace(/-USD-PERP$/, "")
    .replace(/-USD$/, "")
    .replace(/USDT$/, "")
    .replace(/USDC$/, "");

  const exchanges = exchangeArg
    ? exchangeArg.split(",")
    : Object.keys(ORDERBOOK_FETCHERS);

  console.log("=".repeat(70));
  console.log("SLIPPAGE ANALYSIS - ALL EXCHANGES");
  console.log("=".repeat(70));
  console.log(`Token: ${token}`);
  console.log(`Exchanges: ${exchanges.join(", ")}`);
  console.log(`Clip sizes: $1k, $10k, $100k, $500k`);
  console.log("=".repeat(70));
  console.log("");

  const analyses = [];

  for (const exchange of exchanges) {
    const fetcher = ORDERBOOK_FETCHERS[exchange];
    if (!fetcher) {
      console.log(`❌ ${exchange}: Unknown exchange`);
      continue;
    }

    try {
      process.stdout.write(`Fetching ${exchange}...`);
      const orderbook = await fetcher(token);
      const analysis = analyzeOrderbook(orderbook);
      analyses.push(analysis);
      console.log(` ✅`);
    } catch (error) {
      console.log(` ❌ ${error.message}`);
      analyses.push({ exchange, error: error.message });
    }
  }

  console.log("");
  console.log("=".repeat(70));
  console.log("RESULTS BY EXCHANGE:");
  console.log("=".repeat(70));

  for (const analysis of analyses) {
    if (analysis.error) {
      console.log(`\n❌ ${analysis.exchange.toUpperCase()}: ${analysis.error}`);
      continue;
    }

    console.log(
      `\n📊 ${analysis.exchange.toUpperCase()} (Taker fee: ${
        analysis.takerFeeBps
      } bps)`
    );
    console.log(
      `   Mid: $${analysis.midPrice} | Top-of-book spread: ${analysis.spreadBps} bps`
    );

    // Show RPI info for Paradex
    if (analysis.rpiData) {
      console.log(
        `   📡 RPI spread: ${analysis.rpiData.rpiSpreadBps.toFixed(
          2
        )} bps | API spread: ${
          analysis.rpiData.apiSpreadBps?.toFixed(2) || "N/A"
        } bps`
      );
    }

    console.log("");
    console.log(
      "   Size     │ Levels (B/S) │ Slippage    │ + Fees      │ = Total Cost"
    );
    console.log(
      "   ─────────┼──────────────┼─────────────┼─────────────┼─────────────"
    );

    for (const [size, data] of Object.entries(analysis.slippage)) {
      const levels = `${data.levels.buy}/${data.levels.sell}`;
      const slip = data.avgBps !== null ? `${data.avgBps} bps` : "N/A";
      const fees = `${data.takerFeeBps} bps`;
      const total =
        data.totalCostBps !== null ? `${data.totalCostBps} bps` : "N/A";
      const status = data.filled ? "✅" : "⚠️";

      console.log(
        `   ${size.padEnd(8)} │ ${levels.padEnd(12)} │ ${slip.padEnd(
          11
        )} │ ${fees.padEnd(11)} │ ${total} ${status}`
      );
    }
  }

  const rankings = rankExchanges(analyses);

  console.log("");
  console.log("=".repeat(70));
  console.log("RANKINGS BY SLIPPAGE ONLY:");
  console.log("=".repeat(70));
  console.log("");

  for (const [size, ranked] of Object.entries(rankings.bySlippage)) {
    console.log(`${size}:`);
    for (const item of ranked) {
      const medal =
        item.rank === 1
          ? "🥇"
          : item.rank === 2
          ? "🥈"
          : item.rank === 3
          ? "🥉"
          : "  ";
      console.log(
        `  ${medal} #${item.rank} ${item.exchange.padEnd(12)} ${
          item.slippageBps
        } bps`
      );
    }
    console.log("");
  }

  console.log("=".repeat(70));
  console.log("RANKINGS BY TOTAL COST (Slippage + Fees):");
  console.log("=".repeat(70));
  console.log("");

  for (const [size, ranked] of Object.entries(rankings.byTotalCost)) {
    console.log(`${size}:`);
    for (const item of ranked) {
      const medal =
        item.rank === 1
          ? "🥇"
          : item.rank === 2
          ? "🥈"
          : item.rank === 3
          ? "🥉"
          : "  ";
      console.log(
        `  ${medal} #${item.rank} ${item.exchange.padEnd(12)} ${
          item.totalCostBps
        } bps (slip: ${item.slippageBps} + fee: ${item.takerFeeBps})`
      );
    }
    console.log("");
  }

  // Summary table
  console.log("=".repeat(70));
  console.log("SUMMARY - TOTAL COST OF EXECUTION:");
  console.log("=".repeat(70));
  console.log("");
  console.log(
    "Size     | #1                      | #2                      | #3"
  );
  console.log("-".repeat(85));

  for (const [size, ranked] of Object.entries(rankings.byTotalCost)) {
    const cols = [size.padEnd(8)];
    for (let i = 0; i < 3; i++) {
      if (ranked[i]) {
        cols.push(
          `${ranked[i].exchange} (${ranked[i].totalCostBps}bps)`.padEnd(23)
        );
      } else {
        cols.push("N/A".padEnd(23));
      }
    }
    console.log(cols.join(" | "));
  }

  console.log("");
  console.log("✅ Done!");
}

// Run
runTest().catch(console.error);
