// main.js - browser adaptation of test.js slippage analyzer
// NOTE: API endpoints may enforce CORS; run from a server or allow CORS.

const CLIP_SIZES = [1000, 10000, 100000, 500000];

const TAKER_FEES = {
  hyperliquid: 0.045,
  extended: 0.025,
  lighter: 0,
  aster: 0.04,
  paradex: 0,
};

function append(msg) {
  const out = document.getElementById("output");
  out.textContent += "\n" + msg;
  out.scrollTop = out.scrollHeight;
}

function clearOutput() {
  document.getElementById("output").textContent = "";
}

async function postJson(url, body, opts = {}) {
  const res = await fetch(url, {
    method: "POST",
    headers: Object.assign(
      { "Content-Type": "application/json" },
      opts.headers || {}
    ),
    body: JSON.stringify(body),
  });
  return res.json();
}

async function getJson(url, opts = {}) {
  const res = await fetch(url, { headers: opts.headers || {} });
  return res.json();
}

// --- Fetchers (adapted) ---
async function fetchHyperliquidOrderbook(token) {
  const res = await postJson("https://api.hyperliquid.xyz/info", {
    type: "l2Book",
    coin: token.toUpperCase(),
  });
  if (!res.levels || res.levels.length < 2)
    throw new Error(`Invalid orderbook for ${token} on Hyperliquid`);
  const bids = res.levels[0].map((l) => ({
    price: parseFloat(l.px),
    qty: parseFloat(l.sz),
  }));
  const asks = res.levels[1].map((l) => ({
    price: parseFloat(l.px),
    qty: parseFloat(l.sz),
  }));
  return { bids, asks, exchange: "hyperliquid", token };
}

