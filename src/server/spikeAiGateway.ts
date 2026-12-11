import crypto from 'crypto';
import { GoogleGenAI, Type } from '@google/genai';

// ============================================================
// SPIKE AI COMPUTE GATEWAY — MASTER SANDBOX ENGINE (ISOLATED)
// Strictly isolated in-memory sandbox for Master Wallet testing.
// Never mutates live mining DB, users, nodes, or Firestore.
// ============================================================

let gatewayGeminiClient: GoogleGenAI | null = null;

function getGatewayGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || !apiKey.trim()) {
    throw new Error('GEMINI_API_KEY is not configured in server environment (Settings > Secrets).');
  }
  if (!gatewayGeminiClient) {
    gatewayGeminiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return gatewayGeminiClient;
}

const DEFAULT_MODEL = 'gemini-4-hydrogen';
const FALLBACK_MODELS = ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'];

class GatewayUpstreamError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 503) {
    super(message);
    this.name = 'GatewayUpstreamError';
    this.statusCode = statusCode;
  }
}

function parseGeminiError(err: any): { code: number; message: string; retryable: boolean } {
  const raw = err?.message || String(err || 'Unknown AI error');
  let code = Number(err?.status || err?.code || 0);
  let msg = raw;

  try {
    if (typeof raw === 'string' && raw.trim().startsWith('{')) {
      const parsed = JSON.parse(raw);
      if (parsed?.error?.code) code = Number(parsed.error.code);
      if (parsed?.error?.message) msg = String(parsed.error.message);
    }
  } catch {}

  const lower = msg.toLowerCase();
  const is503 = code === 503 || lower.includes('high demand') || lower.includes('unavailable') || lower.includes('overloaded');
  const is429 = code === 429 || lower.includes('resource_exhausted') || lower.includes('quota');
  const isAuth = code === 401 || code === 403 || lower.includes('api_key_invalid') || lower.includes('permission_denied');

  if (is503) {
    return {
      code: 503,
      message:
        'Gemini AI servers are temporarily experiencing high demand (503). Zero sandbox SPK credits were deducted — please try again in a few seconds.',
      retryable: true,
    };
  }
  if (is429) {
    return {
      code: 429,
      message:
        'Gemini API rate/quota limit reached (429). Check or upgrade your key in Settings > Secrets, or retry shortly.',
      retryable: false,
    };
  }
  if (isAuth) {
    return {
      code: 403,
      message: 'Gemini API key was rejected (403). Please verify your GEMINI_API_KEY in Settings > Secrets.',
      retryable: false,
    };
  }
  return { code: code || 502, message: msg, retryable: code >= 500 };
}

let primaryModelCooldownUntil = 0;
const PRIMARY_COOLDOWN_MS = 3 * 60 * 1000; // 3 minutes cooldown if primary hits 503 high demand

function safeParseModelJson<T = any>(rawText: string): T {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start !== -1 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1)) as T;
    }
    throw new GatewayUpstreamError('AI model returned malformed JSON. Zero SPK credits deducted — please retry.', 502);
  }
}

async function generateContentWithRetry(
  ai: GoogleGenAI,
  request: { contents: any; config?: any }
): Promise<{ text: string; modelUsed: string }> {
  let lastParsed = { code: 503, message: 'AI model unavailable.', retryable: true };
  const primaryCoolingDown = Date.now() < primaryModelCooldownUntil;
  const attempts: { model: string; delayMs: number }[] = primaryCoolingDown
    ? [
        { model: FALLBACK_MODELS[1], delayMs: 0 },
        { model: FALLBACK_MODELS[1], delayMs: 700 },
        { model: FALLBACK_MODELS[0], delayMs: 900 },
      ]
    : [
        { model: FALLBACK_MODELS[0], delayMs: 0 },
        { model: FALLBACK_MODELS[1], delayMs: 200 },
        { model: FALLBACK_MODELS[1], delayMs: 800 },
      ];

  for (const step of attempts) {
    if (step.delayMs > 0) {
      await new Promise((r) => setTimeout(r, step.delayMs));
    }
    try {
      const response = await ai.models.generateContent({
        model: step.model,
        contents: request.contents,
        config: request.config,
      });
      const text = (response.text ?? '').trim();
      if (text) {
        if (step.model === FALLBACK_MODELS[0]) {
          primaryModelCooldownUntil = 0;
        }
        return { text, modelUsed: step.model };
      }
      lastParsed = { code: 502, message: 'AI model returned an empty response.', retryable: true };
    } catch (err: any) {
      lastParsed = parseGeminiError(err);
      if (step.model === FALLBACK_MODELS[0] && lastParsed.code === 503) {
        primaryModelCooldownUntil = Date.now() + PRIMARY_COOLDOWN_MS;
      }
      if (!lastParsed.retryable) {
        throw new GatewayUpstreamError(lastParsed.message, lastParsed.code);
      }
    }
  }

  throw new GatewayUpstreamError(lastParsed.message, lastParsed.code || 503);
}

