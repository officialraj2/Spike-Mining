import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  authenticateMasterWalletWithSignature,
  clearAdminSession,
  getAdminAuthHeaders,
} from '../../services/adminAuth';

export interface SpikeAIGatewayViewProps {
  isAdmin: boolean;
  isMasterUser: boolean;
  isMasterEligible: boolean;
  currentWallet: string;
  masterWalletAddresses?: string[];
  onUnlockAdmin: () => void;
  onNotify: (title: string, message: string, type?: 'success' | 'info' | 'warning' | 'error') => void;
}

type GatewayToolTab = 'shield' | 'trade' | 'compute' | 'creator';

interface SandboxApiKeyPub {
  id: string;
  label: string;
  maskedKey: string;
  createdAt: string;
  lastUsedAt: string | null;
  callsCount: number;
  active: boolean;
}

interface SandboxUsageLog {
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

interface SandboxStatus {
  ownerAddress: string;
  creditBalanceSpk: number;
  totalSpentSpk: number;
  totalBurnedSpk: number;
  totalTreasurySpk: number;
  totalCalls: number;
  burnRatioPercent: number;
  model: string;
  apiKeys: SandboxApiKeyPub[];
  usageLogs: SandboxUsageLog[];
}

interface ShieldAuditResult {
  metrics: {
    contractAddress: string;
    chainName: string;
    explorerUrl: string;
    tokenName: string;
    tokenSymbol: string;
    priceUsd: number | null;
    liquidityUsd: number | null;
    volume24hUsd: number | null;
    fdvUsd: number | null;
    dexName: string | null;
    holderCount: number | null;
    buyTaxPercent: number | null;
    sellTaxPercent: number | null;
    isOpenSource: boolean | null;
    isHoneypot: boolean | null;
    isProxy: boolean | null;
    isMintable: boolean | null;
    canTakeBackOwnership: boolean | null;
    cannotSellAll: boolean | null;
    isBlacklisted: boolean | null;
    dataSourcesAvailable: { goPlus: boolean; dexScreener: boolean };
  };
  audit: {
    safetyScore: number;
    riskLevel: string;
    executiveSummary: string;
    redFlags: string[];
    safetyPositives: string[];
    traderAction: string;
  };
  usage: SandboxUsageLog;
}

interface TradeCopilotResult {
  market: {
    symbol: string;
    timeframe: string;
    source: string;
    lastPrice: number | null;
    change24hPercent: number | null;
    high24h: number | null;
    low24h: number | null;
    volume24hUsd: number | null;
    analyzedImage: boolean;
  };
  analysis: {
    trendBias: string;
    convictionLabel: string;
    summary: string;
    supportZones: string[];
    resistanceZones: string[];
    momentumRead: string;
    riskNotes: string;
  };
  usage: SandboxUsageLog;
}

interface CreatorResult {
  draft: {
    headline: string;
    body: string;
    hashtags: string[];
    distributionTip: string;
  };
  usage: SandboxUsageLog;
}

const PRESET_CONTRACTS = [
  {
    label: 'SPIKE Token (BSC)',
    address: '0xc213905ac995bCC943c077b7918c8134094A9267',
    chainId: '56',
  },
  {
    label: 'BEP-20 USDT (BSC)',
    address: '0x55d398326f99059fF775485246999027B3197955',
    chainId: '56',
  },
  {
    label: 'WBNB (BSC)',
    address: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c',
    chainId: '56',
  },
];

const MARKET_PRESETS = ['BTCUSDT', 'BNBUSDT', 'ETHUSDT', 'SOLUSDT', 'SPIKE'];

const formatUsdCompact = (val: number | null | undefined): string => {
  if (val === null || val === undefined || !Number.isFinite(val)) return 'N/A';
  if (val >= 1_000_000_000) return `$${(val / 1_000_000_000).toFixed(2)}B`;
  if (val >= 1_000_000) return `$${(val / 1_000_000).toFixed(2)}M`;
  if (val >= 1_000) return `$${(val / 1_000).toFixed(2)}K`;
  if (val >= 1) return `$${val.toFixed(2)}`;
  return `$${val.toPrecision(4)}`;
};

const formatBoolLabel = (val: boolean | null, trueDanger = false): { text: string; tone: string } => {
  if (val === null) return { text: 'Unavailable', tone: 'text-slate-400' };
  if (val) {
    return trueDanger
      ? { text: 'Yes (Flagged)', tone: 'text-rose-400' }
      : { text: 'Verified Yes', tone: 'text-emerald-400' };
  }
  return trueDanger
    ? { text: 'No (Clean)', tone: 'text-emerald-400' }
    : { text: 'No', tone: 'text-amber-300' };
};

export const SpikeAIGatewayView: React.FC<SpikeAIGatewayViewProps> = ({
  isAdmin,
  isMasterUser,
  isMasterEligible,
  currentWallet,
  masterWalletAddresses,
  onUnlockAdmin,
  onNotify,
}) => {
  const hasBackendToken = Boolean(getAdminAuthHeaders().Authorization);
  const isVerifiedMaster = Boolean(isAdmin && isMasterUser && hasBackendToken);

  const [unlocking, setUnlocking] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);

  const [activeTool, setActiveTool] = useState<GatewayToolTab>('shield');
  const [language, setLanguage] = useState<'en' | 'hi'>('hi');

  const [sandbox, setSandbox] = useState<SandboxStatus | null>(null);
  const [loadingSandbox, setLoadingSandbox] = useState(false);
  const [sandboxError, setSandboxError] = useState<string | null>(null);

  // 1. Shield AI State
  const [contractAddress, setContractAddress] = useState('0xc213905ac995bCC943c077b7918c8134094A9267');
  const [chainId, setChainId] = useState('56');
  const [shieldLoading, setShieldLoading] = useState(false);
  const [shieldError, setShieldError] = useState<string | null>(null);
  const [shieldResult, setShieldResult] = useState<ShieldAuditResult | null>(null);

  // 2. Trade AI State
  const [tradeSymbol, setTradeSymbol] = useState('BTCUSDT');
  const [tradeTimeframe, setTradeTimeframe] = useState('4h');
  const [tradeQuestion, setTradeQuestion] = useState('');
  const [chartPreviewUrl, setChartPreviewUrl] = useState<string | null>(null);
  const [chartBase64, setChartBase64] = useState<string | null>(null);
  const [chartMimeType, setChartMimeType] = useState<string | null>(null);
  const [tradeLoading, setTradeLoading] = useState(false);
  const [tradeError, setTradeError] = useState<string | null>(null);
  const [tradeResult, setTradeResult] = useState<TradeCopilotResult | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // 3. Compute API State
  const [newKeyLabel, setNewKeyLabel] = useState('Master Test Bot Key');
  const [freshRawKey, setFreshRawKey] = useState<string | null>(null);
  const [creatingKey, setCreatingKey] = useState(false);
  const [playgroundPrompt, setPlaygroundPrompt] = useState(
    'Explain in 3 concise bullet points how a 50% buy-and-burn AI API credit model strengthens a 50M hard-cap BEP-20 token.'
  );
  const [playgroundKeyInput, setPlaygroundKeyInput] = useState('');
  const [playgroundLoading, setPlaygroundLoading] = useState(false);
  const [playgroundError, setPlaygroundError] = useState<string | null>(null);
  const [playgroundOutput, setPlaygroundOutput] = useState<{
    id: string;
    model: string;
    output: string;
    latencyMs: number;
    billing: { spkCost: number; spkBurned: number; spkTreasury: number };
  } | null>(null);
  const [snippetLang, setSnippetLang] = useState<'curl' | 'js' | 'python'>('curl');

  // 4. Creator AI State
  const [creatorFormat, setCreatorFormat] = useState('x-thread');
  const [creatorTone, setCreatorTone] = useState('Institutional & Confident');
  const [creatorTopic, setCreatorTopic] = useState(
    'SPIKE AI Compute Gateway launch: pay-per-query Web3 security audits & developer API credits powered by 50% SPIKE burn mechanics on BNB Smart Chain.'
  );
  const [creatorLoading, setCreatorLoading] = useState(false);
  const [creatorError, setCreatorError] = useState<string | null>(null);
  const [creatorResult, setCreatorResult] = useState<CreatorResult | null>(null);

