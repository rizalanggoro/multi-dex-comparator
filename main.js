document.addEventListener("alpine:init", () => {
  Alpine.data("app", () => ({
    // isDark / modal state removed (not used in UI)
    running: false,
    // Ported config from test.py
    orderSizes: [10000, 100000, 1000000, 10000000],
    assets: [
      "AAPL",
      "MSFT",
      "GOOG",
      "AMZN",
      "META",
      "TSLA",
      "NVDA",
      "SPY",
      "QQQ",
      "GOLD",
      "USDJPY",
      "GBPUSD",
      "EURUSD",
    ],
    selectedAssets: [],
    selectedSizes: [],
    selectAllSizes: false,
    results: {},

    FEE_STRUCTURES: {
      hyperliquid: { taker: 3.5, name: "Hyperliquid" },
      lighter: { taker: 0.0, name: "Lighter" },
      ostium: {
        crypto: 10,
        indices: 5,
        forex: 3,
        stocks: 5,
        gold: 3,
        silver: 15,
        oracle_fee: 0.1,
        closing: 0,
        name: "Ostium",
      },
      avantis: {
        forex_major: { opening: 3, closing: 3 },
        forex_minor: { opening: 5, closing: 5 },
        gold: { opening: 6, closing: 0 },
        silver: { opening: 6.35, closing: 0 },
        indices: { opening: 6, closing: 0 },
        equities: { opening: 6, closing: 0 },
        crypto_major: { opening: 6, closing: 6 },
        crypto_alt: { opening: 8, closing: 8 },
        name: "Avantis (Fixed-Fee)",
      },
    },

    AVANTIS_ZERO_SLIPPAGE: new Set([
      "XAUUSD",
      "USDJPY",
      "GBPUSD",
      "EURUSD",
      "QQQUSD",
      "SPYUSD",
    ]),

    ASSET_MAPPING: {
      AAPL: {
        hyperliquid: "AAPL",
        lighter: "AAPL",
        ostium: "AAPL",
        avantis: "AAPL",
        category: "equities",
      },
      MSFT: {
        hyperliquid: "MSFT",
        lighter: "MSFT",
        ostium: "MSFT",
        avantis: "MSFT",
        category: "equities",
      },
      GOOG: {
        hyperliquid: "GOOGL",
        lighter: "GOOGL",
        ostium: "GOOG",
        avantis: "GOOG",
        category: "equities",
      },
      AMZN: {
        hyperliquid: "AMZN",
        lighter: "AMZN",
        ostium: "AMZN",
        avantis: "AMZN",
        category: "equities",
      },
      META: {
        hyperliquid: "META",
        lighter: "META",
        ostium: "META",
        avantis: "META",
        category: "equities",
      },
      TSLA: {
        hyperliquid: "TSLA",
        lighter: "TSLA",
        ostium: "TSLA",
        avantis: "TSLA",
        category: "equities",
      },
      NVDA: {
        hyperliquid: "NVDA",
        lighter: "NVDA",
        ostium: "NVDA",
        avantis: "NVDA",
        category: "equities",
      },
      SPY: {
        hyperliquid: "SPY",
        lighter: "SPY",
        ostium: "SPY",
        avantis: "SPYUSD",
        category: "indices",
      },
      QQQ: {
        hyperliquid: "QQQ",
        lighter: "QQQ",
        ostium: "QQQ",
        avantis: "QQQUSD",
        category: "indices",
      },
      GOLD: {
        hyperliquid: "PAXG",
        lighter: "XAU",
        ostium: "XAUUSD",
        avantis: "XAUUSD",
        category: "gold",
      },
      USDJPY: {
        hyperliquid: "USDJPY",
        lighter: "USDJPY",
        ostium: "USDJPY",
        avantis: "USDJPY",
        category: "forex_major",
      },
      GBPUSD: {
        hyperliquid: "GBPUSD",
        lighter: "GBPUSD",
        ostium: "GBPUSD",
        avantis: "GBPUSD",
        category: "forex_major",
      },
      EURUSD: {
        hyperliquid: "EURUSD",
        lighter: "EURUSD",
        ostium: "EURUSD",
        avantis: "EURUSD",
        category: "forex_major",
      },
    },

    toggleTheme() {
      this.isDark = !this.isDark;
      document.documentElement.classList.toggle("dark", this.isDark);
    },

    formatCurrency(v) {
      return "$" + Number(v).toLocaleString();
    },

    toggleAllSizes() {
      if (this.selectAllSizes) {
        this.selectedSizes = this.orderSizes.slice();
      } else {
        this.selectedSizes = [];
      }
    },

    clearResults() {
      this.results = {};
    },

    async downloadResults() {
      const dataStr = JSON.stringify(this.results, null, 2);
      const blob = new Blob([dataStr], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `dex_comparison_${new Date()
        .toISOString()
        .replace(/[:.]/g, "-")}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    },

    // Fetch orderbook from Hyperliquid
    async fetchHyperliquid(coin) {
      try {
        const res = await fetch("https://api.hyperliquid.xyz/info", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ type: "l2Book", coin }),
        });
        if (!res.ok) return null;
        const data = await res.json();
        const bids = data.levels[0] || [];
        const asks = data.levels[1] || [];
        if (!bids.length || !asks.length) return null;
        const best_bid = parseFloat(bids[0].px);
        const best_ask = parseFloat(asks[0].px);
        const mid_price = (best_bid + best_ask) / 2;
        const spread = best_ask - best_bid;
        const spread_bps = (spread / mid_price) * 10000;
        return { mid_price, best_bid, best_ask, spread_bps, bids, asks };
      } catch (e) {
        console.warn("Hyperliquid error", e);
        return null;
      }
    },

    // Fetch orderbook from Lighter
    async fetchLighter(symbol) {
      try {
        const url = `https://mainnet.zklighter.elliot.ai/api/v1/orderBookDetails?symbol=${encodeURIComponent(
          symbol
        )}`;
        const res = await fetch(url);
        if (!res.ok) return null;
        const data = await res.json();
        if (!data || !data.bids || !data.asks) return null;
        const bids = data.bids;
        const asks = data.asks;
        if (!bids.length || !asks.length) return null;
        const best_bid =
          typeof bids[0] === "object"
            ? parseFloat(bids[0].price)
            : parseFloat(bids[0][0]);
        const best_ask =
          typeof asks[0] === "object"
            ? parseFloat(asks[0].price)
            : parseFloat(asks[0][0]);
        const mid_price = (best_bid + best_ask) / 2;
        const spread = best_ask - best_bid;
        const spread_bps = (spread / mid_price) * 10000;
        return { mid_price, best_bid, best_ask, spread_bps, bids, asks };
      } catch (e) {
        console.warn("Lighter error", e);
        return null;
      }
    },

    // Ostium and Avantis simple data providers (from fee structures)
    getOstiumData(symbol, category) {
      const s = this.FEE_STRUCTURES.ostium;
      let opening_fee = s.crypto;
      if (category === "equities") opening_fee = s.stocks;
      else if (category === "indices") opening_fee = s.indices;
      else if (["forex_major", "forex_minor"].includes(category))
        opening_fee = s.forex;
      else if (category === "gold") opening_fee = s.gold;
      else if (category === "silver") opening_fee = s.silver;
      return {
        spread_bps: 3.0,
        opening_fee_bps: opening_fee,
        closing_fee_bps: s.closing,
        oracle_fee: s.oracle_fee,
        note: "Spread estimated",
      };
    },

    getAvantisData(symbol, category) {
      const s = this.FEE_STRUCTURES.avantis;
      let fees = s.crypto_major;
      if (category === "equities") fees = s.equities;
      else if (category === "indices") fees = s.indices;
      else if (category === "forex_major") fees = s.forex_major;
      else if (category === "forex_minor") fees = s.forex_minor;
      else if (category === "gold") fees = s.gold;
      else if (category === "silver") fees = s.silver;
      const zero = this.AVANTIS_ZERO_SLIPPAGE.has(symbol);
      return {
        spread_bps: zero ? 0.0 : 2.0,
        opening_fee_bps: fees.opening,
        closing_fee_bps: fees.closing,
        zero_slippage: zero,
        note: zero ? "Zero slippage" : "Fixed-fee",
      };
    },

    // Calculate execution cost (port of Python function)
    calculateExecutionCost(orderbook, orderSizeUsd, feeBps) {
      if (!orderbook || !orderbook.asks) return null;
      const asks = orderbook.asks;
      const mid_price = orderbook.mid_price;
      let remaining_usd = orderSizeUsd;
      let total_coins = 0;
      let total_cost = 0;
      for (const level of asks) {
        if (remaining_usd <= 0) break;
        let price = 0,
          size = 0;
        if (typeof level === "object" && (level.px || level.price)) {
          price = parseFloat(level.px || level.price || 0);
          size = parseFloat(level.sz || level.size || 0);
        } else if (Array.isArray(level)) {
          price = parseFloat(level[0]);
          size = parseFloat(level[1]);
        }
        if (!(price > 0) || !(size > 0)) continue;
        const max_coins = remaining_usd / price;
        const filled = Math.min(max_coins, size);
        const cost = filled * price;
        total_coins += filled;
        total_cost += cost;
        remaining_usd -= cost;
      }
      if (remaining_usd > 1) return null;
      if (total_coins === 0) return null;
      const avg_price = total_cost / total_coins;
      const slippage_bps = ((avg_price - mid_price) / mid_price) * 10000;
      const fee_dollars = total_cost * (feeBps / 10000);
      const total_bps = slippage_bps + feeBps;
      return {
        avg_price,
        slippage_bps,
        fee_bps: feeBps,
        fee_dollars: fee_dollars,
        total_cost_bps: total_bps,
      };
    },

    // Run comparison for selected assets & sizes
    async runComparison() {
      if (this.selectedAssets.length === 0)
        return alert("Pilih setidaknya 1 aset");
      if (this.selectedSizes.length === 0)
        return alert("Pilih setidaknya 1 ukuran order");
      this.running = true;
      this.results = {};
      for (const asset of this.selectedAssets) {
        const mapping = this.ASSET_MAPPING[asset];
        const category = mapping.category;
        // fetch orderbooks
        const hl = await this.fetchHyperliquid(mapping.hyperliquid).catch(
          () => null
        );
        const lt = await this.fetchLighter(mapping.lighter).catch(() => null);
        const os = this.getOstiumData(mapping.ostium, category);
        const av = this.getAvantisData(mapping.avantis, category);
        const assetRes = {};
        for (const size of this.selectedSizes) {
          const entries = [];
          // Hyperliquid
          if (hl) {
            const exec = this.calculateExecutionCost(
              hl,
              size,
              this.FEE_STRUCTURES.hyperliquid.taker
            );
            if (exec) {
              entries.push(Object.assign({ dex: "Hyperliquid" }, exec));
            } else
              entries.push({
                dex: "Hyperliquid",
                note: "Insufficient liquidity",
              });
          }
          // Lighter
          if (lt) {
            const exec = this.calculateExecutionCost(
              lt,
              size,
              this.FEE_STRUCTURES.lighter.taker
            );
            if (exec) {
              entries.push(Object.assign({ dex: "Lighter" }, exec));
            } else
              entries.push({ dex: "Lighter", note: "Insufficient liquidity" });
          }
          // Ostium
          if (os) {
            const ref_price = (hl || lt)?.mid_price || null;
            const opening_fee = os.opening_fee_bps;
            const closing_fee = os.closing_fee_bps;
            const spread = os.spread_bps;
            const total_bps = spread + opening_fee;
            const fee_dollars = size * (opening_fee / 10000) + os.oracle_fee;
            entries.push({
              dex: "Ostium",
              avg_price: ref_price,
              spread_bps: spread,
              opening_fee_bps: opening_fee,
              closing_fee_bps: closing_fee,
              fee_dollars,
              total_bps,
            });
          }
          // Avantis
          if (av) {
            const opening_fee = av.opening_fee_bps;
            const closing_fee = av.closing_fee_bps;
            const spread = av.spread_bps;
            const total_bps = spread + opening_fee;
            const fee_dollars = size * (opening_fee / 10000);
            entries.push({
              dex: "Avantis",
              avg_price: null,
              spread_bps: spread,
              opening_fee_bps: opening_fee,
              closing_fee_bps: closing_fee,
              fee_dollars,
              total_bps,
              note: av.note,
            });
          }
          assetRes[size] = entries;
        }
        this.results[asset] = assetRes;
      }
      this.running = false;
    },
  }));
});