export const ALLOWED_CHAINS: Record<string, { id: string; name: string; explorer: string }> = {
  '56': { id: '56', name: 'BNB Smart Chain (BSC)', explorer: 'https://bscscan.com/token/' },
  '1': { id: '1', name: 'Ethereum Mainnet', explorer: 'https://etherscan.io/token/' },
  '8453': { id: '8453', name: 'Base Mainnet', explorer: 'https://basescan.org/token/' },
  '137': { id: '137', name: 'Polygon PoS', explorer: 'https://polygonscan.com/token/' },
  '42161': { id: '42161', name: 'Arbitrum One', explorer: 'https://arbiscan.io/token/' },
};

export interface SandboxApiKey {
  id: string;
  label: string;
  keyHash: string;
  maskedKey: string;
  createdAt: string;
  lastUsedAt: string | null;
  callsCount: number;
  active: boolean;
}

export interface SandboxUsageLog {
  id: string;
  tool: 'shield-ai' | 'trade-ai' | 'compute-api' | 'creator-ai';
  summary: string;
  model: string;
  spkCost: number;
  spkBurned: number;
  spkTreasury: number;
  latencyMs: number;
  timestamp: string;
}

interface MasterSandboxState {
  ownerAddress: string;
  creditBalanceSpk: number;
  totalSpentSpk: number;
  totalBurnedSpk: number;
  totalTreasurySpk: number;
  totalCalls: number;
  apiKeys: SandboxApiKey[];
  usageLogs: SandboxUsageLog[];
}

const INITIAL_SANDBOX_CREDITS = 500;
const BURN_RATIO = 0.5; // 50% burned, 50% compute treasury

const sandboxStore = new Map<string, MasterSandboxState>();

function getOrInitSandbox(ownerAddress: string): MasterSandboxState {
  const norm = ownerAddress.trim().toLowerCase();
  let state = sandboxStore.get(norm);
  if (!state) {
    state = {
      ownerAddress: norm,
      creditBalanceSpk: INITIAL_SANDBOX_CREDITS,
      totalSpentSpk: 0,
      totalBurnedSpk: 0,
      totalTreasurySpk: 0,
      totalCalls: 0,
      apiKeys: [],
      usageLogs: [],
    };
    sandboxStore.set(norm, state);
  }
  return state;
}

export function getSandboxStatus(ownerAddress: string) {
  const state = getOrInitSandbox(ownerAddress);
  return {
    ownerAddress: state.ownerAddress,
    creditBalanceSpk: Number(state.creditBalanceSpk.toFixed(4)),
    totalSpentSpk: Number(state.totalSpentSpk.toFixed(4)),
    totalBurnedSpk: Number(state.totalBurnedSpk.toFixed(4)),
    totalTreasurySpk: Number(state.totalTreasurySpk.toFixed(4)),
    totalCalls: state.totalCalls,
    burnRatioPercent: Math.round(BURN_RATIO * 100),
    model: DEFAULT_MODEL,
    apiKeys: state.apiKeys.map(({ keyHash: _h, ...pub }) => pub),
    usageLogs: state.usageLogs.slice(0, 30),
  };
}