  const handleSessionExpired = useCallback(() => {
    clearAdminSession();
    setUnlockError('Server restart ke baad Master Wallet backend session refresh karna zaroori hai. Neeche click karke re-sign karein.');
    onUnlockAdmin();
  }, [onUnlockAdmin]);

  // Resilient JSON fetch helper: retries once on cold-start / proxy HTML responses and never throws raw "Unexpected token '<'"
  const gatewayFetchJson = useCallback(
    async (
      url: string,
      options: RequestInit = {},
      allowSessionExpireRedirect = true
    ): Promise<{ ok: boolean; status: number; data: any; sessionExpired?: boolean }> => {
      const attemptFetch = async (): Promise<Response> => {
        return fetch(url, {
          ...options,
          headers: {
            Accept: 'application/json',
            ...(options.headers || {}),
          },
        });
      };

      let res = await attemptFetch();
      let contentType = (res.headers.get('content-type') || '').toLowerCase();
      let rawText = await res.text();
      const looksHtml =
        !contentType.includes('application/json') &&
        (rawText.trimStart().startsWith('<') || res.status === 502 || res.status === 503 || res.status === 504);

      // Retry once after brief pause in case the backend server just woke up / restarted
      if (looksHtml) {
        await new Promise((r) => setTimeout(r, 1200));
        res = await attemptFetch();
        contentType = (res.headers.get('content-type') || '').toLowerCase();
        rawText = await res.text();
      }

      if (res.status === 401 && allowSessionExpireRedirect) {
        handleSessionExpired();
        return { ok: false, status: 401, data: null, sessionExpired: true };
      }

      const trimmed = rawText.trim();
      if (!trimmed) {
        throw new Error(`Empty response from AI Gateway server (HTTP ${res.status}). Please retry.`);
      }

      if (trimmed.startsWith('<')) {
        throw new Error(
          'AI Gateway backend returned HTML instead of JSON. Refresh the page on the live full-stack server (AI Hub requires the Node/Express backend, not static-only hosting) and re-sign with your Master Wallet.'
        );
      }

      let parsed: any;
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        throw new Error(`Unexpected response from AI Gateway (HTTP ${res.status}). Please refresh and retry.`);
      }

      return { ok: res.ok, status: res.status, data: parsed };
    },
    [handleSessionExpired]
  );

  const loadSandboxStatus = useCallback(async () => {
    if (!isVerifiedMaster) return;
    setLoadingSandbox(true);
    setSandboxError(null);
    try {
      const { ok, data, sessionExpired } = await gatewayFetchJson('/api/ai-gateway/status', {
        headers: { ...getAdminAuthHeaders() },
      });
      if (sessionExpired) return;
      if (!ok || !data?.success) {
        throw new Error(data?.error || 'Could not load Master AI Gateway sandbox.');
      }
      setSandbox(data.sandbox);
    } catch (err: any) {
      setSandboxError(err?.message || 'Failed to reach AI Gateway backend.');
    } finally {
      setLoadingSandbox(false);
    }
  }, [isVerifiedMaster, gatewayFetchJson]);

  useEffect(() => {
    if (isVerifiedMaster) {
      loadSandboxStatus();
    }
  }, [isVerifiedMaster, loadSandboxStatus]);

  const handleUnlockMaster = async () => {
    setUnlocking(true);
    setUnlockError(null);
    try {
      const res = await authenticateMasterWalletWithSignature(masterWalletAddresses);
      if (!res.success) {
        setUnlockError(res.error || 'Master Wallet verification failed.');
        return;
      }
      if (!res.session?.token || res.session.mode !== 'backend') {
        clearAdminSession();
        setUnlockError(
          'AI Compute Hub requires the live Express backend server. Please open it on the full-stack app server (not static-only hosting) and sign again.'
        );
        return;
      }
      onUnlockAdmin();
      onNotify('Master Sandbox Unlocked', 'SPIKE AI Compute Hub is now active for your Master Wallet.', 'success');
    } catch (err: any) {
      setUnlockError(err?.message || 'Signature verification failed.');
    } finally {
      setUnlocking(false);
    }
  };

  const handleCopy = (text: string, label: string) => {
    navigator.clipboard.writeText(text).then(
      () => onNotify('Copied', `${label} copied to clipboard.`, 'info'),
      () => onNotify('Copy Failed', 'Please select and copy manually.', 'warning')
    );
  };

  const handleTopUpSandbox = async () => {
    try {
      const { ok, data, sessionExpired } = await gatewayFetchJson('/api/ai-gateway/credits/topup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAdminAuthHeaders() },
        body: JSON.stringify({ amountSpk: 250 }),
      });
      if (sessionExpired) return;
      if (!ok || !data?.success) throw new Error(data?.error || 'Top-up failed');
      setSandbox(data.sandbox);
      onNotify('Sandbox Credits Added', '+250.00 virtual test SPK added to your isolated sandbox.', 'success');
    } catch (err: any) {
      onNotify('Top-Up Failed', err?.message || 'Unable to add sandbox credits.', 'error');
    }
  };

  const handleResetSandbox = async () => {
    try {
      const { ok, data, sessionExpired } = await gatewayFetchJson('/api/ai-gateway/sandbox/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAdminAuthHeaders() },
      });
      if (sessionExpired) return;
      if (!ok || !data?.success) throw new Error(data?.error || 'Reset failed');
      setSandbox(data.sandbox);
      setFreshRawKey(null);
      setPlaygroundKeyInput('');
      setShieldResult(null);
      setTradeResult(null);
      setPlaygroundOutput(null);
      setCreatorResult(null);
      onNotify('Sandbox Reset', 'Isolated Master sandbox credits, keys, and logs reset cleanly.', 'info');
    } catch (err: any) {
      onNotify('Reset Failed', err?.message || 'Unable to reset sandbox.', 'error');
    }
  };

  const handleRunShieldAudit = async (e: React.FormEvent) => {
    e.preventDefault();
    setShieldLoading(true);
    setShieldError(null);
    try {
      const { ok, data, sessionExpired } = await gatewayFetchJson('/api/ai-gateway/shield-audit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAdminAuthHeaders() },
        body: JSON.stringify({ contractAddress, chainId, language }),
      });
      if (sessionExpired) return;
      if (!ok || !data?.success) {
        throw new Error(data?.error || 'Contract audit failed.');
      }
      setShieldResult(data);
      if (data.sandbox) setSandbox(data.sandbox);
    } catch (err: any) {
      setShieldError(err?.message || 'Failed to run SPIKE Shield AI audit.');
    } finally {
      setShieldLoading(false);
    }
  };

  const handleChartFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setTradeError('Please upload a PNG, JPEG, or WEBP chart screenshot.');
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      setTradeError('Chart screenshot must be smaller than 4 MB.');
      return;
    }
    setTradeError(null);
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      setChartPreviewUrl(dataUrl);
      setChartBase64(dataUrl);
      setChartMimeType(file.type);
    };
    reader.readAsDataURL(file);
  };

  const handleClearChartImage = () => {
    setChartPreviewUrl(null);
    setChartBase64(null);
    setChartMimeType(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleRunTradeCopilot = async (e: React.FormEvent) => {
    e.preventDefault();
    setTradeLoading(true);
    setTradeError(null);
    try {
      const { ok, data, sessionExpired } = await gatewayFetchJson('/api/ai-gateway/trade-copilot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAdminAuthHeaders() },
        body: JSON.stringify({
          symbol: tradeSymbol,
          timeframe: tradeTimeframe,
          language,
          userQuestion: tradeQuestion,
          chartImageBase64: chartBase64 || undefined,
          chartImageMimeType: chartMimeType || undefined,
        }),
      });
      if (sessionExpired) return;
      if (!ok || !data?.success) {
        throw new Error(data?.error || 'Market analysis failed.');
      }
      setTradeResult(data);
      if (data.sandbox) setSandbox(data.sandbox);
    } catch (err: any) {
      setTradeError(err?.message || 'Failed to run SPIKE Trade AI.');
    } finally {
      setTradeLoading(false);
    }
  };

  const handleCreateSandboxKey = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingKey(true);
    try {
      const { ok, data, sessionExpired } = await gatewayFetchJson('/api/ai-gateway/keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAdminAuthHeaders() },
        body: JSON.stringify({ label: newKeyLabel }),
      });
      if (sessionExpired) return;
      if (!ok || !data?.success) throw new Error(data?.error || 'Failed to generate key.');
      setFreshRawKey(data.rawKey);
      setPlaygroundKeyInput(data.rawKey);
      if (data.sandbox) setSandbox(data.sandbox);
      onNotify('Sandbox API Key Created', 'Copy and test your Master sandbox key in the playground below.', 'success');
    } catch (err: any) {
      onNotify('Key Creation Failed', err?.message || 'Could not create API key.', 'error');
    } finally {
      setCreatingKey(false);
    }
  };

  const handleRevokeSandboxKey = async (keyId: string) => {
    try {
      const { ok, data, sessionExpired } = await gatewayFetchJson(
        `/api/ai-gateway/keys/${encodeURIComponent(keyId)}`,
        {
          method: 'DELETE',
          headers: { ...getAdminAuthHeaders() },
        }
      );
      if (sessionExpired) return;
      if (!ok || !data?.success) throw new Error(data?.error || 'Revoke failed.');
      if (data.sandbox) setSandbox(data.sandbox);
      onNotify('Key Revoked', 'Sandbox API key has been disabled immediately.', 'info');
    } catch (err: any) {
      onNotify('Revoke Failed', err?.message || 'Could not revoke key.', 'error');
    }
  };

  const handleRunApiPlayground = async (e: React.FormEvent) => {
    e.preventDefault();
    setPlaygroundLoading(true);
    setPlaygroundError(null);
    try {
      const usingApiKey = playgroundKeyInput.trim().startsWith('spk_master_');
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (usingApiKey) {
        headers['x-spike-api-key'] = playgroundKeyInput.trim();
      } else {
        Object.assign(headers, getAdminAuthHeaders());
      }

      const { ok, data, sessionExpired } = await gatewayFetchJson(
        '/api/ai-gateway/v1/completions',
        {
          method: 'POST',
          headers,
          body: JSON.stringify({ prompt: playgroundPrompt }),
        },
        !usingApiKey
      );
      if (sessionExpired) return;
      if (!ok || !data?.success) {
        throw new Error(data?.error || 'Compute API call failed.');
      }
      setPlaygroundOutput(data);
      if (data.sandbox) setSandbox(data.sandbox);
    } catch (err: any) {
      setPlaygroundError(err?.message || 'Compute API request failed.');
    } finally {
      setPlaygroundLoading(false);
    }
  };

  const handleRunCreatorStudio = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatorLoading(true);
    setCreatorError(null);
    try {
      const { ok, data, sessionExpired } = await gatewayFetchJson('/api/ai-gateway/creator-studio', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAdminAuthHeaders() },
        body: JSON.stringify({
          format: creatorFormat,
          tone: creatorTone,
          topic: creatorTopic,
          language,
        }),
      });
      if (sessionExpired) return;
      if (!ok || !data?.success) {
        throw new Error(data?.error || 'Creator draft generation failed.');
      }
      setCreatorResult(data);
      if (data.sandbox) setSandbox(data.sandbox);
    } catch (err: any) {
      setCreatorError(err?.message || 'Failed to generate content draft.');
    } finally {
      setCreatorLoading(false);
    }
  };

  // ============================================================
  // STRICT MASTER WALLET ACCESS GATE (NON-MASTER USERS BLOCKED)
  // ============================================================
  if (!isVerifiedMaster) {
    return (
      <section className="max-w-3xl mx-auto py-10 space-y-6">
        <div className="rounded-3xl bg-[#071525] border border-[#D4AF37]/40 p-8 sm:p-10 space-y-6">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-[#fde68a]">
              <span>Master Wallet Isolated Sandbox</span>
              <span aria-hidden="true" className="text-slate-600">·</span>
              <span className="text-slate-400">Private Pre-Launch Lab</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold font-headline text-[#f8fafc] tracking-tight [text-wrap:balance]">
              SPIKE AI Compute Gateway
            </h1>
            <p className="text-sm sm:text-[15px] text-[#a9bdd6] leading-relaxed">
              This module is currently restricted exclusively to the authorized Master Wallet for isolated testing. Live miners, user balances, and Firestore records remain completely untouched.
            </p>
          </div>

          {!isMasterEligible ? (
            <div className="p-4 rounded-xl bg-rose-950/35 border border-rose-500/35 text-sm text-rose-200">
              Connected wallet <span className="font-mono">{currentWallet || 'Not Connected'}</span> is not authorized for the Master AI Sandbox.
            </div>
          ) : (
            <div className="space-y-4">
              <div className="text-xs font-mono text-slate-400">
                Detected Master Wallet: <span className="text-[#7df4ff]">{currentWallet}</span>
              </div>
              {unlockError && (
                <div className="p-4 rounded-xl bg-rose-950/40 border border-rose-500/40 text-sm text-rose-200">
                  {unlockError}
                </div>
              )}
              <button
                type="button"
                disabled={unlocking}
                onClick={handleUnlockMaster}
                className="px-6 py-3 rounded-xl bg-gradient-to-r from-[#fde68a] via-[#D4AF37] to-[#f59e0b] text-[#051424] font-headline font-bold text-sm hover:brightness-110 transition-all cursor-pointer disabled:opacity-60 whitespace-nowrap"
              >
                {unlocking ? 'Verifying Master Signature...' : 'Sign with Master Wallet to Unlock AI Sandbox'}
              </button>
            </div>
          )}
        </div>
      </section>
    );
  }

  const originUrl = typeof window !== 'undefined' ? window.location.origin : 'https://spikenodes.com';
  const sampleKeyForSnippet = freshRawKey || playgroundKeyInput.trim() || 'spk_master_YOUR_SANDBOX_KEY';

  const codeSnippets: Record<'curl' | 'js' | 'python', string> = {
    curl: `curl -X POST "${originUrl}/api/ai-gateway/v1/completions" \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer ${sampleKeyForSnippet}" \\
  -d '{
    "prompt": "Summarize BSC liquidity risks for new BEP-20 tokens in 3 bullets."
  }'`,
    js: `const response = await fetch("${originUrl}/api/ai-gateway/v1/completions", {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "Authorization": "Bearer ${sampleKeyForSnippet}"
  },
  body: JSON.stringify({
    prompt: "Summarize BSC liquidity risks for new BEP-20 tokens in 3 bullets."
  })
});
const data = await response.json();
console.log(data.output, data.billing);`,
    python: `import requests

res = requests.post(
    "${originUrl}/api/ai-gateway/v1/completions",
    headers={
        "Content-Type": "application/json",
        "Authorization": "Bearer ${sampleKeyForSnippet}",
    },
    json={"prompt": "Summarize BSC liquidity risks for new BEP-20 tokens in 3 bullets."},
)
print(res.json())`,
  };

  return (
    <section className="space-y-8 pb-10">
      {/* Top Workspace Header & Sandbox Action Bar */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-5 pb-6 border-b border-sky-200/10">
        <div className="space-y-2 max-w-3xl">
          <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
            <span className="text-[#fde68a] font-semibold">Master Wallet Only</span>
            <span aria-hidden="true" className="text-slate-600">·</span>
            <span className="text-[#7df4ff]">Isolated Sandbox</span>
            <span aria-hidden="true" className="text-slate-600">·</span>
            <span className="text-slate-400">Zero Live Server Impact</span>
          </div>
          <h1 className="text-2xl sm:text-4xl font-bold font-headline text-[#f8fafc] tracking-[-0.025em] [text-wrap:balance]">
            SPIKE AI Compute &amp; API Credit Gateway
          </h1>
          <p className="text-sm sm:text-[15px] text-[#9eb4ce] leading-relaxed">
            Test all four SPIKE token utility engines privately on your Master Wallet using virtual SPK credits and simulated 50% burn-per-query economics before public rollout.
          </p>
        </div>

        {/* Language Toggle + Sandbox Controls */}
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <div className="flex items-center gap-1 p-1 rounded-xl bg-[#071525] border border-[#1e324a]">
            <button
              type="button"
              onClick={() => setLanguage('hi')}
              className={`px-3 py-1.5 rounded-lg text-xs font-headline font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                language === 'hi'
                  ? 'bg-[#142a42] text-[#7df4ff]'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Hinglish
            </button>
            <button
              type="button"
              onClick={() => setLanguage('en')}
              className={`px-3 py-1.5 rounded-lg text-xs font-headline font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                language === 'en'
                  ? 'bg-[#142a42] text-[#7df4ff]'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              English
            </button>
          </div>

          <button
            type="button"
            onClick={handleTopUpSandbox}
            className="px-4 py-2 rounded-xl bg-[#0e2236] hover:bg-[#15314d] border border-[#7df4ff]/45 text-xs font-headline font-semibold text-[#e0f9ff] transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            +250 Test SPK
          </button>

          <button
            type="button"
            onClick={handleResetSandbox}
            className="px-3.5 py-2 rounded-xl bg-[#091829] hover:bg-[#122438] border border-[#1e324a] text-xs font-headline font-semibold text-slate-300 hover:text-white transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            Reset Sandbox
          </button>
        </div>
      </div>

      {sandboxError && (
        <div className="p-4 rounded-xl bg-rose-950/35 border border-rose-500/40 text-sm text-rose-200 flex items-center justify-between gap-4">
          <span>{sandboxError}</span>
          <button
            type="button"
            onClick={loadSandboxStatus}
            className="px-3 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-xs font-semibold text-rose-100 cursor-pointer whitespace-nowrap"
          >
            Retry
          </button>
        </div>
      )}

      {/* Sandbox Tokenomics & Credit Strip (Single-Elevation 4-Column KPI Row) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-5 rounded-2xl bg-[#071525] border border-[#00F0FF]/30 space-y-1">
          <div className="text-xs font-mono text-slate-400">Sandbox Credit Balance</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-[#7df4ff]">
            {loadingSandbox && !sandbox ? '—' : `${(sandbox?.creditBalanceSpk ?? 500).toFixed(2)} SPK`}
          </div>
          <div className="text-xs text-[#9eb4ce]">Virtual test credits · Live DB untouched</div>
        </div>

        <div className="p-5 rounded-2xl bg-[#071525] border border-[#D4AF37]/30 space-y-1">
          <div className="text-xs font-mono text-slate-400">Simulated SPK Burned (50%)</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-[#fde68a]">
            {loadingSandbox && !sandbox ? '—' : `${(sandbox?.totalBurnedSpk ?? 0).toFixed(3)} SPK`}
          </div>
          <div className="text-xs text-[#9eb4ce]">Deflationary supply sink preview</div>
        </div>

        <div className="p-5 rounded-2xl bg-[#071525] border border-emerald-400/25 space-y-1">
          <div className="text-xs font-mono text-slate-400">Compute Treasury Pool (50%)</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-emerald-300">
            {loadingSandbox && !sandbox ? '—' : `${(sandbox?.totalTreasurySpk ?? 0).toFixed(3)} SPK`}
          </div>
          <div className="text-xs text-[#9eb4ce]">Covers API inference &amp; GPU cost</div>
        </div>

        <div className="p-5 rounded-2xl bg-[#071525] border border-sky-200/15 space-y-1">
          <div className="text-xs font-mono text-slate-400">Sandbox Calls Executed</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-[#f8fafc]">
            {loadingSandbox && !sandbox ? '—' : sandbox?.totalCalls ?? 0}
          </div>
          <div className="text-xs text-[#9eb4ce]">
            Active Keys: {sandbox ? sandbox.apiKeys.filter((k) => k.active).length : 0} / 5
          </div>
        </div>
      </div>

      {/* Primary Module Switcher (Interactive Segmented Tabs) */}
      <div
        className="flex items-center gap-1.5 p-1.5 rounded-2xl bg-[#071525] border border-[#1e324a] overflow-x-auto"
        role="tablist"
        aria-label="SPIKE AI Gateway Modules"
      >
        {(
          [
            { id: 'shield', label: '01. Shield AI Auditor', cost: '0.25 SPK', icon: 'verified_user' },
            { id: 'trade', label: '02. Trade Chart Copilot', cost: '0.35 SPK', icon: 'candlestick_chart' },
            { id: 'compute', label: '03. Developer Compute API', cost: '0.15 SPK', icon: 'terminal' },
            { id: 'creator', label: '04. Web3 Creator Studio', cost: '0.20 SPK', icon: 'edit_note' },
          ] as { id: GatewayToolTab; label: string; cost: string; icon: string }[]
        ).map((tab) => {
          const isSelected = activeTool === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isSelected}
              onClick={() => setActiveTool(tab.id)}
              className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-[13px] font-headline font-semibold transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                isSelected
                  ? 'bg-[#142a42] text-[#e0f9ff] border border-[#7df4ff]/45'
                  : 'text-slate-400 hover:text-white border border-transparent'
              }`}
            >
              <span className="material-symbols-outlined text-[18px]">{tab.icon}</span>
              <span>{tab.label}</span>
              <span className="text-[11px] font-mono tabular-nums text-[#fde68a]/85">{tab.cost}</span>
            </button>
          );
        })}
      </div>

      {/* ============================================================
          MODULE 1: SPIKE SHIELD AI (CONTRACT & TOKEN SAFETY AUDITOR)
         ============================================================ */}
      {activeTool === 'shield' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Input Panel */}
          <form
            onSubmit={handleRunShieldAudit}
            className="lg:col-span-5 p-6 rounded-2xl bg-[#071525] border border-[#1e324a] space-y-5"
          >
            <div className="space-y-1">
              <h2 className="text-lg font-bold font-headline text-[#f8fafc]">
                SPIKE Shield AI — Contract Safety Auditor
              </h2>
              <p className="text-xs sm:text-[13px] text-[#9eb4ce] leading-relaxed">
                Pulls live security checks (GoPlus) + DEX liquidity (DexScreener) and generates an AI risk verdict.
              </p>
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-mono text-slate-300">Quick Test Presets</label>
              <div className="flex flex-wrap gap-2">
                {PRESET_CONTRACTS.map((preset) => (
                  <button
                    key={preset.address}
                    type="button"
                    onClick={() => {
                      setContractAddress(preset.address);
                      setChainId(preset.chainId);
                    }}
                    className="px-3 py-1.5 rounded-lg bg-[#0d1e33] hover:bg-[#142b45] border border-[#1e324a] text-xs font-medium text-[#d4e4fa] transition-colors cursor-pointer whitespace-nowrap"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <label htmlFor="shield-chain" className="block text-xs font-mono text-slate-300">
                Blockchain Network
              </label>
              <select
                id="shield-chain"
                value={chainId}
                onChange={(e) => setChainId(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#05101d] border border-[#1e324a] text-sm text-[#f8fafc] focus:outline-none focus:border-[#00F0FF]"
              >
                <option value="56">BNB Smart Chain (BSC)</option>
                <option value="1">Ethereum Mainnet</option>
                <option value="8453">Base Mainnet</option>
                <option value="137">Polygon PoS</option>
                <option value="42161">Arbitrum One</option>
              </select>
            </div>

            <div className="space-y-2">
              <label htmlFor="shield-contract" className="block text-xs font-mono text-slate-300">
                Token Contract Address (0x...)
              </label>
              <input
                id="shield-contract"
                type="text"
                value={contractAddress}
                onChange={(e) => setContractAddress(e.target.value)}
                placeholder="0x..."
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#05101d] border border-[#1e324a] text-sm font-mono text-[#f8fafc] placeholder-slate-500 focus:outline-none focus:border-[#00F0FF]"
              />
            </div>

            {shieldError && (
              <div className="p-3.5 rounded-xl bg-rose-950/35 border border-rose-500/40 text-xs text-rose-200">
                {shieldError}
              </div>
            )}

            <button
              type="submit"
              disabled={shieldLoading}
              className="w-full px-5 py-3 rounded-xl bg-gradient-to-r from-[#7df4ff] to-[#00F0FF] text-[#051424] font-headline font-bold text-sm hover:brightness-110 transition-all cursor-pointer disabled:opacity-60"
            >
              {shieldLoading ? 'Scanning On-Chain & Auditing...' : 'Run Security Audit (0.25 Test SPK)'}
            </button>
          </form>

          {/* Output Panel */}
          <div className="lg:col-span-7 p-6 rounded-2xl bg-[#071525] border border-[#1e324a] min-h-[380px]">
            {shieldLoading ? (
              <div className="space-y-4 animate-pulse">
                <div className="h-6 w-48 bg-[#12253a] rounded" />
                <div className="h-20 w-full bg-[#102033] rounded-xl" />
                <div className="grid grid-cols-3 gap-3">
                  <div className="h-16 bg-[#102033] rounded-xl" />
                  <div className="h-16 bg-[#102033] rounded-xl" />
                  <div className="h-16 bg-[#102033] rounded-xl" />
                </div>
                <div className="h-28 w-full bg-[#102033] rounded-xl" />
              </div>
            ) : !shieldResult ? (
              <div className="h-full flex flex-col items-start justify-center py-10 space-y-3">
                <h3 className="text-base font-semibold font-headline text-[#f8fafc]">
                  Ready for Live Smart Contract Inspection
                </h3>
                <p className="text-sm text-[#9eb4ce] max-w-lg leading-relaxed">
                  Select a preset (such as the official SPIKE contract) or paste any EVM token address on the left. SPIKE Shield AI will fetch live security flags, tax rates, and DEX liquidity depth before producing a structured audit report.
                </p>
              </div>
            ) : (
              <div className="space-y-6">
                {/* Report Header */}
                <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b border-sky-200/10">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-slate-400">
                      <span>{shieldResult.metrics.chainName}</span>
                      <span aria-hidden="true">·</span>
                      <span>{shieldResult.metrics.dexName || 'On-Chain Scan'}</span>
                      <span aria-hidden="true">·</span>
                      <a
                        href={shieldResult.metrics.explorerUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[#7df4ff] hover:underline"
                      >
                        View Explorer
                      </a>
                    </div>
                    <h3 className="text-xl font-bold font-headline text-[#f8fafc]">
                      {shieldResult.metrics.tokenName} ({shieldResult.metrics.tokenSymbol})
                    </h3>
                    <div className="text-xs font-mono text-slate-400 break-all">
                      {shieldResult.metrics.contractAddress}
                    </div>
                  </div>

                  <div className="text-right space-y-0.5">
                    <div className="text-xs font-mono text-slate-400">Safety Score</div>
                    <div
                      className={`text-3xl font-bold font-mono tabular-nums ${
                        shieldResult.audit.safetyScore >= 75
                          ? 'text-emerald-400'
                          : shieldResult.audit.safetyScore >= 45
                          ? 'text-amber-300'
                          : 'text-rose-400'
                      }`}
                    >
                      {shieldResult.audit.safetyScore}/100
                    </div>
                    <div className="text-xs font-mono font-semibold text-slate-200">
                      {shieldResult.audit.riskLevel}
                    </div>
                  </div>
                </div>

                {/* Live Market & Tax Telemetry Table */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pb-5 border-b border-sky-200/10 text-xs">
                  <div>
                    <div className="text-slate-400 font-mono">Price USD</div>
                    <div className="text-sm font-mono font-semibold text-white tabular-nums mt-0.5">
                      {formatUsdCompact(shieldResult.metrics.priceUsd)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-400 font-mono">Liquidity</div>
                    <div className="text-sm font-mono font-semibold text-[#7df4ff] tabular-nums mt-0.5">
                      {formatUsdCompact(shieldResult.metrics.liquidityUsd)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-400 font-mono">24h Volume</div>
                    <div className="text-sm font-mono font-semibold text-white tabular-nums mt-0.5">
                      {formatUsdCompact(shieldResult.metrics.volume24hUsd)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-400 font-mono">Buy / Sell Tax</div>
                    <div className="text-sm font-mono font-semibold text-[#fde68a] tabular-nums mt-0.5">
                      {shieldResult.metrics.buyTaxPercent !== null ? `${shieldResult.metrics.buyTaxPercent}%` : 'N/A'} /{' '}
                      {shieldResult.metrics.sellTaxPercent !== null ? `${shieldResult.metrics.sellTaxPercent}%` : 'N/A'}
                    </div>
                  </div>
                </div>

                {/* Contract Flag Checks */}
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-y-3 gap-x-4 pb-5 border-b border-sky-200/10 text-xs font-mono">
                  {[
                    { label: 'Honeypot', res: formatBoolLabel(shieldResult.metrics.isHoneypot, true) },
                    { label: 'Open Source', res: formatBoolLabel(shieldResult.metrics.isOpenSource, false) },
                    { label: 'Mintable', res: formatBoolLabel(shieldResult.metrics.isMintable, true) },
                    { label: 'Proxy Contract', res: formatBoolLabel(shieldResult.metrics.isProxy, true) },
                    { label: 'Sell Restriction', res: formatBoolLabel(shieldResult.metrics.cannotSellAll, true) },
                    { label: 'Blacklist Function', res: formatBoolLabel(shieldResult.metrics.isBlacklisted, true) },
                  ].map((item) => (
                    <div key={item.label} className="flex items-center justify-between gap-2">
                      <span className="text-slate-400">{item.label}</span>
                      <span className={`font-semibold ${item.res.tone}`}>{item.res.text}</span>
                    </div>
                  ))}
                </div>

                {/* AI Verdict */}
                <div className="space-y-4">
                  <div className="space-y-1">
                    <div className="text-xs font-mono text-[#7df4ff] font-semibold">Executive Audit Verdict</div>
                    <p className="text-sm text-[#e2eefb] leading-relaxed">{shieldResult.audit.executiveSummary}</p>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-5 pt-2">
                    <div className="space-y-2">
                      <div className="text-xs font-mono text-rose-300 font-semibold">Observed Risk Flags</div>
                      {shieldResult.audit.redFlags.length === 0 ? (
                        <p className="text-xs text-slate-400">No major red flags detected in live telemetry.</p>
                      ) : (
                        <ul className="space-y-1.5 text-xs text-[#d6e4f5] list-disc pl-4">
                          {shieldResult.audit.redFlags.map((flag, idx) => (
                            <li key={idx} className="leading-relaxed">{flag}</li>
                          ))}
                        </ul>
                      )}
                    </div>

                    <div className="space-y-2">
                      <div className="text-xs font-mono text-emerald-300 font-semibold">Verified Positives</div>
                      {shieldResult.audit.safetyPositives.length === 0 ? (
                        <p className="text-xs text-slate-400">Limited positive signals available from public APIs.</p>
                      ) : (
                        <ul className="space-y-1.5 text-xs text-[#d6e4f5] list-disc pl-4">
                          {shieldResult.audit.safetyPositives.map((pos, idx) => (
                            <li key={idx} className="leading-relaxed">{pos}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>

                  <div className="pt-3 border-t border-sky-200/10 space-y-1">
                    <div className="text-xs font-mono text-[#fde68a] font-semibold">Risk Management Guidance</div>
                    <p className="text-sm text-[#cbdcf0] leading-relaxed">{shieldResult.audit.traderAction}</p>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ============================================================
          MODULE 2: SPIKE TRADE AI (MARKET & CHART COPILOT)
         ============================================================ */}
      {activeTool === 'trade' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={handleRunTradeCopilot}
            className="lg:col-span-5 p-6 rounded-2xl bg-[#071525] border border-[#1e324a] space-y-5"
          >
            <div className="space-y-1">
              <h2 className="text-lg font-bold font-headline text-[#f8fafc]">
                SPIKE Trade AI — Market &amp; Chart Copilot
              </h2>
              <p className="text-xs sm:text-[13px] text-[#9eb4ce] leading-relaxed">
                Combines live spot candles with optional TradingView/DEX chart screenshots for structured technical breakdowns.
              </p>
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-mono text-slate-300">Quick Market Pairs</label>
              <div className="flex flex-wrap gap-2">
                {MARKET_PRESETS.map((sym) => (
                  <button
                    key={sym}
                    type="button"
                    onClick={() => setTradeSymbol(sym)}
                    className={`px-3 py-1.5 rounded-lg border text-xs font-mono font-semibold transition-colors cursor-pointer ${
                      tradeSymbol === sym
                        ? 'bg-[#142a42] border-[#7df4ff]/55 text-[#7df4ff]'
                        : 'bg-[#0d1e33] border-[#1e324a] text-slate-300 hover:text-white'
                    }`}
                  >
                    {sym}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label htmlFor="trade-symbol" className="block text-xs font-mono text-slate-300">
                  Symbol
                </label>
                <input
                  id="trade-symbol"
                  type="text"
                  value={tradeSymbol}
                  onChange={(e) => setTradeSymbol(e.target.value.toUpperCase())}
                  placeholder="BTCUSDT"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#05101d] border border-[#1e324a] text-sm font-mono text-[#f8fafc] focus:outline-none focus:border-[#00F0FF]"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="trade-tf" className="block text-xs font-mono text-slate-300">
                  Timeframe
                </label>
                <select
                  id="trade-tf"
                  value={tradeTimeframe}
                  onChange={(e) => setTradeTimeframe(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#05101d] border border-[#1e324a] text-sm font-mono text-[#f8fafc] focus:outline-none focus:border-[#00F0FF]"
                >
                  <option value="15m">15m</option>
                  <option value="1h">1H</option>
                  <option value="4h">4H</option>
                  <option value="1d">1D</option>
                </select>
              </div>
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-mono text-slate-300">
                Optional Chart Screenshot (Multimodal Vision)
              </label>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={handleChartFileSelect}
                className="block w-full text-xs text-slate-300 file:mr-3 file:py-2 file:px-3.5 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-[#12263d] file:text-[#7df4ff] hover:file:bg-[#193350] cursor-pointer"
              />
              {chartPreviewUrl && (
                <div className="space-y-2 pt-1">
                  <img
                    src={chartPreviewUrl}
                    alt="Uploaded candlestick chart preview"
                    className="w-full max-h-40 object-contain rounded-xl border border-[#1e324a] bg-[#040d18]"
                  />
                  <button
                    type="button"
                    onClick={handleClearChartImage}
                    className="text-xs text-rose-300 hover:underline cursor-pointer"
                  >
                    Remove chart screenshot
                  </button>
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <label htmlFor="trade-question" className="block text-xs font-mono text-slate-300">
                Specific Focus (Optional)
              </label>
              <textarea
                id="trade-question"
                rows={2}
                value={tradeQuestion}
                onChange={(e) => setTradeQuestion(e.target.value)}
                placeholder="e.g., Check if current breakout has volume confirmation or resistance ahead..."
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#05101d] border border-[#1e324a] text-sm text-[#f8fafc] placeholder-slate-500 focus:outline-none focus:border-[#00F0FF]"
              />
            </div>

            {tradeError && (
              <div className="p-3.5 rounded-xl bg-rose-950/35 border border-rose-500/40 text-xs text-rose-200">
                {tradeError}
              </div>
            )}

            <button
              type="submit"
              disabled={tradeLoading}
              className="w-full px-5 py-3 rounded-xl bg-gradient-to-r from-[#7df4ff] to-[#00F0FF] text-[#051424] font-headline font-bold text-sm hover:brightness-110 transition-all cursor-pointer disabled:opacity-60"
            >
              {tradeLoading ? 'Analyzing Market Structure...' : 'Analyze Market (0.35 Test SPK)'}
            </button>
          </form>

          <div className="lg:col-span-7 p-6 rounded-2xl bg-[#071525] border border-[#1e324a] min-h-[380px]">
            {tradeLoading ? (
              <div className="space-y-4 animate-pulse">
                <div className="h-6 w-52 bg-[#12253a] rounded" />
                <div className="h-20 w-full bg-[#102033] rounded-xl" />
                <div className="grid grid-cols-2 gap-4">
                  <div className="h-24 bg-[#102033] rounded-xl" />
                  <div className="h-24 bg-[#102033] rounded-xl" />
                </div>
              </div>
            ) : !tradeResult ? (
              <div className="h-full flex flex-col items-start justify-center py-10 space-y-3">
                <h3 className="text-base font-semibold font-headline text-[#f8fafc]">
                  Live Crypto Technical Breakdown
                </h3>
                <p className="text-sm text-[#9eb4ce] max-w-lg leading-relaxed">
                  Choose any live pair (including SPIKE/USDT) and optionally attach a chart screenshot. SPIKE Trade AI computes support zones, resistance walls, momentum balance, and invalidation risks.
                </p>
              </div>
            ) : (
              <div className="space-y-6">
                <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b border-sky-200/10">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-slate-400">
                      <span>{tradeResult.market.source}</span>
                      <span aria-hidden="true">·</span>
                      <span>Timeframe {tradeResult.market.timeframe.toUpperCase()}</span>
                      {tradeResult.market.analyzedImage && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-[#7df4ff]">Chart Vision Included</span>
                        </>
                      )}
                    </div>
                    <h3 className="text-xl font-bold font-headline text-[#f8fafc] font-mono">
                      {tradeResult.market.symbol}
                    </h3>
                  </div>

                  <div className="text-right space-y-0.5">
                    <div className="text-xs font-mono text-slate-400">Structure Bias</div>
                    <div
                      className={`text-xl font-bold font-mono ${
                        tradeResult.analysis.trendBias.toUpperCase().includes('BULL')
                          ? 'text-emerald-400'
                          : tradeResult.analysis.trendBias.toUpperCase().includes('BEAR')
                          ? 'text-rose-400'
                          : 'text-amber-300'
                      }`}
                    >
                      {tradeResult.analysis.trendBias}
                    </div>
                    <div className="text-xs text-slate-400">{tradeResult.analysis.convictionLabel}</div>
                  </div>
                </div>

                {/* Live Spot Metrics */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pb-5 border-b border-sky-200/10 text-xs">
                  <div>
                    <div className="text-slate-400 font-mono">Last Price</div>
                    <div className="text-sm font-mono font-semibold text-white tabular-nums mt-0.5">
                      {formatUsdCompact(tradeResult.market.lastPrice)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-400 font-mono">24h Change</div>
                    <div
                      className={`text-sm font-mono font-semibold tabular-nums mt-0.5 ${
                        (tradeResult.market.change24hPercent ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {tradeResult.market.change24hPercent !== null
                        ? `${tradeResult.market.change24hPercent >= 0 ? '+' : ''}${tradeResult.market.change24hPercent.toFixed(2)}%`
                        : 'N/A'}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-400 font-mono">24h High / Low</div>
                    <div className="text-sm font-mono font-semibold text-slate-200 tabular-nums mt-0.5">
                      {tradeResult.market.high24h !== null
                        ? `${formatUsdCompact(tradeResult.market.high24h)} / ${formatUsdCompact(tradeResult.market.low24h)}`
                        : 'N/A'}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-400 font-mono">24h Volume</div>
                    <div className="text-sm font-mono font-semibold text-[#7df4ff] tabular-nums mt-0.5">
                      {formatUsdCompact(tradeResult.market.volume24hUsd)}
                    </div>
                  </div>
                </div>

                <div className="space-y-4">
                  <p className="text-sm text-[#e2eefb] leading-relaxed">{tradeResult.analysis.summary}</p>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-5 pt-1">
                    <div className="space-y-2">
                      <div className="text-xs font-mono text-emerald-300 font-semibold">Key Support Zones</div>
                      <ul className="space-y-1.5 text-xs font-mono text-[#d6e4f5] list-disc pl-4">
                        {tradeResult.analysis.supportZones.map((z, i) => (
                          <li key={i} className="leading-relaxed">{z}</li>
                        ))}
                      </ul>
                    </div>

                    <div className="space-y-2">
                      <div className="text-xs font-mono text-rose-300 font-semibold">Key Resistance Zones</div>
                      <ul className="space-y-1.5 text-xs font-mono text-[#d6e4f5] list-disc pl-4">
                        {tradeResult.analysis.resistanceZones.map((z, i) => (
                          <li key={i} className="leading-relaxed">{z}</li>
                        ))}
                      </ul>
                    </div>
                  </div>

                  <div className="pt-3 border-t border-sky-200/10 space-y-2">
                    <div className="text-xs font-mono text-[#7df4ff] font-semibold">Momentum &amp; Volume Read</div>
                    <p className="text-sm text-[#cbdcf0] leading-relaxed">{tradeResult.analysis.momentumRead}</p>
                  </div>

                  <div className="pt-3 border-t border-sky-200/10 space-y-1">
                    <div className="text-xs font-mono text-[#fde68a] font-semibold">Invalidation &amp; Risk Notes</div>
                    <p className="text-sm text-[#cbdcf0] leading-relaxed">{tradeResult.analysis.riskNotes}</p>
                    <p className="text-[11px] text-slate-500 pt-1">
                      Educational technical analysis only — not financial or investment advice.
                    </p>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ============================================================
          MODULE 3: SPIKE COMPUTE API (DEVELOPER KEY & REST GATEWAY)
         ============================================================ */}
      {activeTool === 'compute' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left: Sandbox API Key Management + Code Snippets */}
          <div className="lg:col-span-5 space-y-6">
            <form
              onSubmit={handleCreateSandboxKey}
              className="p-6 rounded-2xl bg-[#071525] border border-[#1e324a] space-y-4"
            >
              <div className="space-y-1">
                <h2 className="text-lg font-bold font-headline text-[#f8fafc]">
                  Developer Sandbox API Keys
                </h2>
                <p className="text-xs text-[#9eb4ce] leading-relaxed">
                  Issue temporary Master-only API keys to test external REST requests billed in SPK credits.
                </p>
              </div>

              <div className="flex gap-2">
                <input
                  type="text"
                  value={newKeyLabel}
                  onChange={(e) => setNewKeyLabel(e.target.value)}
                  placeholder="Key label (e.g., Telegram Bot)"
                  className="flex-1 min-w-0 px-3.5 py-2.5 rounded-xl bg-[#05101d] border border-[#1e324a] text-sm text-[#f8fafc] focus:outline-none focus:border-[#00F0FF]"
                />
                <button
                  type="submit"
                  disabled={creatingKey}
                  className="px-4 py-2.5 rounded-xl bg-[#0e2236] hover:bg-[#15314d] border border-[#7df4ff]/50 text-xs font-headline font-semibold text-[#e0f9ff] cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60"
                >
                  {creatingKey ? 'Creating...' : 'Generate Key'}
                </button>
              </div>

              {freshRawKey && (
                <div className="p-3.5 rounded-xl bg-[#05101d] border border-[#fde68a]/45 space-y-2">
                  <div className="flex items-center justify-between text-xs font-mono text-[#fde68a]">
                    <span>New Sandbox Key (shown once)</span>
                    <button
                      type="button"
                      onClick={() => handleCopy(freshRawKey, 'Sandbox API Key')}
                      className="text-[#7df4ff] hover:underline cursor-pointer"
                    >
                      Copy Key
                    </button>
                  </div>
                  <div className="text-xs font-mono text-white break-all select-all">{freshRawKey}</div>
                </div>
              )}

              <div className="space-y-2 pt-2 border-t border-sky-200/10">
                <div className="text-xs font-mono text-slate-400">Issued Sandbox Keys</div>
                {!sandbox || sandbox.apiKeys.length === 0 ? (
                  <p className="text-xs text-slate-500">No sandbox keys generated yet.</p>
                ) : (
                  <div className="divide-y divide-sky-200/10">
                    {sandbox.apiKeys.map((k) => (
                      <div key={k.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-200 truncate">{k.label}</div>
                          <div className="font-mono text-slate-400">
                            {k.maskedKey} · {k.callsCount} calls · {k.active ? 'Active' : 'Revoked'}
                          </div>
                        </div>
                        {k.active && (
                          <button
                            type="button"
                            onClick={() => handleRevokeSandboxKey(k.id)}
                            className="text-xs text-rose-300 hover:text-rose-200 cursor-pointer shrink-0"
                          >
                            Revoke
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </form>

            {/* Quickstart Code Snippet */}
            <div className="p-6 rounded-2xl bg-[#071525] border border-[#1e324a] space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1 p-1 rounded-lg bg-[#05101d] border border-[#1e324a]">
                  {(['curl', 'js', 'python'] as const).map((lang) => (
                    <button
                      key={lang}
                      type="button"
                      onClick={() => setSnippetLang(lang)}
                      className={`px-2.5 py-1 rounded text-xs font-mono cursor-pointer ${
                        snippetLang === lang ? 'bg-[#142a42] text-[#7df4ff]' : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {lang === 'js' ? 'Node.js' : lang.toUpperCase()}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => handleCopy(codeSnippets[snippetLang], `${snippetLang.toUpperCase()} snippet`)}
                  className="text-xs font-mono text-[#7df4ff] hover:underline cursor-pointer"
                >
                  Copy Code
                </button>
              </div>
              <pre className="p-3.5 rounded-xl bg-[#040c16] border border-sky-200/10 text-[11.5px] font-mono text-[#cbdcf0] overflow-x-auto leading-relaxed">
                <code>{codeSnippets[snippetLang]}</code>
              </pre>
            </div>
          </div>

          {/* Right: Live REST API Playground */}
          <div className="lg:col-span-7 p-6 rounded-2xl bg-[#071525] border border-[#1e324a] space-y-5">
            <div className="space-y-1">
              <h2 className="text-lg font-bold font-headline text-[#f8fafc]">
                Live Endpoint Tester — POST /api/ai-gateway/v1/completions
              </h2>
              <p className="text-xs sm:text-[13px] text-[#9eb4ce]">
                Executes a live request against the SPIKE Compute endpoint using your generated sandbox API key or active Master session.
              </p>
            </div>

            <form onSubmit={handleRunApiPlayground} className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="playground-key" className="block text-xs font-mono text-slate-300">
                  Optional Sandbox API Key (leave empty to use Master Wallet session)
                </label>
                <input
                  id="playground-key"
                  type="text"
                  value={playgroundKeyInput}
                  onChange={(e) => setPlaygroundKeyInput(e.target.value)}
                  placeholder="spk_master_..."
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#05101d] border border-[#1e324a] text-xs font-mono text-[#f8fafc] placeholder-slate-500 focus:outline-none focus:border-[#00F0FF]"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="playground-prompt" className="block text-xs font-mono text-slate-300">
                  Prompt Payload
                </label>
                <textarea
                  id="playground-prompt"
                  rows={3}
                  value={playgroundPrompt}
                  onChange={(e) => setPlaygroundPrompt(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#05101d] border border-[#1e324a] text-sm text-[#f8fafc] focus:outline-none focus:border-[#00F0FF]"
                />
              </div>

              {playgroundError && (
                <div className="p-3.5 rounded-xl bg-rose-950/35 border border-rose-500/40 text-xs text-rose-200">
                  {playgroundError}
                </div>
              )}

              <button
                type="submit"
                disabled={playgroundLoading}
                className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#7df4ff] to-[#00F0FF] text-[#051424] font-headline font-bold text-sm hover:brightness-110 transition-all cursor-pointer disabled:opacity-60"
              >
                {playgroundLoading ? 'Executing Compute Request...' : 'Send Live API Request (0.15 Test SPK)'}
              </button>
            </form>

            {playgroundOutput && (
              <div className="pt-5 border-t border-sky-200/10 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-slate-400">
                  <span>
                    ID: <span className="text-slate-200">{playgroundOutput.id}</span> · Latency:{' '}
                    <span className="text-[#7df4ff] tabular-nums">{playgroundOutput.latencyMs}ms</span>
                  </span>
                  <span className="text-[#fde68a] tabular-nums">
                    Billed {playgroundOutput.billing.spkCost} SPK ({playgroundOutput.billing.spkBurned} SPK burned)
                  </span>
                </div>
                <div className="p-4 rounded-xl bg-[#040c16] border border-sky-200/10 text-sm text-[#e2eefb] whitespace-pre-wrap leading-relaxed">
                  {playgroundOutput.output}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ============================================================
          MODULE 4: SPIKE CREATOR AI (WEB3 CONTENT & COPY STUDIO)
         ============================================================ */}
      {activeTool === 'creator' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={handleRunCreatorStudio}
            className="lg:col-span-5 p-6 rounded-2xl bg-[#071525] border border-[#1e324a] space-y-5"
          >
            <div className="space-y-1">
              <h2 className="text-lg font-bold font-headline text-[#f8fafc]">
                SPIKE Creator AI — Web3 Growth Studio
              </h2>
              <p className="text-xs sm:text-[13px] text-[#9eb4ce] leading-relaxed">
                Generate ready-to-publish X threads, Telegram updates, investor pitch briefs, and viral meme concepts.
              </p>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="creator-format" className="block text-xs font-mono text-slate-300">
                Content Format
              </label>
              <select
                id="creator-format"
                value={creatorFormat}
                onChange={(e) => setCreatorFormat(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#05101d] border border-[#1e324a] text-sm text-[#f8fafc] focus:outline-none focus:border-[#00F0FF]"
              >
                <option value="x-thread">X (Twitter) 5-Part Thread</option>
                <option value="telegram-post">Telegram Community Announcement</option>
                <option value="investor-brief">Institutional Investor Brief</option>
                <option value="meme-concept">3 Viral Crypto Meme Concepts</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="creator-tone" className="block text-xs font-mono text-slate-300">
                Brand Tone
              </label>
              <select
                id="creator-tone"
                value={creatorTone}
                onChange={(e) => setCreatorTone(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#05101d] border border-[#1e324a] text-sm text-[#f8fafc] focus:outline-none focus:border-[#00F0FF]"
              >
                <option value="Institutional & Confident">Institutional &amp; Confident</option>
                <option value="High-Energy Community">High-Energy Community</option>
                <option value="Technical & Educational">Technical &amp; Educational</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="creator-topic" className="block text-xs font-mono text-slate-300">
                Topic / Campaign Brief
              </label>
              <textarea
                id="creator-topic"
                rows={4}
                value={creatorTopic}
                onChange={(e) => setCreatorTopic(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#05101d] border border-[#1e324a] text-sm text-[#f8fafc] focus:outline-none focus:border-[#00F0FF]"
              />
            </div>

            {creatorError && (
              <div className="p-3.5 rounded-xl bg-rose-950/35 border border-rose-500/40 text-xs text-rose-200">
                {creatorError}
              </div>
            )}

            <button
              type="submit"
              disabled={creatorLoading}
              className="w-full px-5 py-3 rounded-xl bg-gradient-to-r from-[#7df4ff] to-[#00F0FF] text-[#051424] font-headline font-bold text-sm hover:brightness-110 transition-all cursor-pointer disabled:opacity-60"
            >
              {creatorLoading ? 'Drafting Web3 Copy...' : 'Generate Draft (0.20 Test SPK)'}
            </button>
          </form>

          <div className="lg:col-span-7 p-6 rounded-2xl bg-[#071525] border border-[#1e324a] min-h-[360px]">
            {creatorLoading ? (
              <div className="space-y-4 animate-pulse">
                <div className="h-6 w-64 bg-[#12253a] rounded" />
                <div className="h-44 w-full bg-[#102033] rounded-xl" />
              </div>
            ) : !creatorResult ? (
              <div className="h-full flex flex-col items-start justify-center py-10 space-y-3">
                <h3 className="text-base font-semibold font-headline text-[#f8fafc]">
                  Web3 Marketing Draft Output
                </h3>
                <p className="text-sm text-[#9eb4ce] max-w-lg leading-relaxed">
                  Select a channel format and enter your announcement or campaign topic to generate ready-to-share crypto copy in English or Hinglish.
                </p>
              </div>
            ) : (
              <div className="space-y-5">
                <div className="flex items-start justify-between gap-4 pb-4 border-b border-sky-200/10">
                  <h3 className="text-lg font-bold font-headline text-[#f8fafc]">
                    {creatorResult.draft.headline}
                  </h3>
                  <button
                    type="button"
                    onClick={() =>
                      handleCopy(
                        `${creatorResult.draft.headline}\n\n${creatorResult.draft.body}\n\n${creatorResult.draft.hashtags.join(' ')}`,
                        'Generated Post'
                      )
                    }
                    className="px-3.5 py-1.5 rounded-lg bg-[#0e2236] hover:bg-[#15314d] border border-[#7df4ff]/45 text-xs font-mono text-[#7df4ff] cursor-pointer whitespace-nowrap shrink-0"
                  >
                    Copy All
                  </button>
                </div>

                <div className="p-4 rounded-xl bg-[#040c16] border border-sky-200/10 text-sm text-[#e2eefb] whitespace-pre-wrap leading-relaxed">
                  {creatorResult.draft.body}
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-[#7df4ff]">
                  {creatorResult.draft.hashtags.map((tag, i) => (
                    <span key={i}>{tag.startsWith('#') ? tag : `#${tag}`}</span>
                  ))}
                </div>

                <div className="pt-3 border-t border-sky-200/10 text-xs text-[#cbdcf0]">
                  <span className="font-mono text-[#fde68a] font-semibold">Distribution Tip: </span>
                  {creatorResult.draft.distributionTip}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ============================================================
          ISOLATED SANDBOX USAGE & BURN LEDGER TABLE
         ============================================================ */}
      <div className="rounded-2xl bg-[#071525] border border-[#1e324a] overflow-hidden">
        <div className="px-6 py-4 border-b border-sky-200/10 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold font-headline text-[#f8fafc]">
              Sandbox Usage &amp; Simulated Burn Ledger
            </h2>
            <p className="text-xs text-slate-400">
              Session-scoped Master Wallet test history · Zero writes to live protocol database
            </p>
          </div>
          <span className="text-xs font-mono text-slate-400 tabular-nums">
            {sandbox?.usageLogs.length ?? 0} recorded calls
          </span>
        </div>

        {!sandbox || sandbox.usageLogs.length === 0 ? (
          <div className="px-6 py-8 text-sm text-slate-400">
            No sandbox calls executed yet. Run any of the 4 modules above to inspect live credit deduction, 50% SPK burn accounting, and response latency.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#0b1c30] text-slate-400 font-mono border-b border-sky-200/10">
                  <th className="py-3 px-5 font-semibold">Module</th>
                  <th className="py-3 px-5 font-semibold">Action Summary</th>
                  <th className="py-3 px-5 font-semibold text-right">Billed SPK</th>
                  <th className="py-3 px-5 font-semibold text-right">Burned (50%)</th>
                  <th className="py-3 px-5 font-semibold text-right">Latency</th>
                  <th className="py-3 px-5 font-semibold text-right">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-sky-200/10">
                {sandbox.usageLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-[#0b1c30]/60 transition-colors">
                    <td className="py-3 px-5 font-mono text-[#7df4ff] whitespace-nowrap">{log.tool}</td>
                    <td className="py-3 px-5 text-[#e2eefb] max-w-md truncate">{log.summary}</td>
                    <td className="py-3 px-5 font-mono text-right text-slate-200 tabular-nums whitespace-nowrap">
                      {log.spkCost.toFixed(2)} SPK
                    </td>
                    <td className="py-3 px-5 font-mono text-right text-[#fde68a] tabular-nums whitespace-nowrap">
                      {log.spkBurned.toFixed(3)} SPK
                    </td>
                    <td className="py-3 px-5 font-mono text-right text-slate-300 tabular-nums whitespace-nowrap">
                      {log.latencyMs}ms
                    </td>
                    <td className="py-3 px-5 font-mono text-right text-slate-400 tabular-nums whitespace-nowrap">
                      {new Date(log.timestamp).toLocaleTimeString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
};