async function fetchParadexOrderbook(token) {
  const pair = `${token.toUpperCase()}-USD-PERP`;
  const res = await getJson(
    `https://api.prod.paradex.trade/v1/orderbook/${pair}/interactive?depth=50`,
    { headers: { Accept: "application/json" } }
  );
  if (!res.bids || !res.asks)
    throw new Error(`Invalid orderbook for ${token} on Paradex`);
  const bids = res.bids.map((l) => ({
    price: parseFloat(l[0]),
    qty: parseFloat(l[1]),
  }));
  const asks = res.asks.map((l) => ({
    price: parseFloat(l[0]),
    qty: parseFloat(l[1]),
  }));

  let rpiData = null;
  if (res.best_bid_interactive && res.best_ask_interactive) {
    const apiBid = res.best_bid_api ? parseFloat(res.best_bid_api[0]) : null;
    const apiAsk = res.best_ask_api ? parseFloat(res.best_ask_api[0]) : null;
    const rpiBid = parseFloat(res.best_bid_interactive[0]);
    const rpiAsk = parseFloat(res.best_ask_interactive[0]);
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

  return { bids, asks, exchange: "paradex", token, rpiData };
}

async function fetchExtendedOrderbook(token) {
  const market = `${token.toUpperCase()}-USD`;
  const res = await getJson(
    `https://api.starknet.extended.exchange/api/v1/info/markets/${market}/orderbook`
  );
  if (res.status !== "OK" || !res.data)
    throw new Error(`Invalid orderbook for ${token} on Extended`);
  const ob = res.data;
  const bids = ob.bid.map((l) => ({
    price: parseFloat(l.price),
    qty: parseFloat(l.qty),
  }));
  const asks = ob.ask.map((l) => ({
    price: parseFloat(l.price),
    qty: parseFloat(l.qty),
  }));
  return { bids, asks, exchange: "extended", token };
}

async function fetchLighterOrderbook(token) {
  const details = await getJson(
    "https://mainnet.zklighter.elliot.ai/api/v1/orderBookDetails"
  );
  const market = details.order_book_details.find(
    (m) =>
      (m.symbol || m.symbolName || m.baseSymbol || "")
        .toUpperCase()
        .includes(token.toUpperCase()) && m.status === "active"
  );
  if (!market) throw new Error(`Token ${token} not available on Lighter`);
  const res = await getJson(
    `https://mainnet.zklighter.elliot.ai/api/v1/orderBookOrders?market_id=${market.market_id}&limit=50`
  );
  const bids = (res.bids || [])
    .map((l) => ({
      price: parseFloat(l.price),
      qty: parseFloat(l.remaining_base_amount),
    }))
    .sort((a, b) => b.price - a.price);
  const asks = (res.asks || [])
    .map((l) => ({
      price: parseFloat(l.price),
      qty: parseFloat(l.remaining_base_amount),
    }))
    .sort((a, b) => a.price - b.price);
  return { bids, asks, exchange: "lighter", token };
}

async function fetchAsterOrderbook(token) {
  const symbol = `${token.toUpperCase()}USDT`;
  const res = await getJson(
    `https://fapi.asterdex.com/fapi/v1/depth?symbol=${symbol}&limit=50`
  );
  if (!res.bids || !res.asks)
    throw new Error(`Invalid orderbook for ${token} on Aster`);
  const bids = res.bids.map((l) => ({
    price: parseFloat(l[0]),
    qty: parseFloat(l[1]),
  }));
  const asks = res.asks.map((l) => ({
    price: parseFloat(l[0]),
    qty: parseFloat(l[1]),
  }));
  return { bids, asks, exchange: "aster", token };
}

const ORDERBOOK_FETCHERS = {
  hyperliquid: fetchHyperliquidOrderbook,
  paradex: fetchParadexOrderbook,
  extended: fetchExtendedOrderbook,
  lighter: fetchLighterOrderbook,
  aster: fetchAsterOrderbook,
};

// --- Slippage logic (copied/adapted) ---
function calculateSlippage(orderbook, sizeUsd, side = "buy") {
  const levels =
    side === "buy"
      ? [...orderbook.asks].sort((a, b) => a.price - b.price)
      : [...orderbook.bids].sort((a, b) => b.price - a.price);
  if (levels.length === 0)
    return { slippage: null, filled: false, error: "No liquidity" };
  const bestBid = Math.max(...orderbook.bids.map((b) => b.price));
  const bestAsk = Math.min(...orderbook.asks.map((a) => a.price));
  const midPrice = (bestBid + bestAsk) / 2;
  const bestPrice = side === "buy" ? bestAsk : bestBid;

  let remainingUsd = sizeUsd,
    totalQty = 0,
    totalCost = 0,
    levelsUsed = 0,
    depthUsedUsd = 0,
    worstPrice = bestPrice;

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

  const effectiveSpread = Math.abs((worstPrice - bestPrice) / bestPrice) * 100;

  if (remainingUsd > 0) {
    const filledUsd = sizeUsd - remainingUsd;
    const filledPercent = (filledUsd / sizeUsd) * 100;
    if (totalQty === 0)
      return {
        slippage: null,
        filled: false,
        filledPercent: 0,
        error: "No liquidity",
      };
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
  if (!orderbook.bids.length || !orderbook.asks.length)
    return { exchange: orderbook.exchange, error: "Empty orderbook" };
  const bestBid = Math.max(...orderbook.bids.map((b) => b.price));
  const bestAsk = Math.min(...orderbook.asks.map((a) => a.price));
  const midPrice = (bestBid + bestAsk) / 2;
  const spread = ((bestAsk - bestBid) / bestBid) * 100;
  const takerFeeBps = (TAKER_FEES[orderbook.exchange] || 0) * 100;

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
    const buy = calculateSlippage(orderbook, size, "buy");
    const sell = calculateSlippage(orderbook, size, "sell");
    const avgSlippage =
      buy.slippage !== null && sell.slippage !== null
        ? (buy.slippage + sell.slippage) / 2
        : buy.slippage || sell.slippage;
    const avgEffectiveSpread =
      buy.effectiveSpreadBps !== undefined &&
      sell.effectiveSpreadBps !== undefined
        ? (buy.effectiveSpreadBps + sell.effectiveSpreadBps) / 2
        : buy.effectiveSpreadBps || sell.effectiveSpreadBps || 0;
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
      filled: buy.filled && sell.filled,
      levels: { buy: buy.levelsUsed || 0, sell: sell.levelsUsed || 0 },
      depthUsed: { buy: buy.depthUsedUsd || 0, sell: sell.depthUsedUsd || 0 },
    };
  }

  return result;
}

function rankExchanges(analyses) {
  const rankings = { bySlippage: {}, byTotalCost: {} };
  for (const sizeKey of ["$1k", "$10k", "$100k", "$500k"]) {
    const exchangeData = [];
    for (const analysis of analyses) {
      if (analysis.error) continue;
      const slippageData = analysis.slippage[sizeKey];
      if (slippageData && slippageData.avgBps !== null)
        exchangeData.push({
          exchange: analysis.exchange,
          slippageBps: slippageData.avgBps,
          totalCostBps: slippageData.totalCostBps,
          takerFeeBps: slippageData.takerFeeBps,
          filled: slippageData.filled,
        });
    }
    const bySlippage = [...exchangeData].sort(
      (a, b) => a.slippageBps - b.slippageBps
    );
    rankings.bySlippage[sizeKey] = bySlippage.map((item, i) => ({
      rank: i + 1,
      exchange: item.exchange,
      slippageBps: item.slippageBps,
      filled: item.filled,
    }));
    const byTotalCost = [...exchangeData].sort(
      (a, b) => a.totalCostBps - b.totalCostBps
    );
    rankings.byTotalCost[sizeKey] = byTotalCost.map((item, i) => ({
      rank: i + 1,
      exchange: item.exchange,
      slippageBps: item.slippageBps,
      takerFeeBps: item.takerFeeBps,
      totalCostBps: item.totalCostBps,
      filled: item.filled,
    }));
  }
  return rankings;
}