export function topUpSandboxCredits(ownerAddress: string, amountSpk: number) {
  const state = getOrInitSandbox(ownerAddress);
  const safeAmount = Math.min(Math.max(Number(amountSpk) || 0, 10), 10000);
  state.creditBalanceSpk = Number((state.creditBalanceSpk + safeAmount).toFixed(4));
  return getSandboxStatus(ownerAddress);
}

export function resetSandboxState(ownerAddress: string) {
  const norm = ownerAddress.trim().toLowerCase();
  sandboxStore.delete(norm);
  return getSandboxStatus(norm);
}

function hashApiKey(rawKey: string): string {
  return crypto.createHash('sha256').update(rawKey).digest('hex');
}

export function createSandboxApiKey(ownerAddress: string, label: string): {
  rawKey: string;
  keyRecord: Omit<SandboxApiKey, 'keyHash'>;
} {
  const state = getOrInitSandbox(ownerAddress);
  if (state.apiKeys.filter((k) => k.active).length >= 5) {
    throw new Error('Sandbox limit reached: maximum 5 active API keys allowed.');
  }

  const cleanLabel = (label || 'Master Sandbox Key').trim().slice(0, 48);
  const randomSecret = crypto.randomBytes(24).toString('hex');
  const rawKey = `spk_master_${randomSecret}`;
  const maskedKey = `spk_master_${randomSecret.slice(0, 6)}••••••${randomSecret.slice(-4)}`;

  const record: SandboxApiKey = {
    id: `key_${crypto.randomBytes(6).toString('hex')}`,
    label: cleanLabel,
    keyHash: hashApiKey(rawKey),
    maskedKey,
    createdAt: new Date().toISOString(),
    lastUsedAt: null,
    callsCount: 0,
    active: true,
  };

  state.apiKeys.unshift(record);
  const { keyHash: _h, ...pub } = record;
  return { rawKey, keyRecord: pub };
}

export function revokeSandboxApiKey(ownerAddress: string, keyId: string): boolean {
  const state = getOrInitSandbox(ownerAddress);
  const found = state.apiKeys.find((k) => k.id === keyId);
  if (!found) return false;
  found.active = false;
  return true;
}

export function verifySandboxApiKey(rawKey: string): { ownerAddress: string; keyRecord: SandboxApiKey } | null {
  if (!rawKey || typeof rawKey !== 'string' || !rawKey.startsWith('spk_master_')) {
    return null;
  }
  const hashed = hashApiKey(rawKey.trim());
  const providedBuf = Buffer.from(hashed, 'hex');

  for (const [ownerAddress, state] of sandboxStore.entries()) {
    for (const key of state.apiKeys) {
      if (!key.active) continue;
      const storedBuf = Buffer.from(key.keyHash, 'hex');
      if (storedBuf.length === providedBuf.length && crypto.timingSafeEqual(storedBuf, providedBuf)) {
        return { ownerAddress, keyRecord: key };
      }
    }
  }
  return null;
}

function recordSandboxUsage(
  ownerAddress: string,
  tool: SandboxUsageLog['tool'],
  summary: string,
  spkCost: number,
  latencyMs: number,
  modelUsed: string = DEFAULT_MODEL
): SandboxUsageLog {
  const state = getOrInitSandbox(ownerAddress);
  if (state.creditBalanceSpk < spkCost) {
    throw new Error(
      `Insufficient sandbox SPK credits (need ${spkCost} SPK, available ${state.creditBalanceSpk.toFixed(2)} SPK). Use Top-Up Sandbox Credits to continue testing.`
    );
  }

  const spkBurned = Number((spkCost * BURN_RATIO).toFixed(4));
  const spkTreasury = Number((spkCost - spkBurned).toFixed(4));

  state.creditBalanceSpk = Number(Math.max(0, state.creditBalanceSpk - spkCost).toFixed(4));
  state.totalSpentSpk = Number((state.totalSpentSpk + spkCost).toFixed(4));
  state.totalBurnedSpk = Number((state.totalBurnedSpk + spkBurned).toFixed(4));
  state.totalTreasurySpk = Number((state.totalTreasurySpk + spkTreasury).toFixed(4));
  state.totalCalls += 1;

  const entry: SandboxUsageLog = {
    id: `call_${crypto.randomBytes(5).toString('hex')}`,
    tool,
    summary: summary.slice(0, 110),
    model: modelUsed,
    spkCost,
    spkBurned,
    spkTreasury,
    latencyMs,
    timestamp: new Date().toISOString(),
  };

  state.usageLogs.unshift(entry);
  if (state.usageLogs.length > 50) {
    state.usageLogs.length = 50;
  }
  return entry;
}

async function fetchJsonWithTimeout(url: string, timeoutMs = 6500): Promise<any | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// ============================================================
// 1. SPIKE SHIELD AI — ON-CHAIN CONTRACT & TOKEN SAFETY AUDITOR
// ============================================================
export async function runShieldContractAudit(params: {
  ownerAddress: string;
  contractAddress: string;
  chainId: string;
  language: 'en' | 'hi';
}) {
  const startedAt = Date.now();
  const cleanAddr = (params.contractAddress || '').trim().toLowerCase();
  if (!/^0x[a-f0-9]{40}$/.test(cleanAddr)) {
    throw new Error('Invalid EVM contract address. Please provide a valid 42-character 0x address.');
  }

  const chain = ALLOWED_CHAINS[params.chainId] || ALLOWED_CHAINS['56'];
  const state = getOrInitSandbox(params.ownerAddress);
  const spkCost = 0.25;
  if (state.creditBalanceSpk < spkCost) {
    throw new Error('Insufficient sandbox SPK credits. Click Top-Up Sandbox Credits to continue testing.');
  }

  // Strictly allowlisted external read-only public APIs
  const [goPlusRaw, dexRaw] = await Promise.all([
    fetchJsonWithTimeout(
      `https://api.gopluslabs.io/api/v1/token_security/${encodeURIComponent(chain.id)}?contract_addresses=${encodeURIComponent(cleanAddr)}`
    ),
    fetchJsonWithTimeout(
      `https://api.dexscreener.com/latest/dex/tokens/${encodeURIComponent(cleanAddr)}`
    ),
  ]);

  const gp = goPlusRaw?.result?.[cleanAddr] || null;
  const pairs: any[] = Array.isArray(dexRaw?.pairs) ? dexRaw.pairs : [];
  const topPair = pairs.sort((a, b) => Number(b?.liquidity?.usd || 0) - Number(a?.liquidity?.usd || 0))[0] || null;

  const onChainMetrics = {
    contractAddress: cleanAddr,
    chainName: chain.name,
    explorerUrl: `${chain.explorer}${cleanAddr}`,
    tokenName: gp?.token_name || topPair?.baseToken?.name || 'Unknown Token',
    tokenSymbol: gp?.token_symbol || topPair?.baseToken?.symbol || 'TOKEN',
    priceUsd: topPair?.priceUsd ? Number(topPair.priceUsd) : null,
    liquidityUsd: topPair?.liquidity?.usd ? Number(topPair.liquidity.usd) : null,
    volume24hUsd: topPair?.volume?.h24 ? Number(topPair.volume.h24) : null,
    fdvUsd: topPair?.fdv ? Number(topPair.fdv) : null,
    dexName: topPair?.dexId || null,
    holderCount: gp?.holder_count ? Number(gp.holder_count) : null,
    buyTaxPercent: gp?.buy_tax !== undefined && gp?.buy_tax !== '' ? Number((Number(gp.buy_tax) * 100).toFixed(2)) : null,
    sellTaxPercent: gp?.sell_tax !== undefined && gp?.sell_tax !== '' ? Number((Number(gp.sell_tax) * 100).toFixed(2)) : null,
    isOpenSource: gp?.is_open_source === '1' ? true : gp?.is_open_source === '0' ? false : null,
    isHoneypot: gp?.is_honeypot === '1' ? true : gp?.is_honeypot === '0' ? false : null,
    isProxy: gp?.is_proxy === '1' ? true : gp?.is_proxy === '0' ? false : null,
    isMintable: gp?.is_mintable === '1' ? true : gp?.is_mintable === '0' ? false : null,
    canTakeBackOwnership: gp?.can_take_back_ownership === '1' ? true : gp?.can_take_back_ownership === '0' ? false : null,
    cannotSellAll: gp?.cannot_sell_all === '1' ? true : gp?.cannot_sell_all === '0' ? false : null,
    isBlacklisted: gp?.is_blacklisted === '1' ? true : gp?.is_blacklisted === '0' ? false : null,
    ownerAddress: gp?.owner_address || null,
    dataSourcesAvailable: {
      goPlus: Boolean(gp),
      dexScreener: Boolean(topPair),
    },
  };

  const ai = getGatewayGeminiClient();
  const langNote =
    params.language === 'hi'
      ? 'Write executiveSummary, keyFindings, redFlags, safetyPositives, and traderAction in clean, professional Hinglish (Hindi in Latin script + clear Web3 terms).'
      : 'Write executiveSummary, keyFindings, redFlags, safetyPositives, and traderAction in crisp, institutional English.';

  const prompt = `Analyze the following real on-chain token telemetry fetched live from GoPlus Security & DexScreener for a Web3 investor.
Never fabricate metrics that are null — explicitly note if any data source returned unavailable.

LIVE ON-CHAIN TELEMETRY:
${JSON.stringify(onChainMetrics, null, 2)}

${langNote}`;

  const { text: rawText, modelUsed } = await generateContentWithRetry(ai, {
    contents: prompt,
    config: {
      systemInstruction:
        'You are SPIKE Shield AI, an institutional smart contract and DeFi security auditor. Provide factual, conservative, non-hype security assessments based strictly on the provided live on-chain telemetry.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          safetyScore: {
            type: Type.INTEGER,
            description: 'Overall safety score from 0 (critical scam/honeypot) to 100 (verified, deep liquidity, clean contract).',
          },
          riskLevel: {
            type: Type.STRING,
            description: 'One of: LOW RISK, MODERATE RISK, HIGH RISK, CRITICAL RISK',
          },
          executiveSummary: {
            type: Type.STRING,
            description: '2-3 concise sentences summarizing the contract security posture and liquidity health.',
          },
          redFlags: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: 'List of concrete risk flags observed from telemetry (empty if none found).',
          },
          safetyPositives: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: 'List of verified positive security or liquidity indicators.',
          },
          traderAction: {
            type: Type.STRING,
            description: 'Practical risk-management recommendation for a cautious Web3 participant.',
          },
        },
        required: ['safetyScore', 'riskLevel', 'executiveSummary', 'redFlags', 'safetyPositives', 'traderAction'],
      },
    },
  });

  const aiReport = safeParseModelJson(rawText);
  const latencyMs = Date.now() - startedAt;
  const usageLog = recordSandboxUsage(
    params.ownerAddress,
    'shield-ai',
    `Audit ${onChainMetrics.tokenSymbol} (${cleanAddr.slice(0, 8)}…${cleanAddr.slice(-4)}) on ${chain.name}`,
    spkCost,
    latencyMs,
    modelUsed
  );

  return {
    metrics: onChainMetrics,
    audit: aiReport,
    usage: usageLog,
    sandbox: getSandboxStatus(params.ownerAddress),
  };
}