function renderResultsTable(analyses) {
  const head = document.getElementById("resultsTableHead");
  const body = document.getElementById("resultsTableBody");
  if (!head || !body) return;
  head.innerHTML = "";
  body.innerHTML = "";

  const sizes = CLIP_SIZES.map((s) => `$${s / 1000}k`);

  // build header
  const headerRow = document.createElement("tr");
  const headers = ["Exchange", "Mid", "Spread (bps)", "Taker (bps)", ...sizes];
  for (const h of headers) {
    const th = document.createElement("th");
    th.scope = "col";
    th.className =
      "px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase tracking-wider";
    th.textContent = h;
    headerRow.appendChild(th);
  }
  head.appendChild(headerRow);

  // build rows
  for (const a of analyses) {
    const tr = document.createElement("tr");
    if (a.error) {
      const td = document.createElement("td");
      td.colSpan = headers.length;
      td.className = "px-4 py-3 text-sm text-red-600";
      td.textContent = `${a.exchange.toUpperCase()}: ${a.error}`;
      tr.appendChild(td);
      body.appendChild(tr);
      continue;
    }

    const addCell = (text, classes = "px-4 py-3 text-sm") => {
      const td = document.createElement("td");
      td.className = classes;
      td.textContent = text;
      tr.appendChild(td);
    };

    addCell(a.exchange.toUpperCase(), "px-4 py-3 text-sm font-medium");
    addCell(`$${a.midPrice}`, "px-4 py-3 text-sm");
    addCell(`${a.spreadBps}`, "px-4 py-3 text-sm");
    addCell(`${a.takerFeeBps}`, "px-4 py-3 text-sm");

    for (const sizeKey of sizes) {
      const data = a.slippage[sizeKey] || {};
      const avg =
        data.avgBps !== null && data.avgBps !== undefined
          ? `${data.avgBps} bps`
          : "N/A";
      const total =
        data.totalCostBps !== null && data.totalCostBps !== undefined
          ? `${data.totalCostBps} bps`
          : "N/A";
      const filled = data.filled ? "✅" : "⚠️";
      const td = document.createElement("td");
      td.className = "px-4 py-3 text-sm";
      td.innerHTML = `<div class="flex items-center gap-2"><span>${avg}</span><span class="text-gray-400">/</span><span>${total}</span><span class="ml-2">${filled}</span></div>`;
      tr.appendChild(td);
    }

    body.appendChild(tr);
  }
}

// --- UI wiring ---
document.addEventListener("DOMContentLoaded", () => {
  const runBtn = document.getElementById("run");
  const clearBtn = document.getElementById("clear");

  if (!runBtn || !clearBtn) {
    console.warn("Run or Clear button not found in DOM");
    return;
  }

  runBtn.addEventListener("click", async () => {
    clearOutput();
    append("Starting analysis...");
    const tokenInput = document.getElementById("token").value || "";
    if (!tokenInput.trim()) {
      append("Please enter a token.");
      return;
    }
    const token = tokenInput
      .toUpperCase()
      .trim()
      .replace(/-PERP$/, "")
      .replace(/-USD-PERP$/, "")
      .replace(/-USD$/, "")
      .replace(/USDT$/, "")
      .replace(/USDC$/, "");

    const checks = Array.from(
      document.querySelectorAll("#exchanges input[type=checkbox]")
    )
      .filter((c) => c.checked)
      .map((c) => c.value);

    append(`Token: ${token}`);
    append(`Exchanges: ${checks.join(", ")}`);
    append("---");

    const analyses = [];
    for (const exchange of checks) {
      const fetcher = ORDERBOOK_FETCHERS[exchange];
      if (!fetcher) {
        append(`Unknown exchange: ${exchange}`);
        continue;
      }
      append(`Fetching ${exchange}...`);
      try {
        const ob = await fetcher(token);
        const analysis = analyzeOrderbook(ob);
        analyses.push(analysis);
        append(`✅ ${exchange}`);
      } catch (err) {
        append(`❌ ${exchange}: ${err.message || err}`);
        analyses.push({ exchange, error: err.message || String(err) });
      }
    }

    // render results in table
    renderResultsTable(analyses);
    append("Results rendered in table.");

    const rankings = rankExchanges(analyses);
    append("\n=== RANKINGS BY TOTAL COST ===");
    for (const [size, ranked] of Object.entries(rankings.byTotalCost)) {
      append(size + ":");
      for (const item of ranked.slice(0, 3))
        append(`  #${item.rank} ${item.exchange} - ${item.totalCostBps} bps`);
      append("");
    }
    append("\nDone.");
  });

  clearBtn.addEventListener("click", () => {
    clearOutput();
    document.getElementById("output").textContent = "Ready.";
  });
});