// ============================================================
// 2. SPIKE TRADE AI — MARKET & CHART COPILOT (MULTIMODAL)
// ============================================================
const ALLOWED_TIMEFRAMES = new Set(['15m', '1h', '4h', '1d']);

export async function runTradeMarketCopilot(params: {
  ownerAddress: string;
  symbol: string;
  timeframe: string;
  language: 'en' | 'hi';
  userQuestion?: string;
  chartImageBase64?: string;
  chartImageMimeType?: string;
}) {
  const startedAt = Date.now();
  const cleanSymbol = (params.symbol || 'BTCUSDT').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!/^[A-Z0-9]{2,14}$/.test(cleanSymbol)) {
    throw new Error('Invalid market symbol. Examples: BTCUSDT, BNBUSDT, ETHUSDT, SOLUSDT, SPIKE.');
  }

  const tf = ALLOWED_TIMEFRAMES.has(params.timeframe) ? params.timeframe : '4h';
  const state = getOrInitSandbox(params.ownerAddress);
  const spkCost = 0.35;
  if (state.creditBalanceSpk < spkCost) {
    throw new Error('Insufficient sandbox SPK credits. Click Top-Up Sandbox Credits to continue testing.');
  }

  // Validate optional uploaded chart screenshot
  let imagePart: { inlineData: { mimeType: string; data: string } } | null = null;
  if (params.chartImageBase64) {
    const allowedMimes = new Set(['image/png', 'image/jpeg', 'image/webp']);
    const mime = (params.chartImageMimeType || '').toLowerCase();
    if (!allowedMimes.has(mime)) {
      throw new Error('Unsupported chart image format. Upload PNG, JPEG, or WEBP.');
    }
    const base64Clean = params.chartImageBase64.replace(/^data:image\/[a-z]+;base64,/, '');
    const byteSize = Math.ceil((base64Clean.length * 3) / 4);
    if (byteSize > 4 * 1024 * 1024) {
      throw new Error('Chart image exceeds 4 MB size limit.');
    }
    imagePart = {
      inlineData: {
        mimeType: mime,
        data: base64Clean,
      },
    };
  }

  // Fetch live market telemetry from allowlisted Binance or DexScreener (for SPIKE)
  let marketSnapshot: Record<string, any> = { symbol: cleanSymbol, timeframe: tf, source: 'Unavailable' };

  if (cleanSymbol === 'SPIKE' || cleanSymbol === 'SPIKEUSDT') {
    const dex = await fetchJsonWithTimeout(
      'https://api.dexscreener.com/latest/dex/tokens/0xc213905ac995bCC943c077b7918c8134094A9267'
    );
    const pair = dex?.pairs?.[0];
    if (pair) {
      marketSnapshot = {
        symbol: 'SPIKE/USDT',
        timeframe: tf,
        source: 'DexScreener BSC V3',
        lastPrice: Number(pair.priceUsd || 0),
        change24hPercent: Number(pair.priceChange?.h24 || 0),
        change6hPercent: Number(pair.priceChange?.h6 || 0),
        change1hPercent: Number(pair.priceChange?.h1 || 0),
        liquidityUsd: Number(pair.liquidity?.usd || 0),
        volume24hUsd: Number(pair.volume?.h24 || 0),
        txns24h: pair.txns?.h24 || null,
      };
    }
  } else {
    const binancePair = cleanSymbol.endsWith('USDT') ? cleanSymbol : `${cleanSymbol}USDT`;
    const [ticker, klines] = await Promise.all([
      fetchJsonWithTimeout(`https://api.binance.com/api/v3/ticker/24hr?symbol=${encodeURIComponent(binancePair)}`),
      fetchJsonWithTimeout(
        `https://api.binance.com/api/v3/klines?symbol=${encodeURIComponent(binancePair)}&interval=${encodeURIComponent(tf)}&limit=18`
      ),
    ]);

    if (ticker && ticker.lastPrice) {
      const candles = Array.isArray(klines)
        ? klines.slice(-12).map((k: any) => ({
            open: Number(k[1]),
            high: Number(k[2]),
            low: Number(k[3]),
            close: Number(k[4]),
            volume: Number(k[5]),
          }))
        : [];
      marketSnapshot = {
        symbol: binancePair,
        timeframe: tf,
        source: 'Binance Spot Live',
        lastPrice: Number(ticker.lastPrice),
        change24hPercent: Number(ticker.priceChangePercent),
        high24h: Number(ticker.highPrice),
        low24h: Number(ticker.lowPrice),
        quoteVolume24hUsd: Number(ticker.quoteVolume),
        recentCandles: candles,
      };
    }
  }

  const ai = getGatewayGeminiClient();
  const langNote =
    params.language === 'hi'
      ? 'Respond in crisp, professional Hinglish (Hindi in Latin script + clear trading terms).'
      : 'Respond in crisp, institutional English.';

  const userFocus = params.userQuestion?.trim()
    ? `\nSpecific trader question: ${params.userQuestion.trim().slice(0, 300)}`
    : '';

  const textPrompt = `Perform a structured educational technical market analysis based on this live spot data${imagePart ? ' AND the attached candlestick chart screenshot' : ''}.
Do not promise guaranteed profits; focus on observable structure, support/resistance levels, momentum, and invalidation risk.

LIVE MARKET TELEMETRY:
${JSON.stringify(marketSnapshot, null, 2)}${userFocus}

${langNote}`;

  const contents = imagePart ? { parts: [imagePart, { text: textPrompt }] } : textPrompt;

  const { text: rawText, modelUsed } = await generateContentWithRetry(ai, {
    contents,
    config: {
      systemInstruction:
        'You are SPIKE Trade AI, an institutional technical analysis copilot for crypto markets. Provide structured, balanced, educational market breakdowns grounded strictly in live data and chart structure.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          trendBias: {
            type: Type.STRING,
            description: 'One of: BULLISH, BEARISH, NEUTRAL / RANGE',
          },
          convictionLabel: {
            type: Type.STRING,
            description: 'One of: High Clarity, Moderate Structure, Mixed / Choppy',
          },
          summary: {
            type: Type.STRING,
            description: '2-3 sentence overview of current price structure and momentum.',
          },
          supportZones: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: '2-3 concrete key support price levels with brief context.',
          },
          resistanceZones: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: '2-3 concrete key resistance price levels with brief context.',
          },
          momentumRead: {
            type: Type.STRING,
            description: 'Analysis of volume, volatility, and candle momentum.',
          },
          riskNotes: {
            type: Type.STRING,
            description: 'Key invalidation level and risk-management note.',
          },
        },
        required: ['trendBias', 'convictionLabel', 'summary', 'supportZones', 'resistanceZones', 'momentumRead', 'riskNotes'],
      },
    },
  });

  const analysis = safeParseModelJson(rawText);
  const latencyMs = Date.now() - startedAt;
  const usageLog = recordSandboxUsage(
    params.ownerAddress,
    'trade-ai',
    `Market Copilot ${marketSnapshot.symbol} (${tf})${imagePart ? ' + Chart Image' : ''}`,
    spkCost,
    latencyMs,
    modelUsed
  );

  return {
    market: {
      symbol: marketSnapshot.symbol,
      timeframe: tf,
      source: marketSnapshot.source,
      lastPrice: marketSnapshot.lastPrice ?? null,
      change24hPercent: marketSnapshot.change24hPercent ?? null,
      high24h: marketSnapshot.high24h ?? null,
      low24h: marketSnapshot.low24h ?? null,
      volume24hUsd: marketSnapshot.quoteVolume24hUsd ?? marketSnapshot.volume24hUsd ?? null,
      analyzedImage: Boolean(imagePart),
    },
    analysis,
    usage: usageLog,
    sandbox: getSandboxStatus(params.ownerAddress),
  };
}

// ============================================================
// 3. SPIKE COMPUTE API — CRYPTO-NATIVE DEVELOPER COMPLETION
// ============================================================
export async function runDeveloperComputeCompletion(params: {
  ownerAddress: string;
  keyRecord?: SandboxApiKey;
  prompt: string;
  systemPrompt?: string;
}) {
  const startedAt = Date.now();
  const cleanPrompt = (params.prompt || '').trim();
  if (!cleanPrompt || cleanPrompt.length > 4000) {
    throw new Error('Prompt must be between 1 and 4,000 characters.');
  }

  const state = getOrInitSandbox(params.ownerAddress);
  const spkCost = 0.15;
  if (state.creditBalanceSpk < spkCost) {
    throw new Error('Insufficient sandbox SPK credits. Top-up sandbox credits to continue API testing.');
  }

  const ai = getGatewayGeminiClient();
  const { text: output, modelUsed } = await generateContentWithRetry(ai, {
    contents: cleanPrompt,
    config: {
      systemInstruction:
        (params.systemPrompt || '').trim().slice(0, 1200) ||
        'You are the SPIKE Compute API inference engine serving Web3 developers. Be concise, accurate, and directly actionable.',
    },
  });

  if (params.keyRecord) {
    params.keyRecord.callsCount += 1;
    params.keyRecord.lastUsedAt = new Date().toISOString();
  }

  const latencyMs = Date.now() - startedAt;
  const usageLog = recordSandboxUsage(
    params.ownerAddress,
    'compute-api',
    `API Completion (${cleanPrompt.slice(0, 48)}${cleanPrompt.length > 48 ? '…' : ''})`,
    spkCost,
    latencyMs,
    modelUsed
  );

  return {
    id: `spkcmpl_${crypto.randomBytes(6).toString('hex')}`,
    model: modelUsed,
    output,
    billing: {
      spkCost: usageLog.spkCost,
      spkBurned: usageLog.spkBurned,
      spkTreasury: usageLog.spkTreasury,
      remainingCreditsSpk: state.creditBalanceSpk,
    },
    latencyMs,
    usage: usageLog,
    sandbox: getSandboxStatus(params.ownerAddress),
  };
}

// ============================================================
// 4. SPIKE CREATOR AI — WEB3 MARKETING, THREADS & COPY STUDIO
// ============================================================
const CREATOR_FORMATS: Record<string, string> = {
  'x-thread': '5-tweet high-retention X (Twitter) thread with a strong hook, clear proof points, and CTA',
  'telegram-post': 'Structured Telegram community announcement with clean bullet highlights and clear action step',
  'investor-brief': 'Concise institutional investor pitch paragraph covering token utility, scarcity, and burn mechanics',
  'meme-concept': '3 viral crypto meme concepts with visual layout directions and punchy caption copy',
};

export async function runCreatorStudio(params: {
  ownerAddress: string;
  format: string;
  topic: string;
  tone: string;
  language: 'en' | 'hi';
}) {
  const startedAt = Date.now();
  const cleanTopic = (params.topic || '').trim();
  if (!cleanTopic || cleanTopic.length > 1000) {
    throw new Error('Please enter a topic or brief (up to 1,000 characters).');
  }

  const formatDesc = CREATOR_FORMATS[params.format] || CREATOR_FORMATS['x-thread'];
  const state = getOrInitSandbox(params.ownerAddress);
  const spkCost = 0.2;
  if (state.creditBalanceSpk < spkCost) {
    throw new Error('Insufficient sandbox SPK credits. Click Top-Up Sandbox Credits to continue testing.');
  }

  const ai = getGatewayGeminiClient();
  const langNote =
    params.language === 'hi'
      ? 'Write the output in natural, high-impact Hinglish (Hindi in Latin script + modern Web3 phrasing).'
      : 'Write the output in sharp, high-conversion English.';

  const { text: rawText, modelUsed } = await generateContentWithRetry(ai, {
    contents: `Create a ${formatDesc}.
Topic / Project Brief: ${cleanTopic}
Requested Tone: ${(params.tone || 'Institutional & Confident').slice(0, 60)}
${langNote}`,
    config: {
      systemInstruction:
        'You are SPIKE Creator AI, a specialist Web3 growth strategist and technical copywriter. Write sharp, credible, engaging crypto content without spammy fake guarantees.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          headline: { type: Type.STRING, description: 'Catchy primary title or opening hook.' },
          body: { type: Type.STRING, description: 'Full ready-to-publish formatted content.' },
          hashtags: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: '3-5 relevant Web3 hashtags.',
          },
          distributionTip: {
            type: Type.STRING,
            description: 'One short practical tip for maximizing engagement.',
          },
        },
        required: ['headline', 'body', 'hashtags', 'distributionTip'],
      },
    },
  });

  const draft = safeParseModelJson(rawText);
  const latencyMs = Date.now() - startedAt;
  const usageLog = recordSandboxUsage(
    params.ownerAddress,
    'creator-ai',
    `Creator Draft [${params.format}] — ${cleanTopic.slice(0, 42)}`,
    spkCost,
    latencyMs,
    modelUsed
  );

  return {
    draft,
    usage: usageLog,
    sandbox: getSandboxStatus(params.ownerAddress),
  };
}
